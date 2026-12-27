import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Activity, ArrowUpRight, Bell, Check, ChevronRight, CircleHelp, Database, ExternalLink,
  Globe, History, Layers3, LayoutDashboard, LockKeyhole, LogOut, RefreshCw, Server, ShieldCheck, TriangleAlert, Wallet } from 'lucide-react';
import type { Metric, MonitorData } from './types';
import { CloudTrail } from './CloudTrail';
import { FaultLab } from './FaultLab';
import { CloudLab, type Lab } from './CloudLab';
import { Billing } from './Billing';
import { DatabaseRecovery } from './DatabaseRecovery';
import './dashboard.css';

const endpoint = (import.meta.env.VITE_MONITOR_API_URL || '').replace(/\/$/, '');
const billingEnabled = import.meta.env.VITE_ENABLE_BILLING === 'true';
const storageKey = 'resilio_monitor_session';
const format = (n: number | null | undefined, digits = 1) => n == null ? '—' : new Intl.NumberFormat('en', { maximumFractionDigits: digits }).format(n);
const time = (v: string) => new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const alarmNames: Record<string, string> = {
  'resilio-api-errors': 'Application execution', 'resilio-api-service-errors': 'API responses',
  'resilio-db-high-cpu': 'Database CPU', 'resilio-db-low-memory': 'Database memory',
  'resilio-db-low-storage': 'Database storage', 'resilio-site-unhealthy': 'Website availability',
};
function alarmSummary(name: string, state: string) {
  if (state === 'INSUFFICIENT_DATA') return 'Waiting for enough readings to evaluate this check.';
  if (state === 'OK') return 'This check is within its configured limits.';
  if (name === 'resilio-db-low-memory') return 'PostgreSQL has little free memory. Review capacity before increasing traffic.';
  if (name === 'resilio-db-low-storage') return 'Database storage is running low. Review storage capacity.';
  if (name === 'resilio-db-high-cpu') return 'Database CPU has stayed above the configured limit.';
  if (name === 'resilio-site-unhealthy') return 'The website or database health check has failed.';
  return 'This check needs attention. Open the details to see the recorded condition.';
}

function Chart({ metric, color }: { metric?: Metric; color: string }) {
  const points = metric?.points || [];
  const values = points.flatMap(p => p.value == null ? [] : [p.value]);
  if (!values.length) return <div className="ops-chart-empty">No readings in this time window yet.</div>;
  const max = Math.max(...values, 1) * 1.15;
  const width = 620, height = 160;
  const x = (i: number) => 42 + i / Math.max(points.length - 1, 1) * (width - 56);
  const y = (v: number) => height - 20 - v / max * (height - 34);
  let path = '';
  let previous = false;
  points.forEach((p, i) => {
    if (p.value == null) { previous = false; return; }
    path += `${previous ? 'L' : 'M'} ${x(i)} ${y(p.value)} `;
    previous = true;
  });
  return <div className="ops-chart"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${metric?.label}: ${points.length} readings`}>
    {[0, .5, 1].map(f => <g key={f}><line x1="42" x2="606" y1={y(max * f)} y2={y(max * f)} stroke="#e8eef2" strokeDasharray="4 4" />
      <text x="30" y={y(max * f) + 4} textAnchor="end" fill="#748594" fontSize="11">{format(max * f, 0)}</text></g>)}
    <path d={path} fill="none" stroke={color} strokeWidth="2.6" strokeLinejoin="round" />
    {points.map((p, i) => p.value == null ? null : <circle key={p.time} cx={x(i)} cy={y(p.value)} r="2.5" fill={color}>
      <title>{time(p.time)}: {format(p.value)} {metric?.unit}</title></circle>)}
  </svg><div className="ops-chart-times"><span>{points[0] && time(points[0].time)}</span><span>{points.length > 0 && time(points[points.length - 1].time)}</span></div></div>;
}

export function Dashboard() {
  const auditPage = window.location.pathname.replace(/\/$/, '') === '/monitor/cloudtrail';
  const drillPage = window.location.pathname.replace(/\/$/, '') === '/monitor/fault-lab';
  const [lab, setLab] = useState<Lab | null>(null);
  const databasePage = window.location.pathname.replace(/\/$/, '') === '/monitor/database-recovery';
  const [password, setPassword] = useState('');
  const [token, setToken] = useState(() => sessionStorage.getItem(storageKey) || '');
  const [data, setData] = useState<MonitorData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(true);
  const [tab, setTab] = useState(auditPage ? 'cloudtrail' : drillPage ? 'fault-lab' : databasePage ? 'database-recovery' : 'overview');
  useEffect(() => { document.title = 'Resilio | Monitoring'; }, []);
  const load = useCallback(async (value: string) => {
    setBusy(true); setError('');
    try {
      const response = await fetch(`${endpoint}/api/monitoring`, { headers: { Authorization: `Bearer ${value}` }, signal: AbortSignal.timeout(25000) });
      const body = await response.json();
      if (!response.ok) {
        if (response.status === 401) { sessionStorage.removeItem('resilio_simulations_v1'); setLab(null); sessionStorage.removeItem(storageKey); setToken(''); setData(null); }
        throw new Error(body.error || `Monitoring is unavailable (${response.status}).`);
      }
      sessionStorage.setItem(storageKey, value); setToken(value); setPassword(''); setData(body);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not reach monitoring. Try refreshing.'); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { if (token) void load(token); }, [token, load]);
  useEffect(() => {
    if (!token || !auto) return;
    const timer = window.setInterval(() => { if (!document.hidden) void load(token); }, 30000);
    return () => clearInterval(timer);
  }, [token, auto, load]);
  function login(e: FormEvent) { e.preventDefault(); void load(password.trim()); }
  function logout() { sessionStorage.removeItem('resilio_simulations_v1'); setLab(null); sessionStorage.removeItem(storageKey); setToken(''); setData(null); setPassword(''); }
  function navigate(value: string) {
    if (value === 'database-recovery') { window.location.href = '/monitor/database-recovery'; return; }
    if (value === 'fault-lab') { window.location.href = '/monitor/fault-lab'; return; }
    if (value === 'cloudtrail') { window.location.href = '/monitor/cloudtrail'; return; }
    if (databasePage || drillPage || auditPage) { window.location.href = `/monitor#${value}`; return; }
    setTab(value); document.getElementById(value)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  useEffect(() => {
    if (data && !databasePage && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [data, databasePage]);
  const metric = (id: string) => data?.metrics.find(m => m.id === id);
  const active = data?.alarms.filter(a => a.state === 'ALARM') || [];
  const scheduled = lab && ['off','stopping','starting'].includes(lab.status);
  const watch = lab?.status === 'running' ? lab.watch : undefined;
  const current = watch && Date.now() - watch.at * 1000 < 150000;
  const serviceHealth = data && { ...data.health };
  if (serviceHealth && scheduled) {
    serviceHealth.api = serviceHealth.database = lab.status === 'off' ? 'scheduled off' : lab.status;
  } else if (serviceHealth && current) {
    serviceHealth.database = watch.sql.connected ? 'healthy' : watch.database === 'available' ? 'unconfirmed' : watch.database;
  }
  const findings = current ? Object.keys(watch.findings).length : 0;
  const stale = !!data && Date.now() - new Date(data.collectedAt).getTime() > 600000;

  const status = error || stale ? 'Readings unconfirmed' : !data ? 'Connecting' :
    data.health.website !== 'healthy' ? 'Website unavailable' :
    scheduled ? (lab.status === 'off' ? 'Lab scheduled off' : 'Lab ' + lab.status) :
    data.health.api !== 'healthy' ? 'Service interruption' :
    findings || active.length ? 'Needs attention' :
    (data.source === 'aws' && (!current || lab?.nodes.some(n => !n.healthy))) ? 'Readiness unconfirmed' : 'All services healthy';
  const warning = status !== 'All services healthy' && status !== 'Lab scheduled off';
  if (!token) return <div className="ops ops-login">
    <div className="ops-login-brand"><Layers3 size={24} /><strong>Resilio</strong><span>Monitoring</span></div>
    <main className="ops-login-main"><section><span className="ops-login-symbol"><Activity size={36} /></span>
      <h1>Your store.<br />A clearer picture.</h1><p>Health, performance, and alerts together.<br />See what needs your attention in one place.</p>
      <div className="ops-login-services"><Globe size={18} /><span>Website</span><ChevronRight size={15} /><Server size={18} /><span>API</span><ChevronRight size={15} /><Database size={18} /><span>Database</span></div>
    </section><form onSubmit={login}><LockKeyhole size={24} /><h2>Open your dashboard</h2><p>Use the dashboard password supplied with your deployment.</p>
      <label htmlFor="monitor-password">Dashboard password</label><input id="monitor-password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
      {error && <p className="ops-error" role="alert">{error}</p>}
      <button className="ops-primary" disabled={busy}>{busy ? 'Connecting…' : 'Open dashboard'}<ChevronRight size={17} /></button>
      <small><ShieldCheck size={14} />Private dashboard access. Your AWS login is not needed.</small><a href="/">Return to storefront <ArrowUpRight size={14} /></a>
    </form></main><footer>Resilio operations <span>Private access</span></footer>
  </div>;

  return <div className="ops ops-shell">
    <aside className="ops-sidebar"><a className="ops-logo" href="/monitor"><Layers3 size={23} /><strong>Resilio</strong></a>
      <div className="ops-workspace"><span className="ops-workspace-icon">R</span><div><strong>Resilio store</strong><small>{data?.source === 'aws' ? 'AWS deployment' : 'Docker deployment'}</small></div><ChevronRight size={15} /></div>
      <nav aria-label="Monitoring navigation">
        <button className={tab === 'overview' ? 'selected' : ''} onClick={() => navigate('overview')}><LayoutDashboard size={18} />Overview</button>
        <button className={tab === 'resources' ? 'selected' : ''} onClick={() => navigate('resources')}><Server size={18} />Resources</button>
        {data?.source === 'aws' && <button className={tab === 'cloud-nodes' ? 'selected' : ''} onClick={() => navigate('cloud-nodes')}><Layers3 size={18} />Nodes & traffic</button>}
        {(data?.source === 'aws' || drillPage) && <button className={drillPage ? 'selected' : ''} onClick={() => navigate('fault-lab')}><ShieldCheck size={18} />Fault lab</button>}
        {(data?.source === 'aws' || databasePage) && <button className={tab === 'database-recovery' ? 'selected' : ''} onClick={() => navigate('database-recovery')}><Database size={18} />Database recovery</button>}
        {(data?.source === 'aws' || auditPage) && <button className={auditPage ? 'selected' : ''} onClick={() => navigate('cloudtrail')}><History size={18} />CloudTrail</button>}
        {billingEnabled && data?.source === 'aws' && <button className={tab === 'billing' ? 'selected' : ''} onClick={() => navigate('billing')}><Wallet size={18} />Billing</button>}
        <button className={tab === 'alerts' ? 'selected' : ''} onClick={() => navigate('alerts')}><Bell size={18} />Alerts {active.length > 0 && <b>{active.length}</b>}</button>
      </nav><div className="ops-sidebar-bottom"><p><ShieldCheck size={16} />{data?.source === 'aws' ? 'Cloud lab workspace' : 'Monitoring workspace'}</p><a href="/" target="_blank" rel="noreferrer"><ExternalLink size={16} />Open storefront</a><button onClick={logout}><LogOut size={16} />Sign out</button></div>
    </aside>
    <div className="ops-workarea"><header className="ops-topbar"><span>Resilio <ChevronRight size={14} /> Monitoring</span><span><span className="ops-dot" />{data?.source === 'aws' ? 'Mumbai region' : 'Local containers'}</span></header>
      {auditPage ? <CloudTrail endpoint={endpoint} token={token} /> : drillPage ? <>{error && <p className="ops-error" role="alert">{error}</p>}<FaultLab endpoint={endpoint} token={token} connected={!!data && !error}/></> : databasePage ? <DatabaseRecovery endpoint={endpoint} token={token} /> : <main className="ops-main" id="overview"><div className="ops-page-heading"><div><h1>Store overview</h1><p>A live view of the services behind your storefront.</p></div><div className="ops-controls"><label><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />Auto-refresh</label><button disabled={busy} onClick={() => void load(token)}><RefreshCw size={15} className={busy ? 'ops-spin' : ''} />Refresh</button></div></div>
        {error && <div className="ops-error ops-notice" role="alert">{error} {data && 'Showing the last successful reading.'}</div>}
        {stale && <div className="ops-error ops-notice">These readings are more than ten minutes old. Refresh to check the latest state.</div>}
        <section className={`ops-status-banner ${warning ? 'warning' : ''}`} aria-live="polite"><span className="ops-status-icon">{warning ? <TriangleAlert size={24} /> : <Activity size={24} />}</span><div><h2>{status}</h2><p>{data ? `${active.length ? `${active.length} active ${active.length === 1 ? 'alert' : 'alerts'}. ` : ''}${findings ? findings + ' watchdog findings. ' : ''}Last checked at ${time(data.collectedAt)}. ${data.source === 'aws' ? 'AWS metrics arrive in five-minute intervals.' : 'Readings are from your running containers.'}` : 'Fetching your services and metrics…'}</p></div><span className="ops-live"><span className="ops-dot" />{busy ? 'Updating' : error || stale ? 'Unconfirmed' : 'Connected'}</span></section>
        <section className="ops-service-map" aria-label="Service health">{[
          { id: 'website', name: 'Storefront', detail: 'Your customer-facing website', icon: Globe },
          { id: 'api', name: 'Application API', detail: data?.source === 'aws' ? 'EC2 servers through Lambda router' : 'Node.js container', icon: Server },
          { id: 'database', name: 'PostgreSQL', detail: data?.source === 'aws' ? 'Private Amazon RDS' : 'Private database container', icon: Database },
        ].map((service, i) => <div className="ops-service" key={service.id}><span className="ops-service-icon"><service.icon size={21} /></span><div><h3>{service.name}</h3><p>{service.detail}</p></div><span className={`ops-pill ${serviceHealth?.[service.id as keyof MonitorData['health']] === 'healthy' ? 'healthy' : 'unknown'}`}>{serviceHealth ? serviceHealth[service.id as keyof MonitorData['health']] : 'Checking'}</span>{i < 2 && <ChevronRight className="ops-service-arrow" size={18} />}</div>)}</section>
        <section className="ops-summary">{[
          { id: 'requests', title: 'App requests', unit: '', detail: 'Over the last 60 minutes' },
          { id: 'render', title: 'Client render time', unit: 'ms', detail: 'Latest browser completion average' },
          { id: 'errors', title: 'Server errors', unit: '', detail: 'Over the last 60 minutes' },
        ].map(s => <div key={s.id}><span>{s.title}</span><strong>{format(metric(s.id)?.value)}<small>{s.unit}</small></strong><p>{s.detail}</p></div>)}<div><span>Active alerts</span><strong className={active.length ? 'ops-amber' : ''}>{data ? active.length : '—'}</strong><p>{data ? `${data.alarms.length} configured checks` : 'Fetching configured checks'}</p></div></section>
        <section className="ops-chart-grid"><article className="ops-panel"><div className="ops-panel-title"><div><h2>Request traffic</h2><p>Requests per {data?.source === 'aws' ? 'five minutes' : 'minute'}</p></div><span className="ops-legend"><i />Requests</span></div><Chart metric={metric('requests')} color="#176b7a" /></article><article className="ops-panel"><div className="ops-panel-title"><div><h2>Client render completion</h2><p>Navigation to painted storefront, including catalog and visible assets</p></div><span className="ops-legend blue"><i />Render time</span></div><Chart metric={metric('render')} color="#537fc4" /></article></section>
        {data?.source === 'aws' && <CloudLab endpoint={endpoint} token={token} onSnapshot={setLab} />}
        {billingEnabled && data?.source === 'aws' && <Billing endpoint={endpoint} token={token} />}
        <section id="resources" className="ops-resource-section"><div className="ops-section-heading"><h2>Resource usage</h2><span>Latest available readings</span></div><div className="ops-resource-grid">{['cpu', 'memory', 'connections', 'storage'].map(id => {
          const m = metric(id); return <article className="ops-resource" key={id}><div><span>{id === 'cpu' ? <Activity size={17} /> : id === 'connections' ? <Layers3 size={17} /> : <Database size={17} />}{m?.label || ({ cpu: 'CPU', memory: 'Memory', connections: 'Connections', storage: 'Storage' }[id])}</span><CircleHelp size={14} /></div><strong>{format(m?.value)}<small>{m?.unit}</small></strong>{id === 'cpu' ? <div className="ops-meter"><span style={{ width: `${Math.min(100, m?.value || 0)}%` }} /></div> : <div className="ops-resource-line" />}<p>{m?.value == null ? 'Reading unavailable' : data?.source === 'aws' ? 'Reported by Amazon RDS' : id === 'memory' || id === 'cpu' ? 'App process, not host total' : 'Reported by PostgreSQL'}</p></article>;
        })}</div></section>
        <section id="alerts" className="ops-panel ops-alerts"><div className="ops-panel-title"><div><h2>Alerts & recent activity</h2><p>Current conditions and recorded alarm changes.</p></div><span className="ops-count">{active.length} active</span></div><div className="ops-alert-list">
          {!data && <p className="ops-empty">Loading monitoring checks…</p>}
          {data && !data.alarms.length && <p className="ops-empty"><Check size={17} />No active local service alerts.</p>}
          {data?.alarms.slice().sort((a, b) => Number(b.state === 'ALARM') - Number(a.state === 'ALARM')).map(a => <div className="ops-alert-row" key={a.name}><span className={`ops-alert-symbol ${a.state === 'ALARM' ? 'warning' : ''}`}>{a.state === 'ALARM' ? <TriangleAlert size={18} /> : <Check size={18} />}</span><div><h3>{alarmNames[a.name] || a.name.replace(/-/g, ' ')}</h3><p>{a.name === 'Database connection' ? a.reason : alarmSummary(a.name, a.state)}</p><details className="ops-alarm-details"><summary>View recorded details</summary><p>{a.reason}</p></details></div><span className={`ops-pill ${a.state === 'ALARM' ? 'unknown' : 'healthy'}`}>{a.state === 'ALARM' ? 'Needs attention' : a.state === 'OK' ? 'Healthy' : 'No data'}</span></div>)}
          {!!data?.events.length && <div className="ops-event-heading">Recent state changes</div>}{data?.events.slice(0, 6).map((e, i) => <div className="ops-event" key={`${e.time}-${i}`}><span className="ops-dot" /><div><strong>{e.title}</strong><p>{e.detail}</p></div><time>{time(e.time)}</time></div>)}
        </div></section>
        <footer className="ops-footer"><span><ShieldCheck size={14} />{data?.source === 'aws' ? 'Cloud lab controls enabled' : 'Read-only monitoring'}</span><p>{data?.note || 'Only real service readings are displayed.'}</p></footer>
      </main>}
    </div>
  </div>;
}
