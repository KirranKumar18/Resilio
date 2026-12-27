import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, Search } from 'lucide-react';
import './cloudtrail.css';

type Service = 'ec2'|'rds'|'lambda';
interface Entry {id:string; time:string; action:string; service:Service; actor:string; targets:string[]; failed:boolean}
interface History {events:Entry[]; partial:boolean; checkedAt:string; start:string; end:string}
const services = {ec2:'EC2',rds:'RDS',lambda:'Lambda'};
const consoleUrl='https://ap-south-1.console.aws.amazon.com/cloudtrail/home?region=ap-south-1#/events';
const date=(v:string)=>new Date(v).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const dayAt=(n:number)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata'}).format(Date.now()-n*86400000);
const titles:Record<string,string> = {
  StartInstances:'Start servers',StopInstances:'Stop servers',RebootInstances:'Reboot servers',
  StartDBInstance:'Start database',StopDBInstance:'Stop database',RebootDBInstance:'Reboot database',
  DeleteDBInstance:'Delete database',RestoreDBInstanceToPointInTime:'Point-in-time restore',
  UpdateFunctionCode:'Deploy code',UpdateFunctionConfiguration:'Change configuration',
};
export function CloudTrail({endpoint,token}:{endpoint:string;token:string}) {
  const [day,setDay]=useState('');
  const [refresh,reload]=useState(0);
  const [data,setData]=useState<History>();
  const [error,setError]=useState('');
  const [service,setService]=useState('');
  const [query,setQuery]=useState('');
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    setData(undefined);setError('');
    async function load() {
      try {
        const response=await fetch(endpoint+'/api/cloudtrail'+(day?'?day='+encodeURIComponent(day):''),{
          headers:{authorization:'Bearer '+token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(24000)])});
        const body=await response.json();
        if(!response.ok || !Array.isArray(body.events)) throw new Error(body.error || 'Could not read CloudTrail.');
        if(!controller.signal.aborted) setData(body);
      } catch(err) {
        if(!controller.signal.aborted) setError(err instanceof Error?err.message:'CloudTrail is unavailable.');
      }
    }
    void load();
    return ()=>controller.abort();
  },[endpoint,token,day,refresh]);
  const entries=data?.events.filter(e=>(!failed||e.failed)&&(!service||service===e.service)&&
    [e.action,e.actor,e.id,...e.targets].join(' ').toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const busy=!data&&!error;
  return <main className="ops-main audit">
    <div className="ops-page-heading"><div><h1>CloudTrail</h1><p>Management actions on Resilio resources in Mumbai · Times in IST</p></div>
      <div className="ops-controls"><a href={consoleUrl} target="_blank" rel="noreferrer">AWS console <ExternalLink size={13}/></a>
        <button disabled={busy} onClick={()=>reload(v=>v+1)}><RefreshCw size={15} className={busy?'ops-spin':''}/>Refresh</button></div></div>
    <section className="ops-panel">
      <div className="audit-head"><div><h2>Event history</h2>
        <p>{data?date(data.start)+' to '+date(data.end):'Choose an IST date or view the last 24 hours.'}</p></div>
        <button aria-pressed={!day} onClick={()=>setDay('')}>Last 24 hours</button>
        <input aria-label="Event date in India" type="date" min={dayAt(89)} max={dayAt(0)} value={day} onChange={e=>setDay(e.target.value)}/></div>
      <div className="audit-filter">
        <label><Search size={15}/><input type="search" aria-label="Search activity" placeholder="Action, actor, resource or event ID" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <select aria-label="Service" value={service} onChange={e=>setService(e.target.value)}>
          <option value="">All services</option>{Object.entries(services).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select>
        <label><input type="checkbox" checked={failed} onChange={e=>setFailed(e.target.checked)}/>Errors only</label>
      </div>
      {error && <p className="ops-error" role="alert">{error}</p>}
      {busy && <p className="ops-empty" role="status">Reading Mumbai event history…</p>}
      {data && <>
        <div className="audit-count" role="status">{entries.length} of {data.events.length} Resilio events · {data.events.filter(e=>e.failed).length} API errors · Checked {date(data.checkedAt)}</div>
        {data.partial && <p className="ops-error">Partial results. The scan reached its limit or skipped an unreadable event. Check AWS for the full history.</p>}
        {!entries.length && <p className="ops-empty">No matching events in the loaded history.</p>}
        {entries.map(e=><details key={e.id}>
          <summary><time>{date(e.time)}</time><strong>{titles[e.action.replace(/\d{8}(v\d+)?$/,'')] || e.action}<small>{services[e.service]} · {e.targets.join(', ')}</small></strong>
            <span>{e.actor}</span><b className={e.failed?'failed':''}>{e.failed?'API error':'Accepted'}</b></summary>
          <div className="audit-detail"><span>API action <code>{e.action}</code></span><span>Event ID <code>{e.id}</code></span></div>
        </details>)}
      </>}
    </section>
    <p className="audit-note">Covers the two app servers, primary database, recovery copy and three lab functions. Accepted means AWS recorded no API error. Check service health to confirm completion. CloudTrail can lag, and results are cached for one minute. Use the event ID in AWS for full identity details.</p>
  </main>;
}
