import { getPool } from './db.mjs';
import { monitorAuthorized } from './secrets.mjs';
import { readCluster } from './cluster.mjs';

export const demoEnabled = () => process.env.DEMO_FAULTS === 'true' && !!process.env.KUBERNETES_SERVICE_HOST && !process.env.AWS_LAMBDA_FUNCTION_NAME;
export function activeFault(value, now = Date.now()) {
  return value && ['error', 'slow', 'node'].includes(value.mode) && Date.parse(value.expiresAt) > now ? value : null;
}
export async function demoState() {
  if (!demoEnabled()) return null;
  const r = await getPool().query('SELECT state FROM demo_control WHERE id=1');
  const state = r.rows[0]?.state || {};
  return { enabled: true, active: activeFault(state), lastAction: state.mode ? state : null };
}
export async function controlDemo(event) {
  if (!demoEnabled()) return { statusCode: 404, body: { error: 'Demo controls are disabled here.' } };
  if (!monitorAuthorized(event.headers)) return { statusCode: 401, body: { error: 'Enter the dashboard password.' } };
  if (event.headers?.['content-type']?.split(';')[0] !== 'application/json') return { statusCode: 415, body: { error: 'Use application/json.' } };
  let input;
  try { input = JSON.parse(event.body || ''); } catch { return { statusCode: 400, body: { error: 'Invalid JSON.' } }; }
  if (!input || !['error', 'slow', 'node', 'reset'].includes(input.mode)) return { statusCode: 400, body: { error: 'Choose a supported demo.' } };
  if (input.mode === 'node') {
    const cluster = await readCluster();
    if (!cluster.nodes.some(n => n.name === input.node && n.role === 'worker' && n.ready)) return { statusCode: 400, body: { error: 'Choose a ready worker node.' } };
  }
  const now = Date.now();
  const state = { mode: input.mode, node: input.mode === 'node' ? input.node : null, startedAt: new Date(now).toISOString(), expiresAt: new Date(now + (input.mode === 'reset' ? 0 : 120000)).toISOString() };
  await getPool().query('UPDATE demo_control SET state=$1::jsonb WHERE id=1', [JSON.stringify(state)]);
  return { statusCode: 200, body: { enabled: true, active: activeFault(state), lastAction: state } };
}
export async function applyDemo(path) {
  if (!demoEnabled() || !['/api/health', '/api/products', '/api/orders'].includes(path)) return null;
  const fault = (await demoState())?.active;
  if (!fault) return null;
  const selected = fault.mode === 'node' && fault.node === process.env.NODE_NAME;
  if (path === '/api/health') return selected ? { statusCode: 503, body: { error: 'Demo: website copy is unresponsive on this node.' } } : null;
  if (fault.mode === 'error') return { statusCode: 503, body: { error: 'Demo: website API failure. Recovery is automatic within two minutes.' } };
  if (fault.mode === 'slow' || selected) await new Promise(resolve => setTimeout(resolve, 8000));
  return null;
}
export async function probeDemoWebsite() {
  if (!demoEnabled()) return 'healthy';
  try {
    const r = await fetch('http://resilio/api/products', { signal: AbortSignal.timeout(2000) });
    await r.arrayBuffer();
    return r.ok ? 'healthy' : 'unavailable';
  } catch { return 'unavailable'; }
}
