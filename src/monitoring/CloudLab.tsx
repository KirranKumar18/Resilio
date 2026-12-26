import { useCallback, useEffect, useRef, useState } from 'react';
import { Globe, Server } from 'lucide-react';

interface Node { instanceId: string; zone: string; region: string; state: string; healthy: boolean | null; latencyMs?: number; memoryMiB?: number }
interface Lab { status: string; deadline?: number; fault?: { instanceId: string; restoreAt: number } | null; lastError?: string; nodes: Node[] }
interface TrafficResult { zone: string; attempted: number; successful: number; failed: number; averageMs: number; elapsedMs: number; servedByZone: Record<string, number>; rerouted: number }
interface TrafficRun extends TrafficResult { requested: number; state: 'running' | 'completed' | 'stopped' | 'interrupted' }
interface TrafficReading { counts: { zoneA: number; zoneB: number; rerouted: number; failed: number }; source: 'logs' | 'metrics'; windowSeconds: number; checkedAt: string; available: boolean }
const batchSize = 20;
const countFormat = (value: number) => new Intl.NumberFormat().format(value);
export function CloudLab({ endpoint, token }: { endpoint: string; token: string }) {
  const [lab, setLab] = useState<Lab | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, TrafficRun>>({});
  const [trafficZone, setTrafficZone] = useState('');
  const [trafficError, setTrafficError] = useState('');
  const [stoppingTraffic, setStoppingTraffic] = useState(false);
  const [reading, setReading] = useState<TrafficReading | null>(null);
  const [readingError, setReadingError] = useState('');
  const trafficRunning = useRef(false);
  const cancelTraffic = useRef(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await fetch(`${endpoint}/api/lab`, { headers: { authorization: `Bearer ${token}` }, signal: signal || AbortSignal.timeout(20000) });
      const body = await r.json(); if (!r.ok) throw new Error(body.error || 'Cloud lab is unavailable.');
      setLab(body); setError('');
    } catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : 'Could not read lab health.'); }
  }, [endpoint, token]);
  const loadTraffic = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`${endpoint}/api/traffic`, { headers: { authorization: `Bearer ${token}` }, signal: signal || AbortSignal.timeout(20000) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Traffic readings unavailable.');
      setReading(body); setReadingError('');
    } catch (e) { if (!signal?.aborted) setReadingError(e instanceof Error ? e.message : 'Traffic readings unavailable.'); }
  }, [endpoint, token]);
  useEffect(() => {
    const controller = new AbortController(); void load(controller.signal);
    void loadTraffic(controller.signal);
    const timer = window.setInterval(() => { if (!document.hidden) { void load(controller.signal); void loadTraffic(controller.signal); } }, 10000);
    return () => { controller.abort(); window.clearInterval(timer); cancelTraffic.current = true; };
  }, [load, loadTraffic]);
  async function act(action: string, instanceId?: string) {
    if (action === 'stop') cancelTraffic.current = true;
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await fetch(`${endpoint}/api/lab`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ action, instanceId }), signal: AbortSignal.timeout(25000) });
      const body = await r.json(); if (!r.ok) throw new Error(body.error || 'Lab action failed.');
      setLab(body); setNotice(action === 'start' ? 'Starting servers and PostgreSQL. Your four-hour deadline is saved in AWS.' : action === 'stop' ? 'Shutdown requested. AWS will keep checking until the app servers and database are stopped.' : action === 'fault' ? 'Server failure requested. Watch health detection below. AWS will restore it after two minutes.' : 'Server recovery requested.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Lab action failed.'); }
    finally { setBusy(false); }
  }
  async function addTraffic(zone: string) {
    const requested = Number(counts[zone]);
    if (!Number.isSafeInteger(requested) || requested < 1 || trafficRunning.current) return;
    trafficRunning.current = true; cancelTraffic.current = false;
    setTrafficZone(zone); setTrafficError(''); setStoppingTraffic(false);
    let result: TrafficRun = { zone, requested, attempted: 0, successful: 0, failed: 0, averageMs: 0, elapsedMs: 0,
      servedByZone: { 'ap-south-1a': 0, 'ap-south-1b': 0 }, rerouted: 0, state: 'running' };
    const report = () => {
      const snapshot = result;
      setResults(previous => ({ ...previous, [zone]: snapshot }));
    };
    report();
    try {
      while (result.attempted < requested && !cancelTraffic.current) {
        const count = Math.min(batchSize, requested - result.attempted);
        const r = await fetch(`${endpoint}/api/lab`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'traffic', zone, count }), signal: AbortSignal.timeout(25000) });
        const body: TrafficResult & { error?: string } = await r.json();
        if (!r.ok || body.zone !== zone || body.attempted !== count || !body.servedByZone) throw new Error(body.error || 'Traffic test could not complete.');
        const attempted = result.attempted + body.attempted;
        result = { ...result, attempted, successful: result.successful + body.successful, failed: result.failed + body.failed,
          rerouted: result.rerouted + body.rerouted, averageMs: Math.round((result.averageMs * result.attempted + body.averageMs * body.attempted) / attempted),
          elapsedMs: result.elapsedMs + body.elapsedMs, servedByZone: Object.fromEntries(Object.entries(result.servedByZone).map(([key, value]) => [key, value + (body.servedByZone[key] || 0)])) };
        report();
      }
      result = { ...result, state: result.attempted === requested ? 'completed' : 'stopped' };
    } catch (e) {
      result = { ...result, state: 'interrupted' };
      setTrafficError(e instanceof Error ? e.message : 'Traffic test could not complete.');
    } finally {
      report(); trafficRunning.current = false; setTrafficZone(''); setStoppingTraffic(false);
      void load(); void loadTraffic();
    }
  }
  function stopTraffic() { cancelTraffic.current = true; setStoppingTraffic(true); }
  const active = lab?.status === 'starting' || lab?.status === 'running';
  const ready = lab?.nodes.filter(n => n.healthy).length || 0;
  return <section className="ops-panel ops-cloud" id="cloud-nodes">
    <div className="ops-panel-title"><div><h2>AWS servers in Mumbai</h2><p>Two real EC2 servers in different Availability Zones</p></div><span className="ops-count">{lab?.status === 'off' ? 'Scheduled off' : lab?.status || 'Connecting'}</span></div>
    <div className="ops-cloud-body"><div className="ops-cloud-actions"><button disabled={busy || !lab || active || lab.status === 'stopping'} onClick={() => void act('start')}>Start 4-hour session</button><button disabled={busy || !lab || lab.status === 'off' || lab.status === 'stopping'} onClick={() => void act('stop')}>Stop now</button><button disabled={busy} onClick={() => void load()}>Refresh server health</button></div>
      {lab?.deadline && active && <p className="ops-cloud-deadline">Automatic shutdown begins at <strong>{new Date(lab.deadline * 1000).toLocaleString()}</strong>. The AWS watchdog runs every minute, even if this browser is closed.</p>}
      {notice && <p role="status">{notice}</p>}{error && <p className="ops-error" role="alert">{error} Last readings may be out of date.</p>}
      {lab?.lastError && <p className="ops-error">Shutdown needs attention: {lab.lastError}. The watchdog will retry.</p>}
      <section className="ops-live-traffic" aria-label="Live request counts"><div className="ops-live-traffic-heading"><div><h3>Live request counts</h3><p>{reading?.source === 'metrics' ? 'Last 5 minutes · CloudWatch metrics may lag' : 'Last 60 seconds · refreshes every 10 seconds'}</p></div><span className="ops-count">{readingError ? 'Readings unavailable' : reading?.checkedAt ? `Checked ${new Date(reading.checkedAt).toLocaleTimeString()}` : 'Connecting'}</span></div>
        <div className="ops-live-traffic-grid">{[
          ['Requests served', reading ? reading.counts.zoneA + reading.counts.zoneB : 0], ['Zone A', reading?.counts.zoneA ?? 0], ['Zone B', reading?.counts.zoneB ?? 0], ['Rerouted', reading?.counts.rerouted ?? 0], ['Unavailable', reading?.counts.failed ?? 0],
        ].map(([label, value]) => <div key={label}><span>{label}</span><strong>{reading?.available && !readingError ? countFormat(Number(value)) : '—'}</strong></div>)}</div><p>Includes real storefront API requests and dashboard test requests recorded by AWS.</p>{readingError && <p className="ops-error" role="alert">{readingError}</p>}
      </section>
      <div className="ops-cloud-entry"><Globe size={22} /><div><strong>Public website and API Gateway</strong><p>Unavailable zones are bypassed until they pass a health check.</p></div></div>
      <div className="ops-cloud-branches" aria-hidden="true"><span /><span /></div>
      <div className="ops-cloud-nodes">{lab?.nodes.map(n => <article key={n.instanceId} className={error ? 'unknown' : n.healthy ? 'healthy' : 'unhealthy'}><Server size={24} /><h3>{n.zone}</h3><p>{n.instanceId}</p><span className={`ops-pill ${n.healthy && !error ? 'healthy' : 'unknown'}`}>{error ? 'Unconfirmed' : lab.status === 'off' ? 'Scheduled off' : n.healthy ? 'Application healthy' : n.healthy === null ? 'Application unconfirmed' : 'Application unavailable'}</span><p>Server: {n.state}</p><p>{n.latencyMs != null ? `Probe response: ${n.latencyMs} ms` : 'Waiting for app health probe'}</p>{n.memoryMiB != null && <p>App memory: {n.memoryMiB.toFixed(1)} MiB</p>}
        <div className="ops-zone-traffic"><h4>Test traffic</h4><p>{!n.healthy && ready > 0 ? 'Requests will fail over to the healthy zone.' : 'Send catalog requests with this zone preferred.'}</p><div className="ops-zone-controls"><label>Request count <input type="number" min="1" step="1" inputMode="numeric" placeholder="Enter count" value={counts[n.zone] ?? ''} disabled={!!trafficZone} onChange={e => setCounts(previous => ({ ...previous, [n.zone]: e.target.value }))} /></label><button disabled={busy || !!error || lab.status !== 'running' || ready === 0 || !!trafficZone || !Number.isSafeInteger(Number(counts[n.zone])) || Number(counts[n.zone]) < 1} onClick={() => void addTraffic(n.zone)}>{trafficZone === n.zone ? 'Sending…' : 'Add traffic'}</button>{trafficZone === n.zone && <button disabled={stoppingTraffic} onClick={stopTraffic}>{stoppingTraffic ? 'Stopping…' : 'Stop traffic'}</button>}</div>
        {results[n.zone] && <div className="ops-traffic-result" role="status"><strong>{results[n.zone].state === 'running' ? 'Traffic in progress' : `Test ${results[n.zone].state}`} · {countFormat(results[n.zone].attempted)} / {countFormat(results[n.zone].requested)} requests</strong><progress max={results[n.zone].requested} value={results[n.zone].attempted} /><p>{countFormat(results[n.zone].successful)} succeeded · {countFormat(results[n.zone].failed)} failed · {countFormat(results[n.zone].rerouted)} rerouted</p><p>Served by Zone A: {countFormat(results[n.zone].servedByZone['ap-south-1a'])} · Zone B: {countFormat(results[n.zone].servedByZone['ap-south-1b'])}</p><p>Average API response: {results[n.zone].averageMs} ms</p></div>}</div>
        <button disabled={busy || error !== '' || lab.status !== 'running' || !!lab.fault || ready < 2 || !n.healthy} onClick={() => void act('fault', n.instanceId)}>Simulate this server failing</button></article>)}</div>
      {trafficError && <p className="ops-error" role="alert">{trafficError}</p>}
      {lab?.status !== 'running' && <p className="ops-cloud-note">Start the four-hour session to enable zone traffic tests.</p>}
      {lab && <p className="ops-cloud-summary">{error ? 'Current health unconfirmed' : `${ready} of 2 configured application copies healthy`}. Region: Mumbai, India. <a href="/monitor/database-recovery">Open database recovery</a> for PostgreSQL tests.</p>}
      {lab?.fault && <p className="ops-cloud-fault">Failure demo: {lab.fault.instanceId}. Automatic recovery after {new Date(lab.fault.restoreAt * 1000).toLocaleTimeString()} (subject to server startup time). <button disabled={busy} onClick={() => void act('restore')}>Restore server now</button></p>}
      <p className="ops-cloud-note">Traffic tests use real read-only catalog requests, up to four in parallel. Stop traffic ends the test after its current batch. The four-hour session deadline still applies.</p>
    </div>
  </section>;
}
