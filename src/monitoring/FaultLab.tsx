import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, CircleAlert, Database, FlaskConical, Network, Play, Server, ShoppingBag } from 'lucide-react';
import scenarios from './scenarios.json';
import './fault-lab.css';
import { Experiments, tools, type Tool } from './Experiments';
import { Canary } from './Canary';

const groups = [
  { title:'Servers', icon:Server }, { title:'Network', icon:Network },
  { title:'Database', icon:Database }, { title:'Orders', icon:ShoppingBag },
];
export type Result = {
  scenario:string; zone:string; simulated:boolean; passed:boolean;
  steps:{stage:string; detail:string; ms:number; ok:boolean}[];
  completedAt:string;
};
const historyKey = 'resilio_simulations_v1';
function previousRuns():Result[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(historyKey) || '[]');
    return Array.isArray(saved) ? saved.filter(r => r?.simulated === true && scenarios.some(s=>s.id===r.scenario)
      && ['ap-south-1a','ap-south-1b'].includes(r.zone) && typeof r.completedAt === 'string'
      && Array.isArray(r.steps) && r.steps.length && r.steps.every(validStep)).slice(0, 10) : [];
  } catch { return []; }
}

function validStep(s:Result['steps'][number]) {
  return s && typeof s.stage === 'string' && typeof s.detail === 'string' && typeof s.ok === 'boolean' && Number.isFinite(s.ms);
}

const activeTool = () => tools.find(t => '#'+t.id === location.hash)?.id ?? 'drills';

export function FaultLab({endpoint, token, connected}:{endpoint:string; token:string; connected:boolean}) {
  const [tool, setTool] = useState<Tool>(activeTool);
  useEffect(() => {
    const change = () => setTool(activeTool());
    window.addEventListener('hashchange',change);
    return () => window.removeEventListener('hashchange',change);
  },[]);
  const [selected, select] = useState(scenarios[0]);
  const [zone, setZone] = useState('ap-south-1a');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result>();
  const [history, setHistory] = useState(previousRuns);
  const [error, setError] = useState('');
  function choose(item:typeof selected) {
    select(item);
    setError('');
    setResult(undefined);
  }
  async function execute(scenario:string, target:string, save:boolean) {
      if (!scenarios.some(s => s.id === scenario) || !['ap-south-1a','ap-south-1b'].includes(target)) throw new Error('Unsupported recording.');
      const response = await fetch(endpoint + '/api/lab', {method:'POST', signal:AbortSignal.timeout(20000),
        headers:{authorization:'Bearer '+token,'content-type':'application/json'},
        body:JSON.stringify({action:'drill', scenario, zone:target})});
      const body = await response.json();
      if (!response.ok || body.simulated !== true || body.zone !== target || body.scenario !== scenario ||
        !Array.isArray(body.steps) || !body.steps.length || !body.steps.every(validStep) || typeof body.passed !== 'boolean')
        throw new Error(body.error || 'No matching drill evidence returned.');
      const record = {...body, completedAt:new Date().toISOString()};
      if (!save) return record;
      const recent = [record,...history].slice(0,10);
      setHistory(recent);
      try { sessionStorage.setItem(historyKey, JSON.stringify(recent)); } catch { /* tab memory only */ }
      return record;
  }
  async function run() {
    setPending(true);
    setResult(undefined);
    setError('');
    try {
      setResult(await execute(selected.id,zone,true));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No drill result received.');
    } finally { setPending(false); }
  }
  const model = ['switch','lag','split-brain'].includes(selected.id);
  const routing = ['Servers','Network'].includes(selected.group);
  return <main className="ops-main drill">
    <div className="ops-page-heading"><div><h1>Fault lab</h1><p>Run a failure, inspect the response and verify recovery.</p></div>
      <span className="drill-badge"><FlaskConical size={16}/> {tool==='drills' || tool==='replay' ? 'Isolated simulation' : 'Lab traffic only'}</span></div>
    <nav className="exp-tabs" aria-label="Fault lab tools">{tools.map(t =>
      <a key={t.id} href={'#'+t.id} aria-current={tool===t.id?'page':undefined}><t.icon size={16}/>{t.title}</a>)}</nav>
    {tool === 'canary' ? <Canary connected={connected && !pending}/> : tool !== 'drills' ? <Experiments key={tool} tool={tool} history={history} execute={execute} endpoint={endpoint} token={token} connected={connected && !pending}/> : <>
    <div className="drill-layout">
      <section className="ops-panel drill-picker">
        <h2>Failure scenarios <span>{scenarios.length}</span></h2>
        <div className="drill-groups">{groups.map(g =>
          <button key={g.title} disabled={pending} aria-pressed={selected.group === g.title}
            onClick={() => choose(scenarios.find(s => s.group === g.title)!)}><g.icon size={15}/>{g.title}</button>)}</div>
        <div className="drill-items">{scenarios.filter(s => s.group === selected.group).map(s =>
          <button key={s.id} disabled={pending} aria-pressed={s.id === selected.id} onClick={() => choose(s)}>{s.title}<ArrowRight size={15}/></button>)}</div>
      </section>
      <section className="ops-panel drill-view">
        <h2>{selected.title}</h2><p>{selected.detail}</p>
        <div className="drill-settings">
          <label>{routing ? 'Affected zone' : 'Starting writer'}<select disabled={pending} value={zone} onChange={e => {setZone(e.target.value); choose(selected);}}>
            <option value="ap-south-1a">Mumbai A · ap-south-1a</option><option value="ap-south-1b">Mumbai B · ap-south-1b</option>
          </select></label>
          <button className="ops-primary" disabled={!connected || pending} onClick={run}><Play size={15}/>{pending ? 'Running checks…' : 'Run simulation'}</button>
        </div>
        <div className="drill-scope"><strong>{routing ? 'Router test' : model ? 'Writer switch model' : 'Checkout test'}</strong>
          <p>{routing ? 'Uses the storefront router with simulated servers and an accelerated cooldown.' :
            model ? 'Uses an in-memory queue and two simulated databases. Live checkout has no queue or automatic writer switch.' :
            'Uses the checkout code with a simulated database and synthetic orders. Pending messages exist only during this run.'} No customer traffic or AWS resources are changed.</p></div>
        <div aria-live="polite">
          {error && <p className="ops-error" role="alert">Unverified · {error}</p>}
          {result ? <>
            <h3 className={result.passed ? 'passed' : 'failed'}>{result.passed ? 'Simulation verified' : 'Verification failed'}</h3>
            <ol>{result.steps.map((step,i) => <li key={i} className={step.ok ? 'passed' : 'failed'}>
              {step.ok ? <CheckCircle2 size={16}/> : <CircleAlert size={16}/>}<div><strong>{step.stage}</strong><p>{step.detail}</p></div><small>+{step.ms} ms</small></li>)}</ol>
            <p>Times measure test execution only. Production recovery time and data loss are unmeasured.</p>
          </> : !error && <p className="drill-empty">{pending ? 'Checking the recovery path…' : 'Run this scenario to see the detection and verification steps.'}</p>}
        </div>
      </section>
    </div>
    <section className="ops-panel drill-history"><h2>Recent simulations</h2><p>Last ten runs in this tab. Select a run to inspect the evidence.</p>
      {!history.length && <p className="drill-empty">No simulations yet.</p>}
      {history.map(r => {
        const item = scenarios.find(s => s.id === r.scenario);
        return item && <button key={r.completedAt} disabled={pending} onClick={() => {choose(item); setZone(r.zone); setResult(r);}}>
          <span className={r.passed ? 'passed' : 'failed'}>{r.passed ? 'Verified' : 'Failed'}</span><strong>{item.title}</strong><span>{r.zone}</span><time>{new Date(r.completedAt).toLocaleTimeString()}</time></button>;
      })}</section></>}
    <p className="drill-links">For live AWS tests, open <a href="/monitor#cloud-nodes">Nodes &amp; traffic</a> or <a href="/monitor/database-recovery">Database recovery</a>.</p>
  </main>;
}
