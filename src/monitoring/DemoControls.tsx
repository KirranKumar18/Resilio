import { useState } from 'react';
import type { MonitorData } from './types';

export function DemoControls({ data, token, refresh }: { data: MonitorData; token: string; refresh: () => Promise<void> }) {
  const [node, setNode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const workers = data.cluster?.nodes?.filter(n => n.role === 'worker' && n.ready) || [];
  const target = node || workers[0]?.name || '';
  async function run(mode: string) {
    setBusy(true); setMessage('');
    try {
      const r = await fetch('/api/demo', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ mode, node: target }), signal: AbortSignal.timeout(15000) });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || 'Could not start the demo.');
      setMessage(mode === 'reset' ? 'Recovery requested. Health checks will confirm recovery shortly.' : 'Demo started. Watch the health indicators, node map and alerts below.');
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not reach the demo controls.'); }
    finally { setBusy(false); }
  }
  return <section className="ops-panel ops-demo" id="demo"><div className="ops-panel-title"><div><h2>Health detection demo</h2><p>Controlled faults in the local Kubernetes website</p></div><span className="ops-count">Local demo only</span></div>
    {!data.demo?.enabled ? <div className="ops-demo-body"><p>Start demos on the laptop running Docker. AWS controls are disabled.</p><a href="http://localhost:3003/monitor#demo" target="_blank" rel="noreferrer">Open local demo dashboard</a><p>Use the local password in .secrets/dashboard.</p></div> : <div className="ops-demo-body">
      <p>Each fault lasts two minutes. Monitoring and Restore now remain available.</p>
      <div className="ops-demo-actions"><button disabled={busy || !!data.demo.active} onClick={() => void run('error')}>Cause website API errors</button><button disabled={busy || !!data.demo.active} onClick={() => void run('slow')}>Slow website by 8 seconds</button></div>
      <div className="ops-demo-actions"><label>Worker node <select value={target} onChange={e => setNode(e.target.value)} disabled={busy || !!data.demo.active}>{workers.map(n => <option key={n.name}>{n.name}</option>)}</select></label><button disabled={busy || !!data.demo.active || !target} onClick={() => void run('node')}>Hang website copy on this node</button></div>
      <p>The node keeps running. Its website copy fails readiness checks, so traffic moves to the other ready copy. Detection and recovery can take about 15 seconds.</p>
      <div className="ops-demo-active" role="status"><strong>{data.demo.active ? `Active: ${data.demo.active.mode}${data.demo.active.node ? ` on ${data.demo.active.node}` : ''}` : 'No active demo fault'}</strong>{data.demo.active && <span>Recovers at {new Date(data.demo.active.expiresAt).toLocaleTimeString()}</span>}<button disabled={busy} onClick={() => void run('reset')}>Restore now</button></div>
      {message && <p role="status">{message}</p>}<a href="/api/products" target="_blank" rel="noreferrer">Open product API to see the effect</a> <a href="/" target="_blank" rel="noreferrer">Open storefront (refresh during demo)</a>
    </div>}
  </section>;
}
