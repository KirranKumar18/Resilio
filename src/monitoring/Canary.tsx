import { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ArrowUpRight, Play } from 'lucide-react';
import { App } from '../App';
import { fetchProducts } from '../api';
import { PRODUCTS } from '../data/products';
import { formatPrice } from '../utils/format';
import { rollout, type Design, type Stage } from './rollout';

// A separate document isolates storefront layout from dashboard styles and IDs.
// Only local stylesheets are copied. No external HTML or scripts enter this frame.
function frameSource() {
  const head=document.createElement('head');
  document.querySelectorAll('link[rel="stylesheet"],style').forEach(el=>{
    if (el instanceof HTMLLinkElement && new URL(el.href).origin!==location.origin) return;
    head.append(el.cloneNode(true));
  });
  return '<!doctype html><html lang="en">'+head.outerHTML+'<body style="margin:0;overflow:hidden"></body></html>';
}
function inspect(doc:Document,design:Design,prices:string[]) {
  const shell=doc.querySelector<HTMLElement>('[data-design]');
  if (shell?.dataset.design!==design) return 'Incorrect version';
  const shop=shell.querySelector<HTMLElement>('#top a');
  if (!shop?.getClientRects().length || !shop.offsetWidth || doc.defaultView?.getComputedStyle(shop).visibility==='hidden') return 'Shop button hidden';
  if (!shell.querySelector('header') || !shell.querySelector('h1')?.clientHeight) return 'Header missing';
  const shown=Array.from(shell.querySelectorAll('#catalog article .tabular-nums'),el=>el.textContent).sort();
  if (!prices.length || prices.length!==shown.length || prices.some((p,i)=>p!==shown[i])) return 'Catalog price mismatch';
  if (doc.documentElement.scrollWidth>doc.documentElement.clientWidth+1) return 'Horizontal overflow';
  return '';
}
export function Canary({connected}:{connected:boolean}) {
  const [source]=useState(frameSource);
  const [doc,setDoc]=useState<Document>();
  const [share,setShare]=useState(20);
  const [fault,setFault]=useState(false);
  const [mode,setMode]=useState('demo');
  const [products,setProducts]=useState(PRODUCTS);
  const [view,setView]=useState<{design:Design;visit:number;broken:boolean}>({design:'v2',visit:0,broken:false});
  const [stages,setStages]=useState<Stage[]>([]);
  const [error,setError]=useState('');
  const [status,setStatus]=useState<'idle'|'running'|'aborted'|'rollback'|'promoted'>('idle');
  const current=useRef<AbortController|null>(null);
  const viewport=useRef<HTMLDivElement>(null);
  const [scale,setScale]=useState(.5);
  useEffect(()=>{
    const resize=new ResizeObserver(([entry])=>setScale(entry.contentRect.width/1280));
    resize.observe(viewport.current!);
    return ()=>{resize.disconnect();current.current?.abort();current.current=null;};
  },[]);
  const busy=status==='running';
  const stage=stages[stages.length-1];
  const released=status==='promoted'?'v2':'v1';
  const preview=(design:Design)=>setView({design,visit:0,broken:false});
  function reset() {setStages([]);setError('');setStatus('idle');preview('v2');}
  async function run() {
    if (!doc || busy) return;
    const controller=new AbortController();
    current.current=controller;
    reset();setStatus('running');
    try {
      const items=mode==='demo'?PRODUCTS:await fetchProducts(AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
      controller.signal.throwIfAborted();
      if (!items.length) throw new Error('No products available for comparison.');
      setProducts(items);
      const prices=items.map(p=>formatPrice(p.price)).sort();
      let visit=0;
      const decision=await rollout(share,async design=>{
        controller.signal.throwIfAborted();
        flushSync(()=>setView({design,visit:++visit,broken:fault && design==='v2'}));
        await new Promise(resolve=>window.setTimeout(resolve,250));
        controller.signal.throwIfAborted();
        return inspect(doc,design,prices);
      },(row,first)=>setStages(prev=>[...(first?prev:prev.slice(0,-1)),row]));
      setStatus(decision);
      preview(decision==='promoted'?'v2':'v1');
    } catch(e) {
      if(current.current===controller) {
        setError(controller.signal.aborted?'Run stopped. No version promoted.':e instanceof Error?e.message:'Unable to check the storefront.');
        setStatus('aborted');preview('v1');
      }
    }
  }
  return <div className="exp-grid">
    <section className="ops-panel exp-config">
      <h2>Canary deployments</h2><p>Route test visits between the current storefront and a new design. Each stage checks up to ten browser renders.</p>
      <fieldset disabled={busy} onChange={reset}>
        <label>Data source<select value={mode} onChange={e=>setMode(e.target.value)}>
          <option value="demo">Isolated data</option><option value="live">Live Mumbai reads</option>
        </select></label>
        <label>Initial v2 traffic · {share}%<input type="range" min="10" max="50" step="10" value={share} onChange={e=>setShare(Number(e.target.value))}/></label>
        <label className="exp-check"><input type="checkbox" checked={fault} onChange={e=>setFault(e.target.checked)}/>Hide the v2 Shop button to test rollback</label>
        <button className="ops-primary" disabled={!connected || !doc} onClick={run}><Play size={15}/>Run canary</button>
      </fieldset>
      {busy && <button className="exp-stop" onClick={()=>current.current?.abort()}>Stop test</button>}
      <p className="exp-note">{mode==='live'?'One live catalog read supplies both designs.':'Both designs use the same sample catalog.'} Each visit checks the header, Shop button, prices and page width. Only lab visits switch versions.</p>
    </section>
    <section className="ops-panel exp-output">
      <div className="exp-actions"><strong>{busy?'Test visit '+view.visit+' · ':''}{view.design==='v2'?'V2 · New design':'V1 · Current design'}</strong>
        {(['v1','v2'] as const).map(d=><button key={d} aria-pressed={view.design===d} disabled={busy} onClick={()=>preview(d)}>Preview {d}</button>)}</div>
      <div className="canary-frame" ref={viewport}>
        <iframe srcDoc={source} title="Storefront render test" tabIndex={-1} style={{transform:'scale('+scale+')'}}
          onLoad={e=>setDoc(e.currentTarget.contentDocument ?? undefined)}/>
        {doc && createPortal(<>{view.broken && <style>{'#top a{display:none!important}'}</style>}
          <App key={view.visit} design={view.design} preview={products}/></>,doc.body)}
      </div>
      <a className="canary-open" href={'/?design='+view.design} target="_blank" rel="noreferrer">Open {view.design} storefront <ArrowUpRight size={14}/></a>
      {error && <p className="ops-error" role="alert">{error}</p>}
      <div className="exp-split"><div style={{width:100-(stage?.percent??share)+'%'}}/><div style={{width:(stage?.percent??share)+'%'}}/></div>
      <div className="exp-legend"><span>V1 target · {100-(stage?.percent??share)}%</span><span>V2 target · {stage?.percent??share}%</span></div>
      <div className="exp-log">{stages.map((s,i)=><div key={i}><strong>{s.percent?'Stage '+(i+1)+' · '+s.percent+'% v2':'Rollback check'}</strong>
        <small>{s.stable} v1 · {s.candidate} v2</small><p className={s.errors?'failed':'passed'}>{s.reason || (s.stable+s.candidate)+' passed'}</p></div>)}</div>
      <div aria-live="polite">{status!=='idle' && !busy && <div className={'exp-verdict '+(status==='aborted'?'failed':'passed')}>
        {status==='promoted'?'Candidate promoted in lab':status==='rollback'?'Rollback verified':'Deployment unverified'}</div>}</div>
      {status!=='idle' && !busy && status!=='aborted' && <a className="canary-open" target="_blank" rel="noreferrer" href={'/?design='+released}>Visit selected storefront · {released}<ArrowUpRight size={14}/></a>}
    </section>
  </div>;
}
