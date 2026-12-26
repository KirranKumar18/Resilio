import { useCallback, useEffect, useState } from 'react';
import { Database, RefreshCw, ShieldCheck, TimerReset } from 'lucide-react';

interface RecoveryJob {
  id: string; kind: 'pitr' | 'failover'; phase: string; startedAt: number; finishedAt?: number;
  restoreAt?: number; originalZone?: string; recoveredZone?: string; restoreStatus?: string;
  markerRemoved?: boolean; recoveredMarker?: boolean; cleanupComplete?: boolean; recoverySeconds?: number; error?: string;
  checkoutRequested?: boolean; checkoutAccessPending?: boolean; checkoutVerified?: boolean; checkoutOrderId?: string;
}
interface RecoveryStatus {
  session: string;
  database: { id: string; status: string; primaryZone?: string; standbyZone?: string; multiAz: boolean; managedCredentials?: boolean; backupDays: number; latestRestoreAt?: number } | null;
  job: RecoveryJob | null;
}
const phases: Record<string, string> = {
  preparing: 'Preparing recovery test', 'waiting-backup': 'Waiting for backup to reach the test point',
  restoring: 'Restoring to the selected time', verifying: 'Checking the recovered marker', cleanup: 'Removing temporary recovery database',
  checkout: 'Testing checkout on the recovered database',
  'failing-over': 'Waiting for standby promotion', complete: 'Recovery verified', failed: 'Recovery test did not complete',
};
const date = (seconds?: number) => seconds ? new Date(seconds * 1000).toLocaleString() : '—';

export function DatabaseRecovery({ endpoint, token }: { endpoint: string; token: string }) {
  const [data, setData] = useState<RecoveryStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`${endpoint}/api/database-recovery`, { headers: { authorization: `Bearer ${token}` }, signal: signal || AbortSignal.timeout(25000) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Database recovery is unavailable.');
      setData(body); setError('');
    } catch (err) { if (!signal?.aborted) setError(err instanceof Error ? err.message : 'Could not read database recovery.'); }
  }, [endpoint, token]);
  useEffect(() => {
    const controller = new AbortController(); void load(controller.signal);
    const timer = window.setInterval(() => { if (!document.hidden) void load(controller.signal); }, 10000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [load]);
  async function start(action: 'db-failover' | 'db-pitr' | 'db-checkout') {
    setBusy(true); setError('');
    try {
      const response = await fetch(`${endpoint}/api/database-recovery`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ action }), signal: AbortSignal.timeout(25000) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Recovery test could not start.');
      setData(body);
    } catch (err) { setError(err instanceof Error ? err.message : 'Recovery test could not start.'); }
    finally { setBusy(false); }
  }
  const db = data?.database;
  const job = data?.job;
  const running = !!job && !['complete', 'failed'].includes(job.phase);
  const available = data?.session === 'running' && db?.status === 'available';
  return <main className="ops-main ops-recovery" id="database-recovery">
    <div className="ops-page-heading"><div><h1>Database recovery</h1><p>Test database availability and recovery from accidental data loss.</p></div><div className="ops-controls"><button onClick={() => void load()} disabled={busy}><RefreshCw size={15} />Refresh</button></div></div>
    {error && <p className="ops-error ops-notice" role="alert">{error}</p>}
    <section className="ops-panel ops-recovery-summary"><div className="ops-recovery-title"><Database size={24} /><div><h2>{db?.id || 'PostgreSQL'}</h2><p>Private Amazon RDS · Mumbai, India</p></div><span className={`ops-pill ${db?.status === 'available' ? 'healthy' : 'unknown'}`}>{db?.status || 'Connecting'}</span></div>
      <div className="ops-recovery-facts"><div><span>Primary zone</span><strong>{db?.primaryZone || '—'}</strong></div><div><span>Standby zone</span><strong>{db?.standbyZone || '—'}</strong></div><div><span>Backup retention</span><strong>{db ? `${db.backupDays} day${db.backupDays === 1 ? '' : 's'}` : '—'}</strong></div><div><span>Latest restorable point</span><strong>{date(db?.latestRestoreAt)}</strong></div></div>
    </section>
    <div className="ops-recovery-grid">
      <article className="ops-panel ops-recovery-card"><div className="ops-recovery-title"><ShieldCheck size={25} /><div><h2>Availability Zone failover</h2><p>Database infrastructure failure</p></div><span className={`ops-pill ${db?.multiAz ? 'healthy' : 'unknown'}`}>{db?.multiAz ? 'Multi-AZ enabled' : 'Single-AZ'}</span></div>
        <p>RDS promotes its standby in a separate Mumbai zone when the primary becomes unavailable.</p><div className="ops-recovery-diagram"><div><Database size={20} />Primary<br /><strong>{db?.primaryZone || '—'}</strong></div><span>→</span><div><Database size={20} />Standby<br /><strong>{db?.standbyZone || 'Not provisioned'}</strong></div></div>
        {!db?.multiAz && <p className="ops-recovery-note">Native Multi-AZ requires a supported AWS account plan and standby deployment.</p>}
        {db?.managedCredentials && <p className="ops-recovery-note">A separate read replica is blocked while RDS manages the source master credentials in Secrets Manager.</p>}
        <button className="ops-recovery-action" disabled={busy || running || !available || !db?.multiAz} onClick={() => void start('db-failover')}>Simulate database failover</button>
      </article>
      <article className="ops-panel ops-recovery-card"><div className="ops-recovery-title"><TimerReset size={25} /><div><h2>Point-in-time recovery</h2><p>Accidental data loss or corruption</p></div><span className={`ops-pill ${db?.backupDays ? 'healthy' : 'unknown'}`}>{db?.backupDays ? 'Backups enabled' : 'Unavailable'}</span></div>
        <p>Save a synthetic marker, wait for its backup, delete the marker, and restore an isolated database to the moment before deletion.</p><div className="ops-recovery-diagram"><div><Database size={20} />Live database<br /><strong>Test marker</strong></div><span>→</span><div><Database size={20} />Recovery copy<br /><strong>Earlier point</strong></div></div>
        <p className="ops-recovery-note">The test copy uses a separate Mumbai zone and is automatically removed after verification. Customer data stays in the original database.</p>
        <button className="ops-recovery-action" disabled={busy || running || !available || !db?.backupDays} onClick={() => void start('db-pitr')}>Simulate data loss and restore</button>
        <p>Run an isolated checkout using the restored database. The drill verifies that a retry returns the same order and that the test order is absent from the primary database.</p>
        <button className="ops-recovery-action" disabled={busy || running || !available || !db?.backupDays} onClick={() => void start('db-checkout')}>Restore and test checkout</button>
      </article>
    </div>
    {!available && <p className="ops-recovery-note">A running lab session and an available database are required. <a href="/monitor#cloud-nodes">Go to server controls</a>.</p>}
    <section className="ops-panel ops-recovery-history"><div className="ops-recovery-title"><div><h2>Latest recovery exercise</h2><p>Status refreshes every ten seconds. AWS performs each recovery step independently of this page.</p></div>{job && <span className={`ops-pill ${job.phase === 'complete' ? 'healthy' : 'unknown'}`}>{running ? 'In progress' : job.phase}</span>}</div>
      {!job ? <p className="ops-recovery-note">Run a recovery exercise to see its progress and verification results.</p> : <><h3>{phases[job.phase] || job.phase}</h3><div className="ops-recovery-facts"><div><span>Started</span><strong>{date(job.startedAt)}</strong></div><div><span>{job.kind === 'pitr' ? 'Restore time' : 'Original zone'}</span><strong>{job.kind === 'pitr' ? date(job.restoreAt) : job.originalZone || '—'}</strong></div><div><span>Recovery duration</span><strong>{job.recoverySeconds != null ? `${job.recoverySeconds} s` : '—'}</strong></div><div><span>Recovered zone</span><strong>{job.recoveredZone || '—'}</strong></div></div>
      {job.kind === 'pitr' && <div className="ops-recovery-checks"><span>Test marker deleted <b>{job.markerRemoved ? 'Verified' : 'Pending'}</b></span><span>Marker recovered <b>{job.recoveredMarker === true ? 'Verified' : job.recoveredMarker === false ? 'Failed' : 'Pending'}</b></span><span>Test database <b>{job.cleanupComplete ? 'Removed' : job.restoreStatus || 'Pending'}</b></span></div>}
      {job.checkoutRequested && <div className="ops-recovery-checks"><span>Checkout on restore <b>{job.checkoutVerified ? 'Verified' : job.checkoutVerified === false ? 'Failed' : job.phase === 'checkout' && job.checkoutAccessPending ? 'Waiting for temporary database access' : job.phase === 'failed' ? 'Incomplete' : 'Pending'}</b></span>{job.checkoutOrderId && <span>Test order <b>{job.checkoutOrderId}</b></span>}</div>}
      {job.error && <p className="ops-error" role="alert">{job.error}</p>}</>}
    </section>
  </main>;
}
