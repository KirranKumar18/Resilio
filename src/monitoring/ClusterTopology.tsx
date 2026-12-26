import type { MonitorData } from './types';

type Cluster = NonNullable<MonitorData['cluster']>;

export function ClusterTopology({ cluster }: { cluster: Cluster }) {
  const nodes = cluster.nodes || [];
  const pods = cluster.pods || [];
  const outdated = cluster.stale || cluster.unavailable || !cluster.observedAt || Date.now() - Date.parse(cluster.observedAt) > 180000;
  const websites = pods.filter(p => p.component === 'api' && p.phase === 'Running' && p.ready && nodes.some(n => n.name === p.node && n.ready));
  const hosts = new Set(websites.map(p => p.node));
  const controls = nodes.filter(n => n.role === 'control plane');
  const workers = nodes.filter(n => n.role !== 'control plane');
  const width = Math.max(720, Math.max(controls.length, workers.length) * 290);
  const position = (i: number, total: number) => width * (i + .5) / Math.max(total, 1);
  const height = 450 + Math.max(0, ...workers.map(n => pods.filter(p => p.node === n.name && ['api', 'database'].includes(p.component) && p.phase !== 'Terminating').length - 2)) * 26;
  const drawNode = (node: typeof nodes[number], x: number, y: number) => {
    const workloads = pods.filter(p => p.node === node.name && ['api', 'database'].includes(p.component) && p.phase !== 'Terminating');
    const unhealthyApp = workloads.some(p => !p.ready);
    const state = outdated ? 'Last reported' : !node.ready ? 'Not ready' : node.pressures.length ? 'Under pressure' : unhealthyApp ? 'App needs attention' : 'Healthy';
    const color = outdated || !node.ready || node.pressures.length || unhealthyApp ? '#a86417' : '#16836a';
    const boxHeight = 95 + Math.max(1, workloads.length) * 26;
    return <g key={node.name} transform={`translate(${x - 130} ${y})`}>
      <rect width="260" height={boxHeight} rx="9" fill="white" stroke={color} strokeWidth="1.5" />
      <circle cx="20" cy="24" r="4" fill={color} /><text x="32" y="28" fill={color} fontSize="12" fontWeight="600">{state}</text>
      <text x="16" y="53" fontSize="14" fontWeight="600" fill="#182c3d">{node.name}</text>
      <text x="16" y="74" fontSize="11" fill="#728392">{node.role === 'control plane' ? 'Coordinates the cluster' : 'Runs website and database copies'}</text>
      {workloads.length ? workloads.map((p, i) => <g key={p.name} transform={`translate(16 ${90 + i * 26})`}>
        <rect width="228" height="21" rx="4" fill="#f3f6f8" /><text x="8" y="14" fontSize="10" fill="#36566a">{p.component === 'api' ? 'Website copy' : 'PostgreSQL'} · {outdated ? 'Last reported' : p.ready && node.ready ? 'Ready' : 'Not ready'}</text><title>{p.name}</title>
      </g>) : <text x="16" y="105" fontSize="10" fill="#728392">No website copies on this node</text>}
    </g>;
  };
  return <div className="ops-topology">
    <div className="ops-topology-summary" aria-live="polite"><strong>{outdated ? 'Last reported: ' : ''}{websites.length} website {websites.length === 1 ? 'copy' : 'copies'} across {hosts.size} {hosts.size === 1 ? 'node' : 'nodes'}</strong><span>{nodes.length} cluster nodes in total{outdated ? ' · Current health unconfirmed' : ` · ${nodes.filter(n => n.ready).length} ready`}</span></div>
    <p className="ops-topology-scope">These Kubernetes nodes run inside Docker on your laptop. The AWS server graph above shows the separate cloud deployment.</p>
    {!!nodes.length && <div className="ops-topology-scroll"><svg viewBox={`0 0 ${width} ${height}`} style={{ minWidth: width }} role="img" aria-label={`Local deployment graph: ${nodes.length} nodes, ${websites.length} ready website copies on ${hosts.size} nodes${outdated ? ', report out of date' : ''}`}>
      <title>Local Kubernetes node and website placement</title>
      <desc>Lines show cluster coordination. Each node lists its website and database copies. All nodes share one laptop.</desc>
      {controls.map((c, i) => workers.map((w, j) => <path key={`${c.name}-${w.name}`} d={`M ${position(i, controls.length)} 160 V 200 H ${position(j, workers.length)} V 245`} stroke="#bcced6" strokeWidth="2" fill="none" />))}
      <text x={width / 2} y="225" textAnchor="middle" fontSize="11" fill="#728392">Worker nodes</text>
      {controls.map((n, i) => drawNode(n, position(i, controls.length), 35))}
      {workers.map((n, i) => drawNode(n, position(i, workers.length), 245))}
    </svg></div>}
    <p className="ops-topology-key">Green: healthy · Amber: needs attention or report out of date. PostgreSQL has one copy.</p>
  </div>;
}
