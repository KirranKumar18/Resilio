import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Wallet } from 'lucide-react';

type Amounts = { charges: string | null; creditsAndRefunds: string | null; net: string | null };
interface BillingReport {
  status: 'available' | 'no-data' | 'unavailable'; accountId: string; currency: string;
  collectedAt: string | null; stale: boolean; estimated: boolean;
  period: { start: string; endExclusive: string }; nextCheckAt?: string;
  totals: Amounts | null; services: (Amounts & { name: string })[];
  daily: (Amounts & { date: string; reported: boolean; estimated: boolean })[];
  plan?: { type: string; status: string; remainingCredits: { amount: string; currency: string } | null; expiresAt?: string } | null;
  planUnavailable?: boolean; collection?: { status: string };
}
const date = (value: string) => new Date(value.slice(0, 10) + 'T12:00:00Z').toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' });
function money(value: string | null | undefined, currency = 'USD') {
  if (value == null) return 'Unavailable';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'Unavailable';
  return new Intl.NumberFormat('en', { style: 'currency', currency, minimumFractionDigits: 2 }).format(Math.abs(amount) < .005 ? 0 : amount);
}
export function Billing({ endpoint, token }: { endpoint: string; token: string }) {
  const [report, setReport] = useState<BillingReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy(true);
    try {
      const r = await fetch(`${endpoint}/api/billing`, { headers: { authorization: `Bearer ${token}` }, signal: signal || AbortSignal.timeout(20000) });
      const body = await r.json(); if (!r.ok) throw new Error(body.error || 'Billing is unavailable.');
      setReport(body); setError('');
    } catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : 'Could not read billing.'); }
    finally { setBusy(false); }
  }, [endpoint, token]);
  useEffect(() => {
    const abort = new AbortController(); void load(abort.signal);
    const timer = window.setInterval(() => { if (!document.hidden) void load(abort.signal); }, 3600000);
    return () => { abort.abort(); window.clearInterval(timer); };
  }, [load]);
  const usable = report?.status === 'available';
  const stale = report?.stale || !!error;
  const currency = report?.currency || 'USD';
  const services = report?.services.filter(s => all || Number(s.charges) !== 0 || Number(s.creditsAndRefunds) !== 0) || [];
  const peak = Math.max(.01, ...(report?.daily.map(d => Number(d.charges) || 0) || []));
  const floor = Math.min(0, ...(report?.daily.map(d => Number(d.charges) || 0) || []));
  const range = peak - floor;
  const baseline = 140 + floor / range * 115;
  const credit = report?.plan?.remainingCredits;
  return <section className="ops-panel ops-billing" id="billing">
    <div className="ops-panel-title"><div><h2><Wallet size={18} /> AWS billing</h2><p>Whole connected AWS account · all regions · {report ? new Date(report.period.start + 'T12:00:00Z').toLocaleDateString([], { month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'Monthly costs'}</p></div><span className="ops-count">{error ? 'Unavailable' : stale ? 'Older report' : report?.status === 'available' ? 'AWS reported costs' : busy ? 'Loading' : 'Awaiting AWS data'}</span></div>
    <div className="ops-billing-body">
      <div className="ops-billing-toolbar"><p>Costs update daily, not live. AWS data can lag by 24 hours or longer.</p><button disabled={busy} onClick={() => void load()}><RefreshCw size={14} className={busy ? 'ops-spin' : ''} />{busy ? 'Loading…' : 'Refresh billing'}</button></div>
      {error && <p className="ops-error" role="alert">{error} {report && 'Showing the last saved report.'}</p>}
      {stale && report && <p className="ops-billing-warning" role="status">This report is out of date or its latest update failed. It does not confirm your current spending.</p>}
      {report?.status === 'no-data' && <p className="ops-billing-warning">AWS has not returned cost line items yet. Missing data does not mean your resources are free.</p>}
      {report?.status === 'unavailable' && <p className="ops-billing-warning">AWS billing could not be collected. Amounts are unavailable; they have not been replaced with $0.</p>}
      <div className="ops-billing-cards">
        <article><span>Charges before credits</span><strong title={report?.totals?.charges || undefined}>{money(usable ? report?.totals?.charges : null, currency)}</strong><p>Reported charges this month</p></article>
        <article><span>Credits & refunds applied</span><strong title={report?.totals?.creditsAndRefunds || undefined}>{money(usable ? report?.totals?.creditsAndRefunds : null, currency)}</strong><p>Adjustments to this month's charges</p></article>
        <article><span>Net reported cost</span><strong title={report?.totals?.net || undefined}>{money(usable ? report?.totals?.net : null, currency)}</strong><p>{report?.estimated ? 'Estimate; not a final invoice' : 'Not a payment receipt'}</p></article>
        <article><span>Remaining AWS credits</span><strong>{money(credit?.amount, credit?.currency || currency)}</strong><p>{report?.plan?.type === 'FREE' ? 'Free plan' : report?.plan?.type === 'PAID' ? 'Paid plan' : 'Account plan'}{report?.plan?.expiresAt ? ` · plan ends ${new Date(report.plan.expiresAt).toLocaleDateString()}` : ''}</p></article>
      </div>
      <p className="ops-billing-explain">A $0 net cost can mean credits covered your usage. Credits still get used up. The credit balance is reported separately and may update at a different time.</p>
      {report?.planUnavailable && <p className="ops-billing-warning">The latest credit balance could not be retrieved. Any saved balance may be out of date.</p>}
      {usable && report && <>
        <div className="ops-billing-chart"><h3>Daily charges before credits</h3><svg viewBox="0 0 660 175" role="img" aria-label={`Daily AWS charges in ${currency} from ${date(report.period.start)}. Bar titles show each day's amount; missing days are marked unreported.`}>
          {[0, .5, 1].map(f => <g key={f}><line x1="62" x2="648" y1={140 - f * 115} y2={140 - f * 115} stroke="#e2e9ee" /><text x="54" y={144 - f * 115} textAnchor="end" fontSize="10" fill="#728392">{money(String(floor + range * f), currency)}</text></g>)}
          {report.daily.map((day, i) => {
            const width = 580 / Math.max(report.daily.length, 1);
            const value = Number(day.charges) || 0;
            const h = Math.max(1, Math.abs(value) / range * 115);
            return <g key={day.date}><rect x={64 + i * width} y={value >= 0 ? baseline - h : baseline} width={Math.max(1, width - 4)} height={h} rx="2" fill={day.reported ? '#267c86' : '#d5dfe5'}><title>{date(day.date)}: {day.reported ? money(day.charges, currency) : 'Not reported'}</title></rect>{(i === 0 || i === report.daily.length - 1 || i % 5 === 0) && <text x={64 + i * width} y="162" fontSize="10" fill="#728392">{date(day.date)}</text>}</g>;
          })}
        </svg><p>Bars show charges before credits. Grey marks mean AWS has not reported line items for that day.</p></div>
        <div className="ops-billing-service-heading"><h3>Cost by AWS service</h3><button onClick={() => setAll(!all)}>{all ? 'Hide services with zero costs' : 'Show services with zero costs'}</button></div>
        <div className="ops-billing-table"><table><thead><tr><th>Service</th><th>Charges</th><th>Credits / refunds</th><th>Net cost</th></tr></thead><tbody>{services.map(s => <tr key={s.name}><th scope="row">{s.name}</th><td title={s.charges || undefined}>{money(s.charges, currency)}</td><td title={s.creditsAndRefunds || undefined}>{money(s.creditsAndRefunds, currency)}</td><td title={s.net || undefined}>{money(s.net, currency)}</td></tr>)}</tbody></table></div>
      </>}
      <p className="ops-billing-footnote">{report?.collectedAt ? `Report retrieved ${new Date(report.collectedAt).toLocaleString()}. ` : ''}{report?.nextCheckAt ? `Next scheduled check ${new Date(report.nextCheckAt).toLocaleString()}. ` : ''}Amounts are rounded to cents. This covers the account, including resources outside Resilio. Refresh reads the saved report; it does not trigger another paid billing query.</p>
    </div>
  </section>;
}
