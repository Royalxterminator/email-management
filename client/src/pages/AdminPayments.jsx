import { useState } from 'react';
import { AlertTriangle, Check, RotateCcw, X } from 'lucide-react';
import api, { errMsg, fdate, fdt, inr } from '../api';
import { useApp } from '../context';
import { Badge, Empty, ErrorBox, Modal, Pager, Spinner, useFetch } from '../components/ui';

const STATUSES = ['', 'SUBMITTED', 'VERIFIED', 'REJECTED'];

export default function AdminPayments() {
  const { toast } = useApp();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('SUBMITTED');
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState(null); // { type, payment }
  const [reason, setReason] = useState('');
  const [fixDates, setFixDates] = useState(false);
  const [corrFrom, setCorrFrom] = useState('');
  const [corrTo, setCorrTo] = useState('');
  const [busy, setBusy] = useState(false);
  const { data, loading, error, reload } = useFetch('/payments', { page, status: status || undefined, q: q || undefined });

  const openVerify = (p) => {
    const w = p.dateWarning;
    const s = p.sets?.[0];
    setFixDates(false);
    if (w) {
      const fd = w.expectedStartDate;
      const d = new Date(`${fd}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + (s?.billingDays || 30));
      setCorrFrom(fd);
      setCorrTo(d.toISOString().slice(0, 10));
    } else {
      setCorrFrom('');
      setCorrTo('');
    }
    setConfirm({ type: 'verify', payment: p });
  };

  const act = async () => {
    setBusy(true);
    try {
      const { payment, type } = { payment: confirm.payment, type: confirm.type };
      const body = type === 'reject'
        ? { reason }
        : (type === 'verify' && fixDates && corrFrom && corrTo ? { fromDate: corrFrom, toDate: corrTo } : undefined);
      await api.post(`/payments/${payment.id}/${type}`, body);
      toast(
        type === 'verify' ? `${payment.paymentCode} verified`
          : type === 'unverify' ? `${payment.paymentCode} reverted to pending`
          : `${payment.paymentCode} rejected`,
      );
      setConfirm(null); setReason(''); setFixDates(false); reload();
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <h1 className="text-lg font-semibold sm:text-xl">Payments</h1>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input className="input sm:!w-48" placeholder="Search code / txn / buyer" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <select className="input sm:!w-40" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            {STATUSES.map((s) => <option key={s} value={s}>{s || 'All statuses'}</option>)}
          </select>
        </div>
      </div>
      <div className="card overflow-hidden">
        {loading ? <Spinner /> : error ? <div className="p-4"><ErrorBox message={error} onRetry={reload} /></div> : data.items.length === 0 ? <Empty title="No payments in this view" hint="Submitted payments from buyers appear here for verification." /> : (
          <>
            {/* Mobile cards */}
            <div className="divide-y divide-slate-100 md:hidden dark:divide-slate-800">
              {data.items.map((p) => (
                <div key={p.id} className="space-y-2 p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-sm text-slate-800 dark:text-slate-100">{p.buyer.name}</span>
                      <span className="ml-1.5 font-mono text-slate-500">({p.buyer.buyerCode})</span>
                    </div>
                    <Badge value={p.status} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-slate-500">{p.paymentCode} · {p.sets.map((s) => s.inventoryCode).join(', ')}</span>
                    <span className="text-sm font-bold text-slate-800 dark:text-slate-100">{inr(p.amount)}</span>
                  </div>
                  {p.dateWarning && (
                    <div className="flex items-center gap-1.5 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Date diff: {p.dateWarning.diffDays > 0 ? `+${p.dateWarning.diffDays}` : p.dateWarning.diffDays}d (expected {fdate(p.dateWarning.expectedStartDate)})
                    </div>
                  )}
                  {p.rejectReason && <div className="text-slate-500">{p.rejectReason}</div>}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] text-slate-400">{fdt(p.createdAt)}</span>
                    <div className="flex gap-1.5">
                      {p.status === 'SUBMITTED' && (
                        <>
                          <button className="btn-primary !px-2.5 !py-1 text-xs" onClick={() => openVerify(p)}><Check className="h-3.5 w-3.5" />Verify</button>
                          <button className="btn-ghost !px-2.5 !py-1 text-xs" onClick={() => setConfirm({ type: 'reject', payment: p })}><X className="h-3.5 w-3.5" />Reject</button>
                        </>
                      )}
                      {p.status === 'VERIFIED' && (
                        <button className="btn-ghost !px-2.5 !py-1 text-xs text-amber-600 dark:text-amber-400" onClick={() => setConfirm({ type: 'unverify', payment: p })}>
                          <RotateCcw className="h-3.5 w-3.5" />Revert
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full">
                <thead><tr className="border-b border-slate-200 dark:border-slate-800"><th className="th">Payment</th><th className="th">Buyer</th><th className="th">Sets</th><th className="th">Amount</th><th className="th">Txn ref</th><th className="th">Status</th><th className="th">Submitted</th><th className="th" /></tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.items.map((p) => (
                    <tr key={p.id}>
                      <td className="td whitespace-nowrap font-mono">{p.paymentCode}</td>
                      <td className="td whitespace-nowrap">{p.buyer.buyerCode}<div className="text-xs text-slate-500">{p.buyer.name}</div></td>
                      <td className="td text-xs">{p.sets.map((s) => s.inventoryCode).join(', ')}</td>
                      <td className="td whitespace-nowrap font-medium">{inr(p.amount)}</td>
                      <td className="td">{p.method} · {p.txnRef}</td>
                      <td className="td">
                        <Badge value={p.status} />
                        {p.dateWarning && (
                          <div className="mt-1 flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            Date diff: {p.dateWarning.diffDays > 0 ? `+${p.dateWarning.diffDays}` : p.dateWarning.diffDays}d
                          </div>
                        )}
                        {p.rejectReason && <div className="text-xs text-slate-500">{p.rejectReason}</div>}
                      </td>
                      <td className="td whitespace-nowrap text-xs">{fdt(p.createdAt)}</td>
                      <td className="td whitespace-nowrap">
                        {p.status === 'SUBMITTED' && (
                          <div className="flex gap-1.5">
                            <button className="btn-primary !px-2.5 !py-1" onClick={() => openVerify(p)}><Check className="h-3.5 w-3.5" />Verify</button>
                            <button className="btn-ghost !px-2.5 !py-1" onClick={() => setConfirm({ type: 'reject', payment: p })}><X className="h-3.5 w-3.5" />Reject</button>
                          </div>
                        )}
                        {p.status === 'VERIFIED' && (
                          <button className="btn-ghost !px-2.5 !py-1 text-xs text-amber-600 dark:text-amber-400" onClick={() => setConfirm({ type: 'unverify', payment: p })}>
                            <RotateCcw className="h-3.5 w-3.5" />Revert to pending
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      {confirm && (
        <Modal
          title={confirm.type === 'verify' ? 'Verify payment' : confirm.type === 'unverify' ? 'Revert to pending' : 'Reject payment'}
          onClose={() => setConfirm(null)}
        >
          <p className="mb-3 text-sm">
            {confirm.type === 'verify'
              ? <>Confirm that you have received <b>{inr(confirm.payment.amount)}</b> from {confirm.payment.buyer.buyerCode} for {confirm.payment.sets.length} set(s) ({fdate(confirm.payment.paymentDate)}).</>
              : confirm.type === 'unverify'
                ? <>Change <b>{confirm.payment.paymentCode}</b> ({inr(confirm.payment.amount)}) back to <b>Pending verification</b>? This undoes the renewal advance for {confirm.payment.sets.length} set(s).</>
                : <>Reject {confirm.payment.paymentCode}? The sets will return to pending.</>}
          </p>
          {confirm.type === 'verify' && confirm.payment.dateWarning && (
            <div className="mb-3 space-y-2.5 rounded-lg border border-rose-400 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/50 dark:bg-rose-950/50 dark:text-rose-200">
              <div className="flex items-start gap-2 font-semibold">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                <div>
                  Buyer changed start date by <b>{confirm.payment.dateWarning.diffDays > 0 ? `+${confirm.payment.dateWarning.diffDays}` : confirm.payment.dateWarning.diffDays} day(s)</b>!
                  <div className="mt-0.5 font-normal">
                    Expected: <b>{fdate(confirm.payment.dateWarning.expectedStartDate)}</b> · Buyer chose: <b>{fdate(confirm.payment.dateWarning.chosenStartDate)}</b>
                  </div>
                </div>
              </div>
              <label className="flex items-center gap-2 font-medium">
                <input type="checkbox" checked={fixDates} onChange={(e) => setFixDates(e.target.checked)} />
                Correct From / To dates before verifying
              </label>
              {fixDates && (
                <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                  <div>
                    <label className="label">Corrected From date</label>
                    <input className="input !py-1 text-xs" type="date" value={corrFrom} onChange={(e) => setCorrFrom(e.target.value)} />
                  </div>
                  <div>
                    <label className="label">Corrected To date</label>
                    <input className="input !py-1 text-xs" type="date" min={corrFrom} value={corrTo} onChange={(e) => setCorrTo(e.target.value)} />
                  </div>
                </div>
              )}
            </div>
          )}
          {confirm.type === 'reject' && <textarea className="input mb-3" rows={2} placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />}
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setConfirm(null)}>Cancel</button>
            <button
              className={confirm.type === 'verify' ? 'btn-primary' : 'btn-danger'}
              disabled={busy || (confirm.type === 'reject' && reason.trim().length < 3)}
              onClick={act}
            >
              {busy ? 'Working…' : confirm.type === 'verify' ? 'Verify payment' : confirm.type === 'unverify' ? 'Revert to pending' : 'Reject payment'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
