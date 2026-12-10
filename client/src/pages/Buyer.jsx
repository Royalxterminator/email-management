import { useMemo, useRef, useState } from 'react';
import api, { errMsg, fdate, fdt, inr, uuid } from '../api';
import { useApp } from '../context';
import { Badge, Empty, ErrorBox, Modal, Pager, Spinner, Stat, useFetch } from '../components/ui';

export function BuyerOverview() {
  const { user } = useApp();
  const { data: d, loading, error, reload } = useFetch('/me/overview');
  if (loading) return <Spinner />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  return (
    <div className="space-y-6">
      <div><h1 className="text-xl font-semibold">Welcome, {user.name}</h1><p className="text-sm text-slate-500">Buyer ID {user.buyerCode}</p></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Active sets" value={d.activeSets} />
        <Stat label="Total paid" value={inr(d.totalPaid)} accent="text-emerald-500" />
        <Stat label="Awaiting verification" value={inr(d.awaitingVerification)} accent="text-amber-500" />
        <Stat label="Pending amount" value={inr(d.pendingAmount)} />
        <Stat label="Overdue amount" value={inr(d.overdueAmount)} accent="text-rose-500" />
        <Stat label="Next renewal" value={fdate(d.nextRenewalDate)} />
      </div>
    </div>
  );
}

export function BuyerSets() {
  const { toast } = useApp();
  const { data, loading, error, reload } = useFetch('/me/sets');
  const [sel, setSel] = useState(new Set());
  const [pay, setPay] = useState(false);
  const [cred, setCred] = useState(null);

  const items = data?.items ?? [];
  const eligible = items.filter((s) => s.payable);
  const total = useMemo(() => items.filter((s) => sel.has(s.assignmentId)).reduce((t, s) => t + Math.round(Number(s.price) * 100), 0) / 100, [sel, items]);
  const toggle = (id) => setSel((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  if (loading) return <Spinner />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">My sets</h1>
        <div className="flex items-center gap-3">
          <button className="btn-ghost" disabled={!eligible.length} onClick={() => setSel(new Set(eligible.map((s) => s.assignmentId)))}>Select all eligible</button>
          <span className="text-sm">Selected: <b>{inr(total)}</b></span>
          <button className="btn-primary" disabled={!sel.size} onClick={() => setPay(true)}>Mark as paid…</button>
        </div>
      </div>
      <div className="card overflow-x-auto">
        {items.length === 0 ? <Empty title="No sets assigned yet" hint="Your admin will assign sets to you." /> : (
          <table className="w-full">
            <thead><tr className="border-b border-slate-200 dark:border-slate-800"><th className="th" /><th className="th">Set</th><th className="th">Service</th><th className="th">Amount</th><th className="th">Renewal</th><th className="th">Status</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {items.map((s) => (
                <tr key={s.assignmentId}>
                  <td className="td"><input type="checkbox" disabled={!s.payable} checked={sel.has(s.assignmentId)} onChange={() => toggle(s.assignmentId)} /></td>
                  <td className="td font-mono">{s.inventoryCode}</td><td className="td">{s.service}</td><td className="td">{inr(s.price)}</td>
                  <td className="td">{fdate(s.renewalDate)}</td>
                  <td className="td"><Badge value={s.status} />{s.locked && <div className="text-xs text-slate-500">awaiting admin verification</div>}{!s.payable && !s.locked && s.paidThrough && <div className="text-xs text-slate-500">paid through {fdate(s.paidThrough)}</div>}</td>
                  <td className="td"><button className="btn-ghost !px-2.5 !py-1" disabled={s.inventoryStatus !== 'ASSIGNED'} onClick={() => setCred(s)}>View access</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {pay && <PayModal total={total} ids={[...sel]} onClose={() => setPay(false)} onDone={() => { setPay(false); setSel(new Set()); toast('Payment submitted for admin verification'); reload(); }} />}
      {cred && <CredModal set={cred} onClose={() => setCred(null)} />}
    </div>
  );
}

function PayModal({ ids, total, onClose, onDone }) {
  const [f, setF] = useState({ method: 'UPI', txnRef: '' });
  const keyRef = useRef(uuid()); // one idempotency key per modal session => double-click/retry safe
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault(); if (busy) return; setBusy(true); setErr('');
    try { await api.post('/me/payments', { assignmentIds: ids, ...f, idempotencyKey: keyRef.current }); onDone(); }
    catch (er) { const d = er.response?.data?.error?.details; setErr(Array.isArray(d) ? d.map((x) => x.message).join('; ') : errMsg(er)); setBusy(false); }
  };
  return (
    <Modal title="Submit payment" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {err && <div className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40">{err}</div>}
        <p className="text-sm">Paying for <b>{ids.length}</b> set(s): <b>{inr(total)}</b>. An admin will verify the payment; nothing is confirmed until then.</p>
        <div><label className="label">Method</label><select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{['UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'OTHER'].map((m) => <option key={m}>{m}</option>)}</select></div>
        <div><label className="label">Transaction reference</label><input className="input" required minLength={3} value={f.txnRef} onChange={(e) => setF({ ...f, txnRef: e.target.value })} /></div>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit payment'}</button></div>
      </form>
    </Modal>
  );
}

function CredModal({ set, onClose }) {
  const [st, setSt] = useState({ loading: false, value: null, error: '' });
  const go = async () => {
    setSt({ loading: true, value: null, error: '' });
    try { const { data } = await api.post(`/me/sets/${set.assignmentId}/credential`); setSt({ loading: false, value: data.credential, error: '' }); }
    catch (e) { setSt({ loading: false, value: null, error: errMsg(e) }); }
  };
  return (
    <Modal title={`Access · ${set.inventoryCode}`} onClose={onClose}>
      <p className="mb-3 text-sm text-slate-500">Viewing access details is logged.</p>
      {st.error && <div className="mb-3 rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40">{st.error}</div>}
      {st.value !== null ? <pre className="mb-3 overflow-x-auto rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">{st.value}</pre> : <button className="btn-primary mb-3" onClick={go} disabled={st.loading}>{st.loading ? 'Loading…' : 'Show access details'}</button>}
      <div className="flex justify-end"><button className="btn-ghost" onClick={onClose}>Close</button></div>
    </Modal>
  );
}

export function BuyerPayments() {
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch('/me/payments', { page });
  if (loading) return <Spinner />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Payment history</h1>
      <div className="card overflow-x-auto">
        {data.items.length === 0 ? <Empty title="No payments yet" /> : (
          <>
            <table className="w-full">
              <thead><tr className="border-b border-slate-200 dark:border-slate-800"><th className="th">Payment</th><th className="th">Sets</th><th className="th">Amount</th><th className="th">Status</th><th className="th">Submitted</th></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.items.map((p) => (
                  <tr key={p.id}><td className="td font-mono">{p.paymentCode}</td><td className="td text-xs">{p.sets.map((s) => s.inventoryCode).join(', ')}</td><td className="td">{inr(p.amount)}</td>
                    <td className="td"><Badge value={p.status} />{p.rejectReason && <div className="text-xs text-slate-500">{p.rejectReason}</div>}</td><td className="td text-xs">{fdt(p.createdAt)}</td></tr>
                ))}
              </tbody>
            </table>
            <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
    </div>
  );
}

export function BuyerNotifications() {
  const { data, loading, error, reload } = useFetch('/me/notifications');
  if (loading) return <Spinner />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Notifications</h1>
      <div className="card divide-y divide-slate-100 dark:divide-slate-800">
        {data.items.length === 0 ? <Empty title="No notifications" /> : data.items.map((n) => (
          <div key={n.id} className="px-4 py-3"><div className="text-sm font-medium">{n.title}</div><div className="text-sm text-slate-500">{n.body}</div><div className="mt-0.5 text-xs text-slate-400">{fdt(n.createdAt)}</div></div>
        ))}
      </div>
    </div>
  );
}
