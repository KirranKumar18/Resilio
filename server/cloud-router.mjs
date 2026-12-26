import { request } from 'node:http';

const recoveryDelayMs = 10000;
const availability = new Map();
const zones = ['ap-south-1a', 'ap-south-1b'];

function emptyTraffic() {
  return { servedByZone: { [zones[0]]: 0, [zones[1]]: 0 }, rerouted: 0, failed: 0 };
}

function recordTraffic(traffic) {
  if (!process.env.AWS_LAMBDA_FUNCTION_NAME) return;
  const values = { ZoneARequests: traffic.servedByZone[zones[0]], ZoneBRequests: traffic.servedByZone[zones[1]],
    ReroutedRequests: traffic.rerouted, UnavailableRequests: traffic.failed };
  process.stdout.write(JSON.stringify({ event: 'resilio_traffic', _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{
    Namespace: 'ResilioDemo', Dimensions: [[]], Metrics: Object.keys(values).map(Name => ({ Name, Unit: 'Count' })),
  }] }, ...values }) + '\n');
}

export function backends(raw = process.env.LAB_BACKENDS) {
  if (!raw) return [];
  const values = JSON.parse(raw);
  if (!Array.isArray(values) || values.length !== 2) throw new Error('Two lab backends are required');
  return values.map(b => {
    if (!/^10\.42\.(11|12)\.10$/.test(b.ip) || !/^ap-south-1[ab]$/.test(b.zone)) throw new Error('Invalid private lab backend');
    return { ip: b.ip, zone: b.zone };
  });
}
export function nodeRequest(node, path, method = 'GET', body = '', headers = {}, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const req = request({ host: node.ip, port: 3001, path, method, headers: {
      'content-type': 'application/json', ...(headers['idempotency-key'] ? { 'idempotency-key': headers['idempotency-key'] } : {}),
      ...(body ? { 'content-length': Buffer.byteLength(body) } : {}),
    }, timeout }, res => {
      const chunks = []; let length = 0;
      res.on('data', c => { length += c.length; if (length > 5 * 1024 * 1024) req.destroy(new Error('Response too large')); else chunks.push(c); });
      res.on('error', reject);
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: { 'content-type': res.headers['content-type'] || 'application/json', 'cache-control': 'no-store', 'x-resilio-zone': node.zone }, isBase64Encoded: true, body: Buffer.concat(chunks).toString('base64') }));
    });
    req.on('timeout', () => req.destroy(new Error('Node timed out'))); req.on('error', reject); req.end(body);
  });
}
export async function inspectNodes(nodes = backends(), send = nodeRequest) {
  return Promise.all(nodes.map(async n => {
    const start = Date.now();
    try {
      const r = await send(n, '/api/health');
      const body = JSON.parse(Buffer.from(r.body, 'base64').toString());
      return { zone: n.zone, healthy: r.statusCode === 200 && body.database === 'connected', latencyMs: Date.now() - start,
        instanceId: body.node?.instanceId, memoryMiB: body.node?.memoryMiB, checkedAt: new Date().toISOString() };
    } catch { return { zone: n.zone, healthy: false, latencyMs: Date.now() - start, checkedAt: new Date().toISOString() }; }
  }));
}
async function eligible(node, excluded, send, tracker) {
  if (excluded.includes(node.zone)) {
    if (!tracker.has(node.zone)) tracker.set(node.zone, Date.now() + recoveryDelayMs);
    return false;
  }
  const retryAt = tracker.get(node.zone);
  if (retryAt === undefined) return true;
  if (retryAt > Date.now()) return false;
  // A failed server only returns to the pool after a real readiness check succeeds.
  tracker.set(node.zone, Date.now() + recoveryDelayMs);
  try {
    const probe = await send(node, '/api/health', 'GET', '', {}, 2000);
    const body = JSON.parse(Buffer.from(probe.body, 'base64').toString());
    if (probe.statusCode === 200 && body.database === 'connected') {
      tracker.delete(node.zone);
      return true;
    }
  } catch { /* Retry the readiness check after the recovery interval. */ }
  return false;
}

async function dispatch(ordered, path, method, body, headers, canRetry, timeout, send, tracker, excluded = []) {
  for (const node of ordered) {
    if (!await eligible(node, excluded, send, tracker)) continue;
    try {
      const reply = await send(node, path, method, body, headers, timeout);
      if (reply.statusCode < 500) return { reply, zone: node.zone };
      tracker.set(node.zone, Date.now() + recoveryDelayMs);
      if (!canRetry) return { reply, zone: null };
    } catch {
      tracker.set(node.zone, Date.now() + recoveryDelayMs);
      if (!canRetry) break;
    }
  }
  return { reply: null, zone: null };
}

function countResult(traffic, preferredZone, actualZone) {
  if (!actualZone) { traffic.failed++; return; }
  traffic.servedByZone[actualZone]++;
  if (preferredZone !== actualZone) traffic.rerouted++;
}

export async function generateZoneTraffic(zone, count, nodes = backends(), send = nodeRequest, excluded = [], tracker = availability) {
  const target = nodes.find(n => n.zone === zone);
  if (!target || !Number.isInteger(count) || count < 1 || count > 20) throw new Error('Invalid zone or request count');
  const ordered = [target, ...nodes.filter(n => n.zone !== zone)];
  const traffic = emptyTraffic();
  let successful = 0, failed = 0, totalMs = 0;
  const start = performance.now();
  for (let offset = 0; offset < count; offset += 4) {
    await Promise.all(Array.from({ length: Math.min(4, count - offset) }, async () => {
      const began = performance.now();
      const result = await dispatch(ordered, '/api/products', 'GET', '', {}, true, 2000, send, tracker, excluded);
      countResult(traffic, zone, result.zone);
      if (result.reply?.statusCode === 200) successful++; else failed++;
      totalMs += performance.now() - began;
    }));
  }
  recordTraffic(traffic);
  return { zone, attempted: count, successful, failed, servedByZone: traffic.servedByZone,
    rerouted: traffic.rerouted, averageMs: Math.round(totalMs / count), elapsedMs: Math.round(performance.now() - start) };
}
let next = 0;
export async function routeCloud(event, nodes = backends(), send = nodeRequest, tracker = availability) {
  const path = event.rawPath || event.path;
  const method = event.requestContext?.http?.method || event.httpMethod;
  if (!nodes.length || !['/api/products', '/api/orders', '/api/health'].includes(path)) return null;
  const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body || '';
  if (Buffer.byteLength(body) > 32768) return { statusCode: 413, body: JSON.stringify({ error: 'Request too large.' }) };
  const ordered = next++ % 2 ? [nodes[1], nodes[0]] : nodes;
  const canRetry = ['GET', 'HEAD'].includes(method) || (method === 'POST' && path === '/api/orders' && /^[0-9a-f-]{36}$/i.test(event.headers?.['idempotency-key'] || ''));
  const result = await dispatch(ordered, path, method, body, event.headers || {}, canRetry, 6000, send, tracker);
  if (path !== '/api/health') {
    const traffic = emptyTraffic();
    countResult(traffic, ordered[0].zone, result.zone);
    recordTraffic(traffic);
  }
  if (result.reply) return result.reply;
  return { statusCode: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify({ error: 'The lab is off or both app servers are unavailable. Open /monitor to start a four-hour session.' }) };
}
