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
  const nodes = values.map(b => {
    if (!/^10\.42\.(11|12)\.10$/.test(b.ip) || !/^ap-south-1[ab]$/.test(b.zone)) throw new Error('Invalid private lab backend');
    return { ip: b.ip, zone: b.zone };
  });
  if (nodes[0].ip === nodes[1].ip || nodes[0].zone === nodes[1].zone) throw new Error('Duplicate failure domain');
  if (nodes.some(n => n.zone !== zones[n.ip === '10.42.11.10' ? 0 : 1])) throw new Error('Incorrect zone mapping');
  return nodes;
}
export function nodeRequest(node, path, method = 'GET', body = '', headers = {}, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const req = request({ host: node.ip, port: 3001, path, method, headers: {
      'content-type': 'application/json', ...(headers['idempotency-key'] ? { 'idempotency-key': headers['idempotency-key'] } : {}),
      ...(headers.traceparent && /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/.test(headers.traceparent) ? {traceparent: headers.traceparent} : {}),
      ...(body ? { 'content-length': Buffer.byteLength(body) } : {}),
    }, timeout }, res => {
      const chunks = []; let length = 0;
      res.on('data', c => { length += c.length; if (length > 5 * 1024 * 1024) req.destroy(new Error('Response too large')); else chunks.push(c); });
      res.on('error', reject);
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: { 'content-type': res.headers['content-type'] || 'application/json', 'cache-control': 'no-store', 'x-resilio-zone': node.zone }, isBase64Encoded: true, body: Buffer.concat(chunks).toString('base64') }));
    });
    // Socket inactivity alone cannot stop a peer that trickles bytes indefinitely.
    const deadline = setTimeout(() => req.destroy(new Error('Node deadline exceeded')), timeout);
    req.on('close', () => clearTimeout(deadline));
    req.on('error', reject); req.end(body);
  });
}
export async function inspectNodes(nodes = backends(), send = nodeRequest) {
  return Promise.all(nodes.map(async n => {
    const start = Date.now();
    try {
      const r = await send(n, '/api/health');
      const body = JSON.parse(Buffer.from(r.body, 'base64').toString());
      const healthy = r.statusCode === 200 && body.database === 'connected';
      return { zone: n.zone, healthy, signal: healthy ? 'ready' : 'readiness failed', latencyMs: Date.now() - start,
        instanceId: body.node?.instanceId, memoryMiB: body.node?.memoryMiB, checkedAt: new Date().toISOString() };
    } catch { return { zone: n.zone, healthy: false, signal: 'no valid response', latencyMs: Date.now() - start, checkedAt: new Date().toISOString() }; }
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

function validRead(reply, path) {
  if (reply.statusCode !== 200 || !reply.isBase64Encoded) return true;
  const value = JSON.parse(Buffer.from(reply.body, 'base64').toString());
  if (path === '/api/products') return Array.isArray(value.products);
  if (path === '/api/health') return value.database === 'connected';
  return true;
}

export async function dispatch(ordered, path, method, body, headers, canRetry, timeout, send, tracker, excluded = []) {
  for (const node of ordered) {
    if (!await eligible(node, excluded, send, tracker)) continue;
    try {
      const reply = await send(node, path, method, body, headers, timeout);
      if (method === 'GET' && !validRead(reply, path)) throw new Error('Invalid upstream response');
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

export async function generateZoneTraffic(zone, count, nodes = backends(), send = nodeRequest, excluded = [], tracker = availability, { concurrency = 4, rate } = {}) {
  const target = nodes.find(n => n.zone === zone);
  if (!target || !Number.isInteger(count) || count < 1 || count > 20) throw new Error('Invalid zone or request count');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4 ||
      (rate !== undefined && (!Number.isInteger(rate) || rate < count || rate > 20))) throw new Error('Invalid traffic limits');
  const ordered = [target, ...nodes.filter(n => n.zone !== zone)];
  const traffic = emptyTraffic();
  let successful = 0, failed = 0, totalMs = 0;
  const durationsMs = [];
  const start = performance.now();
  for (let offset = 0; offset < count; offset += concurrency) {
    if (performance.now() - start > 9000 || failed) break;
    await Promise.all(Array.from({ length: Math.min(concurrency, count - offset) }, async (_, index) => {
      if (rate) await new Promise(resolve => setTimeout(resolve, Math.max(0, (offset + index) * 1000 / rate - (performance.now() - start))));
      const began = performance.now();
      const result = await dispatch(ordered, '/api/products', 'GET', '', {}, true, 2000, send, tracker, excluded);
      countResult(traffic, zone, result.zone);
      if (result.reply?.statusCode === 200) successful++; else failed++;
      const duration = performance.now() - began;
      durationsMs.push(Math.round(duration));
      totalMs += duration;
    }));
  }
  recordTraffic(traffic);
  return { zone, attempted: durationsMs.length, successful, failed, durationsMs, servedByZone: traffic.servedByZone,
    rerouted: traffic.rerouted, averageMs: Math.round(totalMs / durationsMs.length), elapsedMs: Math.round(performance.now() - start) };
}
let next = 0;
export async function routeCloud(event, nodes = backends(), send = nodeRequest, tracker = availability) {
  const path = event.rawPath || event.path;
  const method = event.requestContext?.http?.method || event.httpMethod;
  if (!nodes.length || !['/api/products', '/api/orders', '/api/health'].includes(path)) return null;
  const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body || '';
  if (Buffer.byteLength(body) > 32768) return { statusCode: 413, body: JSON.stringify({ error: 'Request too large.' }) };
  const ordered = next++ % 2 ? [nodes[1], nodes[0]] : nodes;
  const canRetry = ['GET', 'HEAD'].includes(method) || (method === 'POST' && path === '/api/orders' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(event.headers?.['idempotency-key'] || ''));
  const result = await dispatch(ordered, path, method, body, event.headers || {}, canRetry, 6000, send, tracker);
  if (path !== '/api/health') {
    const traffic = emptyTraffic();
    countResult(traffic, ordered[0].zone, result.zone);
    recordTraffic(traffic);
  }
  if (result.reply) return result.reply;
  return { statusCode: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': '10' }, body: JSON.stringify({ error: 'The store is temporarily unavailable. Please try again shortly.' }) };
}
