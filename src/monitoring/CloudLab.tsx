import { useCallback, useEffect, useRef, useState } from 'react';
import { Globe, Server } from 'lucide-react';

interface Node { instanceId: string; zone: string; region: string; state: string; healthy: boolean | null; latencyMs?: number; memoryMiB?: number }
interface Finding { title:string; action:string; since:number }
export interface Lab {
  watch?: { at:number; findings:Record<string,Finding>; database:string; sql:{ connected?:boolean; connections?:number; capacity?:number } };
  history?: (Finding & {ended:number})[];
  status: string; deadline?: number; fault?: { instanceId: string; restoreAt: number } | null; lastError?: string; nodes: Node[] }
interface TrafficResult { durationsMs?:number[]; zone: string; attempted: number; successful: number; failed: number; averageMs: number; elapsedMs: number; servedByZone: Record<string, number>; rerouted: number }
interface TrafficRun extends TrafficResult { requested: number; p95?:number; rate?:number; state: 'running' | 'completed' | 'stopped' | 'interrupted' }
interface TrafficReading { counts: { zoneA: number; zoneB: number; rerouted: number; failed: number }; source: 'logs' | 'metrics'; windowSeconds: number; checkedAt: string; available: boolean }
const batchSize = 20;
const countFormat = (value: number) => new Intl.NumberFormat().format(value);
function Watch({lab}:{lab:Lab}) {
  const snapshot = lab.watch;
  const running = lab.status === 'running';
  const fresh = snapshot && Date.now() - snapshot.at * 1000 < 150000;
  const findings = Object.values(snapshot?.findings || {});
  return <section className="ops-panel watch" aria-label="Watchdog incidents">
    <div className="watch-heading"><h2>Recovery watchdog</h2><a href="/monitor/fault-lab">Run an isolated simulation</a></div>
    {!running ? <p>Live checks run once a minute during an active session. Simulations also work with the lab off.</p> :
      !snapshot ? <p>Waiting for the first scheduled check.</p> : <>
      <p>{fresh ? 'Checked' : 'Stale reading from'} {new Date(snapshot.at*1000).toLocaleTimeString()} · RDS {snapshot.database} · SQL {snapshot.sql.connected ? 'connected' : 'unconfirmed'}
        {snapshot.sql.capacity ? ' · ' + snapshot.sql.connections + ' / ' + snapshot.sql.capacity + ' connections' : ''}</p>
      {!findings.length && fresh && <p>No issues detected by this check.</p>}
      {findings.map((f,i) => <div className="watch-line" key={i}><div><strong className="ops-amber">{f.title}</strong><p>{f.action}</p></div><time>Since {new Date(f.since*1000).toLocaleTimeString()}</time></div>)}
    </>}
    {!!lab.history?.length && <details><summary>Cleared findings · {lab.history.length}</summary>
      {lab.history.map((f,i) => <div className="watch-line" key={i}><div><strong>{f.title}</strong><p>{f.ended-f.since} seconds between detection and clearance</p></div><time>{new Date(f.ended*1000).toLocaleString()}</time></div>)}</details>}
  </section>;
}
export function CloudLab({ endpoint, token, onSnapshot }: { endpoint: string; token: string; onSnapshot:(lab:Lab|null)=>void }) {
  const [rate, setRate] = useState('5');
  const [parallel, setParallel] = useState('2');
  const validLimits = Number.isInteger(+rate) && +rate >= 1 && +rate <= 20 && Number.isInteger(+parallel) && +parallel >= 1 && +parallel <= 4;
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
  useEffect(() => { onSnapshot(error ? null : lab); }, [lab, error, onSnapshot]);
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
    if (!validLimits || !Number.isSafeInteger(requested) || requested < 1 || trafficRunning.current) return;
    trafficRunning.current = true; cancelTraffic.current = false;
    setTrafficZone(zone); setTrafficError(''); setStoppingTraffic(false);
    let result: TrafficRun = { zone, requested, attempted: 0, successful: 0, failed: 0, averageMs: 0, elapsedMs: 0,
      servedByZone: { 'ap-south-1a': 0, 'ap-south-1b': 0 }, rerouted: 0, state: 'running' };
    const report = () => {
      const snapshot = result;
      setResults(previous => ({ ...previous, [zone]: snapshot }));
    };
    report();
    const started = performance.now();
    const timings:number[] = [];
    try {
      while (result.attempted < requested && !cancelTraffic.current) {
        const count = Math.min(batchSize, +rate, requested - result.attempted);
        const batchStarted = performance.now();
        const r = await fetch(`${endpoint}/api/lab`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'traffic', zone, count, concurrency: +parallel, rate: +rate }), signal: AbortSignal.timeout(25000) });
        const body: TrafficResult & { error?: string } = await r.json();
        if (!r.ok || body.zone !== zone || !(body.attempted > 0 && body.attempted <= count) || !body.servedByZone) throw new Error(body.error || 'Traffic test could not complete.');
        const attempted = result.attempted + body.attempted;
        timings.push(...(body.durationsMs || []));
        if (timings.length > 1000) timings.splice(0,timings.length-1000);
        const elapsed = performance.now()-started;
        const sorted = [...timings].sort((a,b) => a-b);
        result = { ...result, attempted, successful: result.successful + body.successful, failed: result.failed + body.failed,
          rerouted: result.rerouted + body.rerouted, averageMs: Math.round((result.averageMs * result.attempted + body.averageMs * body.attempted) / attempted),
          elapsedMs: Math.round(elapsed), rate: attempted * 1000 / elapsed, p95: sorted[Math.ceil(sorted.length*.95)-1], servedByZone: Object.fromEntries(Object.entries(result.servedByZone).map(([key, value]) => [key, value + (body.servedByZone[key] || 0)])) };
        report();
        if (body.failed || body.attempted < count || (result.p95 ?? 0) >= 1500) {
          cancelTraffic.current = true;
          setTrafficError('Safety stop after an error, batch deadline or p95 latency of at least 1.5 seconds. Check server and database health before increasing traffic.');
          break;
        }
        if (attempted < requested) await new Promise(resolve => setTimeout(resolve, Math.max(0, 1000 - (performance.now()-batchStarted))));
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
      {lab && !error && <Watch lab={lab}/>}
      <section className="ops-live-traffic" aria-label="Live request counts"><div className="ops-live-traffic-heading"><div><h3>Live request counts</h3><p>{reading?.source === 'metrics' ? 'Last 5 minutes · CloudWatch metrics may lag' : 'Last 60 seconds · refreshes every 10 seconds'}</p></div><span className="ops-count">{readingError ? 'Readings unavailable' : reading?.checkedAt ? `Checked ${new Date(reading.checkedAt).toLocaleTimeString()}` : 'Connecting'}</span></div>
        <div className="ops-live-traffic-grid">{[
          ['Requests served', reading ? reading.counts.zoneA + reading.counts.zoneB : 0], ['Zone A', reading?.counts.zoneA ?? 0], ['Zone B', reading?.counts.zoneB ?? 0], ['Rerouted', reading?.counts.rerouted ?? 0], ['Unavailable', reading?.counts.failed ?? 0],
        ].map(([label, value]) => <div key={label}><span>{label}</span><strong>{reading?.available && !readingError ? countFormat(Number(value)) : '—'}</strong></div>)}</div><p>Includes real storefront API requests and dashboard test requests recorded by AWS.</p>{readingError && <p className="ops-error" role="alert">{readingError}</p>}
      </section>
      <h2>Load tester</h2>
      <div className="ops-zone-controls">
        <label>Target requests/s (1–20)<input type="number" min={1} max={20} value={rate} disabled={!!trafficZone} onChange={e=>setRate(e.target.value)}/></label>
        <label>Parallel requests (1–4)<input type="number" min={1} max={4} value={parallel} disabled={!!trafficZone} onChange={e=>setParallel(e.target.value)}/></label>
      </div>
      <p>Set a request count below. The test stops after a batch with an error or a p95 of 1.5 seconds or more.</p>
      <div className="ops-cloud-entry"><Globe size={22} /><div><strong>Public website and API Gateway</strong><p>Unavailable zones are bypassed until they pass a health check.</p></div></div>
      <div className="ops-cloud-branches" aria-hidden="true"><span /><span /></div>
      <div className="ops-cloud-nodes">{lab?.nodes.map(n => <article key={n.instanceId} className={error ? 'unknown' : n.healthy ? 'healthy' : 'unhealthy'}><Server size={24} /><h3>{n.zone}</h3><p>{n.instanceId}</p><span className={`ops-pill ${n.healthy && !error ? 'healthy' : 'unknown'}`}>{error ? 'Unconfirmed' : lab.status === 'off' ? 'Scheduled off' : n.healthy ? 'Application healthy' : n.healthy === null ? 'Application unconfirmed' : 'Application unavailable'}</span><p>Server: {n.state}</p><p>{n.latencyMs != null ? `Probe response: ${n.latencyMs} ms` : 'Waiting for app health probe'}</p>{n.memoryMiB != null && <p>App memory: {n.memoryMiB.toFixed(1)} MiB</p>}
        <div className="ops-zone-traffic"><h4>Test traffic</h4><p>{!n.healthy && ready > 0 ? 'Requests will fail over to the healthy zone.' : 'Send catalog requests with this zone preferred.'}</p><div className="ops-zone-controls"><label>Request count <input type="number" min="1" step="1" inputMode="numeric" placeholder="Enter count" value={counts[n.zone] ?? ''} disabled={!!trafficZone} onChange={e => setCounts(previous => ({ ...previous, [n.zone]: e.target.value }))} /></label><button disabled={busy || !!error || lab.status !== 'running' || ready === 0 || !validLimits || !!trafficZone || !Number.isSafeInteger(Number(counts[n.zone])) || Number(counts[n.zone]) < 1} onClick={() => void addTraffic(n.zone)}>{trafficZone === n.zone ? 'Sending…' : 'Add traffic'}</button>{trafficZone === n.zone && <button disabled={stoppingTraffic} onClick={stopTraffic}>{stoppingTraffic ? 'Stopping…' : 'Stop traffic'}</button>}</div>
        {results[n.zone] && <div className="ops-traffic-result" role="status"><strong>{results[n.zone].state === 'running' ? 'Traffic in progress' : `Test ${results[n.zone].state}`} · {countFormat(results[n.zone].attempted)} / {countFormat(results[n.zone].requested)} requests</strong><progress max={results[n.zone].requested} value={results[n.zone].attempted} /><p>{countFormat(results[n.zone].successful)} succeeded · {countFormat(results[n.zone].failed)} failed · {countFormat(results[n.zone].rerouted)} rerouted</p><p>Served by Zone A: {countFormat(results[n.zone].servedByZone['ap-south-1a'])} · Zone B: {countFormat(results[n.zone].servedByZone['ap-south-1b'])}</p><p>Average API response: {results[n.zone].averageMs} ms · p95 (last 1,000) {results[n.zone].p95 ?? '—'} ms · {results[n.zone].rate?.toFixed(1) ?? '—'} requests/s including dashboard overhead</p></div>}</div>
        <button disabled={busy || error !== '' || lab.status !== 'running' || !!lab.fault || ready < 2 || !n.healthy} onClick={() => void act('fault', n.instanceId)}>Simulate this server failing</button></article>)}</div>
      {trafficError && <p className="ops-error" role="alert">{trafficError}</p>}
      {lab?.status !== 'running' && <p className="ops-cloud-note">Start the four-hour session to enable zone traffic tests.</p>}
      {lab && <p className="ops-cloud-summary">{error ? 'Current health unconfirmed' : `${ready} of 2 configured application copies healthy`}. Region: Mumbai, India. <a href="/monitor/database-recovery">Open database recovery</a> for PostgreSQL tests.</p>}
      {lab?.fault && <p className="ops-cloud-fault">Failure demo: {lab.fault.instanceId}. Automatic recovery after {new Date(lab.fault.restoreAt * 1000).toLocaleTimeString()} (subject to server startup time). <button disabled={busy} onClick={() => void act('restore')}>Restore server now</button></p>}
      <p className="ops-cloud-note">Traffic tests use real read-only catalog requests, up to four in parallel. The target rate is a ceiling for each batch. Dashboard overhead can reduce throughput. Stop traffic ends the test after its current batch. The four-hour session deadline still applies.</p>
    </div>
  </section>;
}
