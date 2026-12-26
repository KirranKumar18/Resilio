import { checkout } from './checkout.mjs';
import { getPool } from './db.mjs';
import { InputError } from './order.mjs';
import { serveStatic } from './static.mjs';
import { monitoring, recordRequest, recordRender } from './monitor.mjs';
import { applyDemo, controlDemo } from './demo.mjs';
import { inspectNodes, routeCloud, generateZoneTraffic } from './cloud-router.mjs';

const response = (statusCode, body) => ({ statusCode, headers: {
  'content-type': 'application/json', 'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
}, body: JSON.stringify(body) });

export async function handler(event, context) {
  if (context) context.callbackWaitsForEmptyEventLoop = false;
  const start = Date.now();
  const method = event.requestContext?.http?.method || event.httpMethod;
  const path = event.rawPath || event.path;
  if (event.__labProbe === true && !method) return { nodes: await inspectNodes() };
  if (event.__labTraffic === true && !method) return generateZoneTraffic(event.zone, event.count, undefined, undefined, event.unavailableZones || []);
  if (event.__dbRecovery === true && !method) {
    const { databaseRecovery } = await import('./database-recovery.mjs');
    return databaseRecovery(event);
  }
  if (event.__diagnostic === true && !method) {
    const { diagnostic } = await import('./diagnostic.mjs');
    return diagnostic();
  }
  let status = 500;
  try {
    if (method === 'POST' && path === '/api/render-completion') {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body || '';
      let durationMs;
      try { if (raw.length <= 128) durationMs = JSON.parse(raw)?.durationMs; } catch { /* invalid report */ }
      if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 60000) {
        status = 400; return response(status, { error: 'Invalid render completion time.' });
      }
      recordRender(durationMs);
      status = 204; return { statusCode: 204, body: '' };
    }
    const routed = await routeCloud(event);
    if (routed) { status = routed.statusCode; return routed; }
    if (!path?.startsWith('/api/')) {
      const result = await serveStatic(path || '/', method);
      status = result.statusCode;
      return result;
    }
    if (method === 'GET' && path === '/api/monitoring') {
      const result = await monitoring(event.headers);
      status = result.statusCode;
      return response(status, result.body);
    }
    if (method === 'POST' && path === '/api/demo') {
      const result = await controlDemo(event);
      status = result.statusCode;
      return response(status, result.body);
    }
    const fault = await applyDemo(path);
    if (fault) { status = fault.statusCode; return response(status, fault.body); }
    const db = getPool();
    if (method === 'GET' && path === '/api/health') {
      await db.query('SELECT 1');
      status = 200;
      return response(status, { status: 'healthy', database: 'connected', time: new Date().toISOString(),
        ...(process.env.NODE_ID ? { node: { instanceId: process.env.NODE_ID, zone: process.env.NODE_AZ, memoryMiB: process.memoryUsage().rss / 1048576 } } : {}) });
    }
    if (method === 'GET' && path === '/api/products') {
      const result = await db.query('SELECT data FROM products ORDER BY (data->>\'featuredOrder\')::integer');
      status = 200;
      return response(status, { products: result.rows.map(row => row.data) });
    }
    if (method === 'POST' && path === '/api/orders') {
      const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body || '';
      if (Buffer.byteLength(body) > 32768) { status = 413; return response(status, { error: 'Order is too large.' }); }
      const result = await checkout(db, body, event.headers?.['idempotency-key']);
      status = result.status; return response(status, result.body);
    }
    status = 404; return response(status, { error: 'Not found.' });
  } catch (err) {
    if (err instanceof InputError) { status = 400; return response(status, { error: err.message }); }
    console.error(JSON.stringify({ event: 'api_error', code: err.code || err.name }));
    status = 503; return response(status, { error: 'The store is temporarily unavailable. Please try again.' });
  } finally {
    recordRequest(path, status, Date.now() - start);
    console.log(JSON.stringify({ event: 'request', method, path, status, durationMs: Date.now() - start }));
  }
}
