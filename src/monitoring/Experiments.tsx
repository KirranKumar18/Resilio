import { useEffect, useState } from 'react';
import { Activity, CircleCheck, CircleX, FlaskConical, GitBranch, History, Pause, Play, RotateCcw, SkipForward } from 'lucide-react';
import type { Result } from './FaultLab';
import scenarios from './scenarios.json';
import './experiments.css';

export const tools = [
  {id:'drills', title:'Failure scenarios', icon:FlaskConical},
  {id:'trace', title:'Distributed tracing', icon:Activity},
  {id:'canary', title:'Canary deployments', icon:GitBranch},
  {id:'replay', title:'Incident replay', icon:History},
] as const;
export type Tool = typeof tools[number]['id'];
interface Props {
  tool:Exclude<Tool,'drills'|'canary'>; history:Result[]; endpoint:string; token:string; connected:boolean;
  execute:(scenario:string,zone:string,save:boolean)=>Promise<Result>;
}
interface Evidence {
  traceId:string; mode:'live'|'demo'; action:'trace'; passed:boolean;
  browserMs:number; monitorMs:number; controllerMs:number; routerMs:number;
}
interface Trace extends Evidence {
  action:'trace'; servedBy:string|null; products:number|null; rows:number|null;
  spans:{name:string; id:string; ms:number; offset:number; injected:boolean; ok:boolean}[];
}
type Playback = Trace | {action:'replay'; original:Result; latest:Result};
const label = (id:string)=>scenarios.find(s=>s.id===id)?.title;
const duration = (n:number) => n.toLocaleString('en',{maximumFractionDigits:2})+' ms';
const instructions = {
  trace:'Follow one catalog request from the browser through three Lambda functions. Inject a timeout to see the router try the other zone.',
  replay:'Run a recorded fault again in its original zone. Compare each recovery check with the saved evidence. No real outages or customer requests are replayed.',
};
const durationField = (ms:number)=>Number.isFinite(ms) && ms>=0;

function TraceView({data,step}:{data:Trace;step:number}) {
  const live = data.mode==='live';
  const rows = [
    {name:'Browser round trip',ms:data.browserMs},
    {name:'Monitor → controller',ms:data.monitorMs},
    {name:'Controller → router',ms:data.controllerMs},
    {name:'Router execution',ms:data.routerMs},
    ...data.spans.map(s=>({...s,name:s.name==='Catalog count' ? live?'PostgreSQL count':'Simulated count' :
      (s.injected?'Timeout · ':live?'EC2 · ':'Demo · ')+s.name})),
  ];
  const max=Math.max(1,...rows.map(r=>r.ms));
  return <>
    <div className="exp-summary"><span>Round trip <strong>{duration(data.browserMs)}</strong></span><span>Catalog source <strong>{data.servedBy ?? 'Unavailable'}</strong></span><span>API / count check <strong>{data.products ?? '—'} / {data.rows ?? '—'}</strong></span></div>
    <div className="exp-bars">{rows.slice(0,step).map((r,i)=>
      <div key={i} className={'exp-bar '+('ok' in r && !r.ok?'bad':'')}><span>{r.name}</span>
        <div><i style={{width:Math.max(.7,r.ms/max*100)+'%'}}/></div><b>{duration(r.ms)}</b></div>)}</div>
    <p>Each bar shows elapsed time. Parent calls include their children. The count check is a separate read after the catalog request.</p>
    <details><summary>Router span IDs and start times</summary>{data.spans.map(s=>
      <p key={s.id}>{s.name} · <code>{s.id}</code> · +{duration(s.offset)} · {s.injected?'Injected timeout':s.ok?'OK':'Failed'}</p>)}</details>
  </>;
}

function ReplayView({data,step}:{data:Extract<Playback,{action:'replay'}>;step:number}) {
  const {original,latest}=data;
  return <>
    <p>{label(original.scenario)} · {original.zone} · Recorded {new Date(original.completedAt).toLocaleString()}</p>
    <div className="exp-compare"><strong>Original recording</strong><strong>Fresh run</strong></div>
    {Array.from({length:step},(_,i)=><div className="exp-compare" key={i}>
      {[original,latest].map((record,j)=>{
        const s=record.steps[i];
        return <div key={j}>{s?<><strong className={s.ok?'passed':'failed'}>{s.stage} · {s.ok?'Pass':'Fail'}</strong><small>+{duration(s.ms)}</small><p>{s.detail}</p></>:<p>Step missing</p>}</div>;
      })}</div>)}
    <p>Comparison includes check names, outcomes and details. Timing differences are expected and ignored.</p>
  </>;
}

function PlaybackPanel({data}:{data:Playback}) {
  const length=data.action==='trace'?data.spans.length+4:Math.max(data.original.steps.length,data.latest.steps.length);
  const [step,setStep]=useState(1);
  const [playing,play]=useState(true);
  const finished=step===length;
  useEffect(()=>{
    if (!playing || finished) return;
    const timer=setTimeout(()=>setStep(v=>Math.min(length,v+1)),750);
    return ()=>clearTimeout(timer);
  },[step,playing,finished,length,data.action]);
  let ok:boolean, summary:string;
  if(data.action==='replay') {
    const {original,latest}=data;
    const same=original.passed===latest.passed && original.steps.length===latest.steps.length && original.steps.every((s,i)=>{
      const r=latest.steps[i];return s.stage===r.stage && s.detail===r.detail && s.ok===r.ok;
    });
    ok=latest.passed;
    summary=same?(ok?'Recovery reproduced':'Failure reproduced'):ok?'Recovery passed with changed evidence':'Recovery changed · verification failed';
  } else {
    ok=data.passed;
    summary=ok?(data.spans.length>2?'Failover verified':'Catalog verified'):'Trace incomplete or count mismatch';
  }
  return <section className="exp-playback">
    <div className="exp-actions"><strong>Playback · {step} of {length}</strong>
      <button onClick={()=>{if(finished)setStep(1);play(finished || !playing);}}>
        {finished?<RotateCcw size={14}/>:playing?<Pause size={14}/>:<Play size={14}/>}{finished?'Play again':playing?'Pause':'Resume'}</button>
      <button disabled={finished} onClick={()=>{play(false);setStep(length);}}><SkipForward size={14}/>Show all</button></div>
    {data.action==='trace'?<TraceView data={data} step={step}/>:<ReplayView data={data} step={step}/>}
    <div aria-live="polite">{finished && <div className={'exp-verdict '+(ok?'passed':'failed')}>{ok?<CircleCheck size={17}/>:<CircleX size={17}/>}{summary}</div>}</div>
    {data.action!=='replay' && <p className="exp-id">Trace ID · <code>{data.traceId}</code></p>}
  </section>;
}

export function Experiments({tool,history,execute,endpoint,token,connected}:Props) {
  const [mode,setMode]=useState('demo');
  const [zone,setZone]=useState('ap-south-1a');
  const [fault,setFault]=useState(true);
  const [recording,setRecording]=useState(history[0]?.completedAt ?? '');
  const [pending,setPending]=useState(false);
  const [result,setResult]=useState<Playback>();
  const [error,setError]=useState('');
  const title=tools.find(t=>t.id===tool)!.title;
  const original=history.find(r=>r.completedAt===recording);
  const replay=tool==='replay', trace=tool==='trace';
  async function run() {
    setPending(true); setError(''); setResult(undefined);
    try {
      if (tool==='replay') {
        const source=original ?? await execute('crash',zone,true);
        setRecording(source.completedAt);
        const latest=await execute(source.scenario,source.zone,false);
        setResult({action:'replay',original:source,latest});
      } else {
        const start=performance.now();
        const response=await fetch(endpoint+'/api/lab',{method:'POST',signal:AbortSignal.timeout(24000),
          headers:{authorization:'Bearer '+token,'content-type':'application/json'},
          body:JSON.stringify({action:tool,mode,zone,fault})});
        const body=await response.json();
        if(!response.ok) throw new Error(body.error || 'Experiment unavailable.');
        if(body.action!==tool || body.mode!==mode || body.zone!==zone || body.fault!==fault ||
          !/^[0-9a-f]{32}$/.test(body.traceId) || typeof body.passed!=='boolean' ||
          ![body.monitorMs,body.controllerMs,body.routerMs].every(durationField) ||
          !body.spans?.length || !body.spans.every((s:{ms:number})=>durationField(s.ms))) throw new Error('Incomplete experiment evidence.');
        setResult({...body,browserMs:performance.now()-start});
      }
    } catch(e) { setError(e instanceof Error?e.message:'Experiment failed.'); }
    finally {setPending(false);}
  }
  return <div className="exp-grid">
    <section className="ops-panel exp-config">
      <h2>{title}</h2><p>{instructions[tool]}</p>
      <fieldset disabled={pending} onChange={()=>{setResult(undefined);setError('');}}>
        {replay?<label>Recording<select value={recording} onChange={e=>setRecording(e.target.value)}>
          <option value="">Record a new crash demo</option>
          {history.map(r=><option key={r.completedAt} value={r.completedAt}>{label(r.scenario)} · {r.zone.slice(-1).toUpperCase()} · {new Date(r.completedAt).toLocaleTimeString()}</option>)}
        </select></label>:<label>Data source<select value={mode} onChange={e=>setMode(e.target.value)}>
          <option value="demo">Isolated data</option><option value="live">Live Mumbai reads</option>
        </select></label>}
        {(trace || (replay && !original)) && <label>Preferred zone<select value={zone} onChange={e=>setZone(e.target.value)}>
          <option value="ap-south-1a">Mumbai A · ap-south-1a</option><option value="ap-south-1b">Mumbai B · ap-south-1b</option></select></label>}
        {!replay && <label className="exp-check"><input type="checkbox" checked={fault} onChange={e=>setFault(e.target.checked)}/>
          {'Inject a timeout on the first route'}</label>}
        <button className="ops-primary" disabled={!connected} onClick={run}><Play size={15}/>{pending?'Running checks…':trace?'Trace request':original?'Replay incident':'Record and replay'}</button>
      </fieldset>
      <p className="exp-note">{replay?'The last ten simulations in this tab are available until sign-out. Replaying leaves the original intact.':
        mode==='live'?'One read-only catalog request with fallback and a separate SQL count. Requires an active lab.':'Real Lambda calls use sample products. No EC2 or database access is needed.'}</p>
    </section>
    <section className="ops-panel exp-output"><h2>{trace?'Request timeline':'Recovery comparison'}</h2>
      {error && <p className="ops-error" role="alert">{error}</p>}
      {result?<PlaybackPanel data={result}/>:<div className="exp-placeholder">
        <div className="exp-flow">{(trace?['Browser','Lambda','Catalog','Count']:['Recording','Rerun','Compare']).map(t=><span key={t}>{t}</span>)}</div>
        <p role="status">{pending?'Collecting evidence. Playback starts when the run finishes.':replay?'Choose a recording or capture a new crash and replay it.':'Trace a request to inspect measured timings.'}</p>
      </div>}
    </section>
  </div>;
}
