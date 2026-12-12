import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Check, CheckCheck, X } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Spinner, ErrorBox, Stat, Badge, Empty, Modal, useFetch } from '../components/ui';
import api, { errMsg, fdate, fdt, inr } from '../api';
import { useApp } from '../context';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtMonth(ym) {
  if (!ym) return '';
  const [y, m] = ym.split('-').map(Number);
  return `${MONTH_NAMES[(m || 1) - 1]} ${y}`;
}

export default function AdminDashboard() {
  const { data: d, loading, error, reload } = useFetch('/dashboard/stats');
  const [modal, setModal] = useState(null); // 'revenue' | 'pending'
  if (loading) return <Spinner />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const i = d.inventory;
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Dashboard</h1>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total inventory" value={i.total} />
        <Stat label="Available" value={i.available} accent="text-emerald-500" />
        <Stat label="Assigned / sold" value={i.assigned} accent="text-sky-500" />
        <Stat label="Hold / Wiped / Issue" value={`${i.hold} / ${i.wiped} / ${i.issue}`} />
        <Stat label="Total buyers" value={d.totalBuyers} />
        <Stat
          label={`Revenue (${fmtMonth(d.currentMonth)})`}
          value={inr(d.monthRevenue)}
          sub={`All-time: ${inr(d.revenue)} · Click for buyers`}
          accent="text-emerald-500"
          onClick={() => setModal('revenue')}
        />
        <Stat label="Today's sales" value={inr(d.todaySales)} />
        <Stat
          label="Pending verification"
          value={d.pendingPayments.count}
          sub={`${inr(d.pendingPayments.amount)} · Click to verify`}
          accent="text-amber-500"
          onClick={() => setModal('pending')}
        />
        <Stat label="Overdue" value={d.overdue.count} sub={inr(d.overdue.amount)} accent="text-rose-500" />
        <Stat label="Upcoming renewals (7d)" value={d.upcomingRenewals} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card p-4">
          <h2 className="mb-3 text-sm font-semibold">Monthly revenue</h2>
          {d.monthlyRevenue.length === 0 ? <Empty title="No verified payments yet" /> : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={d.monthlyRevenue.map((m) => ({ ...m, revenue: Number(m.revenue) }))}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} /><XAxis dataKey="month" fontSize={11} /><YAxis fontSize={11} />
                <Tooltip formatter={(v) => inr(v)} /><Bar dataKey="revenue" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
        <div className="card p-4">
          <h2 className="mb-3 text-sm font-semibold">Recent transactions</h2>
          {d.recentPayments.length === 0 ? <Empty title="No payments yet" /> : (
            <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
              {d.recentPayments.map((p) => (
                <li key={p.id} className="flex items-center justify-between py-2">
                  <span>{p.paymentCode} <span className="text-slate-500">· {p.buyer.buyerCode}</span></span>
                  <span className="flex items-center gap-3">{inr(p.amount)}<Badge value={p.status} /></span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="card p-4">
        <h2 className="mb-3 text-sm font-semibold">Recent activity</h2>
        {d.recentActivity.length === 0 ? <Empty /> : (
          <ul className="space-y-1.5 text-sm">
            {d.recentActivity.map((a) => (
              <li key={a.id} className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-2">
                <span>{a.action.replaceAll('_', ' ').toLowerCase()} <span className="text-slate-500">by {a.actor?.username ?? 'system'}</span></span>
                <span className="shrink-0 text-xs text-slate-500">{fdt(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {modal === 'revenue' && (
        <MonthRevenueModal initialMonth={d.currentMonth} onClose={() => setModal(null)} />
      )}
      {modal === 'pending' && (
        <PendingVerificationModal onClose={() => setModal(null)} onChanged={reload} />
      )}
    </div>
  );
}

function MonthRevenueModal({ initialMonth, onClose }) {
  const [month, setMonth] = useState(initialMonth);
  const { data, loading, error, reload } = useFetch('/dashboard/revenue-breakdown', { month });

  return (
    <Modal title={`Revenue by buyer · ${fmtMonth(month)}`} onClose={onClose} width="max-w-xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <input
            type="month"
            className="input !w-44"
            value={month}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
          />
          {data && (
            <div className="text-sm">
              Total ({fmtMonth(data.month)}): <b className="text-emerald-600 dark:text-emerald-400">{inr(data.total)}</b>
            </div>
          )}
        </div>

        {loading ? <Spinner /> : error ? <ErrorBox message={error} onRetry={reload} /> : data.buyers.length === 0 ? (
          <Empty title={`No verified payments in ${fmtMonth(month)}`} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                  <th className="th">Buyer</th>
                  <th className="th">Payments</th>
                  <th className="th text-right">Total Paid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.buyers.map((b) => (
                  <tr key={b.buyerId}>
                    <td className="td">
                      <div className="font-medium">{b.buyerName}</div>
                      <div className="font-mono text-xs text-slate-500">{b.buyerCode}</div>
                    </td>
                    <td className="td text-xs text-slate-500">{b.paymentCount} payment{b.paymentCount === 1 ? '' : 's'}</td>
                    <td className="td text-right font-semibold text-emerald-600 dark:text-emerald-400">{inr(b.totalPaid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex justify-end"><button className="btn-ghost" onClick={onClose}>Close</button></div>
      </div>
    </Modal>
  );
}

function PendingVerificationModal({ onClose, onChanged }) {
  const { toast } = useApp();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useFetch('/payments', { status: 'SUBMITTED', limit: 100 });
  const [busyId, setBusyId] = useState(null);
  const [verifyingAll, setVerifyingAll] = useState(false);

  const items = data?.items ?? [];

  const verifyOne = async (p) => {
    setBusyId(p.id);
    try {
      await api.post(`/payments/${p.id}/verify`);
      toast(`${p.paymentCode} marked as paid`);
      reload();
      onChanged();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const rejectOne = async (p) => {
    const reason = window.prompt(`Reason for rejecting ${p.paymentCode}:`);
    if (!reason || reason.trim().length < 3) return;
    setBusyId(p.id);
    try {
      await api.post(`/payments/${p.id}/reject`, { reason: reason.trim() });
      toast(`${p.paymentCode} rejected`);
      reload();
      onChanged();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const verifyAll = async () => {
    if (!items.length) return;
    setVerifyingAll(true);
    try {
      for (const p of items) {
        await api.post(`/payments/${p.id}/verify`);
      }
      toast(`Marked ${items.length} payment(s) as paid`);
      reload();
      onChanged();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setVerifyingAll(false);
    }
  };

  return (
    <Modal title="Pending verification" onClose={onClose} width="max-w-2xl">
      <div className="space-y-3">
        {items.length > 1 && (
          <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/60">
            <span>{items.length} pending payment request(s)</span>
            <button className="btn-primary !px-2.5 !py-1 text-xs" disabled={verifyingAll} onClick={verifyAll}>
              <CheckCheck className="h-3.5 w-3.5" />{verifyingAll ? 'Verifying…' : 'Mark all as paid'}
            </button>
          </div>
        )}

        {loading ? <Spinner /> : error ? <ErrorBox message={error} onRetry={reload} /> : items.length === 0 ? (
          <Empty title="No pending verifications" hint="All submitted payments have been verified." />
        ) : (
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {items.map((p) => (
              <div key={p.id} className="flex flex-col gap-2.5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{p.buyer.name}</span>
                    <span className="font-mono text-xs text-slate-500">({p.buyer.buyerCode})</span>
                    <span className="font-mono text-xs text-slate-400">· {p.paymentCode}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-slate-500">Set(s):</span>
                    {p.sets.map((s) => (
                      <button
                        key={s.assignmentId}
                        type="button"
                        onClick={() => { onClose(); navigate(`/admin/inventory?openSet=${encodeURIComponent(s.inventoryId)}`); }}
                        className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono font-semibold text-indigo-700 hover:underline dark:bg-indigo-500/15 dark:text-indigo-300"
                      >
                        {s.inventoryCode} ({s.service})
                      </button>
                    ))}
                  </div>
                  <div className="text-xs text-slate-500">
                    Date: <b>{fdate(p.paymentDate)}</b> · Amount: <b className="text-slate-800 dark:text-slate-100">{inr(p.amount)}</b>
                  </div>
                  {p.dateWarning && (
                    <div className="mt-1 flex items-center gap-1.5 rounded border border-rose-400 bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 dark:border-rose-500/50 dark:bg-rose-950/50 dark:text-rose-200">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Date changed by {p.dateWarning.diffDays > 0 ? `+${p.dateWarning.diffDays}` : p.dateWarning.diffDays}d (expected {fdate(p.dateWarning.expectedStartDate)}, buyer chose {fdate(p.dateWarning.chosenStartDate)})
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center justify-end gap-1.5">
                  <button
                    className="btn-primary !px-2.5 !py-1 text-xs"
                    disabled={busyId === p.id || verifyingAll}
                    onClick={() => verifyOne(p)}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {busyId === p.id ? 'Verifying…' : 'Mark as paid'}
                  </button>
                  <button
                    className="btn-ghost !px-2 !py-1 text-xs text-rose-600 dark:text-rose-400"
                    disabled={busyId === p.id || verifyingAll}
                    onClick={() => rejectOne(p)}
                  >
                    <X className="h-3.5 w-3.5" />Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex justify-end"><button className="btn-ghost" onClick={onClose}>Close</button></div>
      </div>
    </Modal>
  );
}
