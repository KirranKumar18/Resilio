import { getPool } from './db.mjs';
import { monitorAuthorized } from './secrets.mjs';
import { readCluster } from './cluster.mjs';
import { demoState, probeDemoWebsite } from './demo.mjs';

const samples = [];
const renderSamples = [];
export function recordRender(durationMs) {
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) {
    process.stdout.write(JSON.stringify({ _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{ Namespace: 'ResilioDemo', Dimensions: [[]], Metrics: [{ Name: 'ClientRenderCompletion', Unit: 'Milliseconds' }] }] }, ClientRenderCompletion: durationMs }) + '\n');
    return;
  }
  renderSamples.push({ time: Date.now(), durationMs });
  while (renderSamples.length && (renderSamples[0].time < Date.now() - 3600000 || renderSamples.length > 20000)) renderSamples.shift();
}
const started = Date.now();
let previousCpu = process.cpuUsage();
let previousTime = performance.now();
export function recordRequest(path, status, durationMs) {
  if (!path?.startsWith('/api/') || path.startsWith('/api/monitoring')) return;
  samples.push({ time: Date.now(), status, durationMs });
  while (samples.length && (samples[0].time < Date.now() - 3600000 || samples.length > 20000)) samples.shift();
}
export async function monitoring(headers) {
  if (!monitorAuthorized(headers)) return { statusCode: 401, body: { error: 'Enter the dashboard password.' } };
  const now = Date.now();
  const [demo, website] = await Promise.all([demoState().catch(() => null), probeDemoWebsite()]);
  const cluster = await readCluster().catch(() => ({ name: 'resilio', unavailable: true }));
  const unready = cluster?.pods?.filter(p => p.component === 'api' && p.phase !== 'Terminating' && !p.ready) || [];
  const time = new Date(now).toISOString();
  let database = 'unavailable';
  let connections = null;
  let dbSize = null;
  const begin = performance.now();
  try {
    const result = await getPool().query(`SELECT numbackends AS connections,
      pg_database_size(current_database())::float8 AS bytes FROM pg_stat_database WHERE datname=current_database()`);
    database = 'healthy';
    connections = Number(result.rows[0].connections);
    dbSize = Number(result.rows[0].bytes) / 1048576;
  } catch { /* An unhealthy dependency must still leave the monitoring page readable. */ }
  const cpu = process.cpuUsage();
  const elapsed = performance.now() - previousTime;
  const cpuPercent = elapsed > 0 ? ((cpu.user - previousCpu.user + cpu.system - previousCpu.system) / 1000 / elapsed) * 100 : 0;
  previousCpu = cpu; previousTime = performance.now();
  const recent = samples.filter(s => s.time > now - 3600000);
  const recentRenders = renderSamples.filter(s => s.time > now - 3600000);
  const metric = (id, label, unit, value, points = []) => ({ id, label, unit, value, points, periodSeconds: 60 });
  const buckets = Array.from({ length: 60 }, (_, i) => {
    const start = Math.floor(now / 60000) * 60000 - (59 - i) * 60000;
    const matching = recent.filter(s => s.time >= start && s.time < start + 60000);
    const renders = recentRenders.filter(s => s.time >= start && s.time < start + 60000);
    return { time: new Date(start).toISOString(), requests: start < started - 60000 ? null : matching.length,
      latency: matching.length ? matching.reduce((n, s) => n + s.durationMs, 0) / matching.length : null,
      render: renders.length ? renders.reduce((n, s) => n + s.durationMs, 0) / renders.length : null };
  });
  return { statusCode: 200, body: { source: 'docker', collectedAt: time, intervalSeconds: 30, windowMinutes: 60,
    health: { website, api: website, database }, demo, latencyMs: performance.now() - begin,
    cluster,
    metrics: [
      metric('requests', 'API requests', 'requests', recent.length, buckets.map(b => ({ time: b.time, value: b.requests }))),
      metric('errors', 'API server errors', 'errors', recent.filter(s => s.status >= 500).length),
      metric('latency', 'API response time', 'ms', recent.length ? recent.reduce((n, s) => n + s.durationMs, 0) / recent.length : null,
        buckets.map(b => ({ time: b.time, value: b.latency }))),
      metric('render', 'Client render completion', 'ms', buckets.filter(b => b.render !== null).at(-1)?.render ?? null,
        buckets.map(b => ({ time: b.time, value: b.render }))),
      metric('cpu', 'App process CPU', '%', cpuPercent),
      metric('memory', 'App process memory', 'MiB', process.memoryUsage().rss / 1048576),
      metric('connections', 'Database connections', 'connections', connections),
      metric('storage', 'Database size', 'MiB', dbSize),
    ],
    alarms: [...unready.map(p => ({ name: `Website copy on ${p.node}`, state: 'ALARM', reason: 'Kubernetes reports that this website copy is not ready.', updatedAt: time })), ...(database === 'healthy' ? [] : [{ name: 'Database connection', state: 'ALARM', reason: 'The API could not query PostgreSQL.', updatedAt: time }]), ...(website === 'healthy' ? [] : [{ name: 'Website probe', state: 'ALARM', reason: 'The product API failed or exceeded the two-second timeout.', updatedAt: time }])],
    events: unready.map(p => ({ time, title: `Website copy on ${p.node} is not ready`, state: 'ALARM', detail: p.name })), note: 'Local readings come from this running API process and PostgreSQL. Request history resets when the app restarts. Host and database memory are not measured.' } };
}
