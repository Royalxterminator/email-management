import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Spinner, ErrorBox, Stat, Badge, Empty, useFetch } from '../components/ui';
import { inr, fdt } from '../api';

export default function AdminDashboard() {
  const { data: d, loading, error, reload } = useFetch('/dashboard/stats');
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
        <Stat label="Total revenue" value={inr(d.revenue)} sub={`${d.confirmedPayments} confirmed payments`} />
        <Stat label="Today's sales" value={inr(d.todaySales)} />
        <Stat label="Pending verification" value={d.pendingPayments.count} sub={inr(d.pendingPayments.amount)} accent="text-amber-500" />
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
            {d.recentActivity.map((a) => <li key={a.id} className="flex justify-between"><span>{a.action.replaceAll('_', ' ').toLowerCase()} <span className="text-slate-500">by {a.actor?.username ?? 'system'}</span></span><span className="text-xs text-slate-500">{fdt(a.createdAt)}</span></li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
