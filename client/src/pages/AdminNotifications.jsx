import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, Calendar, Check, CheckCheck, RotateCcw, Users, X } from 'lucide-react';
import api, { errMsg, fdt, inr } from '../api';
import { useApp } from '../context';
import { Badge, Empty, ErrorBox, Modal, Spinner, useFetch } from '../components/ui';

const CATEGORIES = ['ALL', 'PAYMENT', 'HOLD', 'WIPE', 'REMOVE'];

const SECTIONS = [
  { key: 'PAYMENT', label: 'Payments', badge: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300', border: 'border-l-indigo-500' },
  { key: 'HOLD', label: 'Hold', badge: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300', border: 'border-l-amber-500' },
  { key: 'WIPE', label: 'Wipe', badge: 'bg-slate-200 text-slate-700 dark:bg-slate-700/70 dark:text-slate-200', border: 'border-l-slate-500' },
  { key: 'REMOVE', label: 'Remove', badge: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300', border: 'border-l-rose-500' },
  { key: 'OTHER', label: 'Other', badge: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300', border: 'border-l-slate-400' },
];

const COL_KEY = { HOLD: 'hold', WIPE: 'wiped', REMOVE: 'removed' };

const istKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const istLabelFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });

function groupByDayBuyerSection(items) {
  const dayMap = new Map();
  for (const n of items) {
    const d = new Date(n.createdAt);
    const key = istKeyFmt.format(d);
    if (!dayMap.has(key)) {
      dayMap.set(key, { key, label: istLabelFmt.format(d), total: 0, buyers: new Map() });
    }
    const day = dayMap.get(key);
    day.total += 1;

    const bKey = n.buyer ? n.buyer.buyerCode : 'system';
    if (!day.buyers.has(bKey)) {
      day.buyers.set(bKey, {
        key: bKey,
        label: n.buyer ? `${n.buyer.name} (${n.buyer.buyerCode})` : 'System / General',
        total: 0,
        sections: { PAYMENT: [], HOLD: [], WIPE: [], REMOVE: [], OTHER: [] },
      });
    }
    const buyer = day.buyers.get(bKey);
    buyer.total += 1;
    const sec = buyer.sections[n.category] ? n.category : 'OTHER';
    buyer.sections[sec].push(n);
  }
  return [...dayMap.values()].map((d) => ({ ...d, buyers: [...d.buyers.values()] }));
}

export default function AdminNotifications() {
  const { toast } = useApp();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useFetch('/notifications');
  const [cat, setCat] = useState('ALL');
  const [busyId, setBusyId] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [reason, setReason] = useState('');

  const allItems = data?.items ?? [];
  const filtered = cat === 'ALL' ? allItems : allItems.filter((n) => n.category === cat);
  const days = groupByDayBuyerSection(filtered);

  const openNotificationTarget = (n) => {
    if (n.category === 'PAYMENT') {
      const targetSetId = n.payment?.sets?.[0]?.id || n.set?.id;
      if (targetSetId) {
        navigate(`/admin/inventory?openSet=${encodeURIComponent(targetSetId)}`);
      } else {
        navigate('/admin/payments');
      }
      return;
    }
    if (n.category === 'HOLD' || n.category === 'WIPE' || n.category === 'REMOVE') {
      const col = COL_KEY[n.category];
      const setId = n.set?.id;
      navigate(setId ? `/admin/reported?expand=${encodeURIComponent(`${col}:${setId}`)}` : '/admin/reported');
    }
  };

  const verifyPayment = async (payment) => {
    setBusyId(payment.id);
    try {
      await api.post(`/payments/${payment.id}/verify`);
      toast(`${payment.paymentCode} verified`);
      reload();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const unverifyPayment = async (payment) => {
    setBusyId(payment.id);
    try {
      await api.post(`/payments/${payment.id}/unverify`);
      toast(`${payment.paymentCode} reverted to pending`);
      reload();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const rejectPayment = async () => {
    if (!rejectTarget) return;
    setBusyId(rejectTarget.id);
    try {
      await api.post(`/payments/${rejectTarget.id}/reject`, { reason });
      toast(`${rejectTarget.paymentCode} rejected`);
      setRejectTarget(null);
      setReason('');
      reload();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const markAllRead = async () => {
    try {
      await api.post('/notifications/read-all');
      toast('All notifications marked as read');
      reload();
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Daily Notifications</h1>
          <p className="text-xs text-slate-500">
            Date → Buyer → Payments / Hold / Wipe / Remove. Click a payment notification to open its set emails, or a Hold / Wipe / Remove notification to jump to that section.
          </p>
        </div>
        {data?.unread > 0 && (
          <button className="btn-ghost text-xs" onClick={markAllRead}>
            <CheckCheck className="h-4 w-4" />Mark all read ({data.unread})
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            onClick={() => setCat(c)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${cat === c ? 'bg-indigo-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'}`}
          >
            {c}
          </button>
        ))}
      </div>

      {loading ? <Spinner /> : error ? <ErrorBox message={error} onRetry={reload} /> : days.length === 0 ? (
        <div className="card"><Empty title="No notifications yet" hint="Buyer payment requests, hold, wipe, and remove events appear here daily." /></div>
      ) : (
        <div className="space-y-4">
          {days.map((day) => (
            <div key={day.key} className="card overflow-hidden">
              {/* Daily date breaker */}
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/70">
                <span className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                  <Calendar className="h-4 w-4 text-indigo-500" />
                  {day.label}
                </span>
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                  {day.total} notification{day.total === 1 ? '' : 's'}
                </span>
              </div>

              {/* Buyers under this date */}
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {day.buyers.map((buyer) => (
                  <div key={buyer.key} className="space-y-3 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                        <Users className="h-4 w-4 text-indigo-500" />
                        <span>{buyer.label}</span>
                      </div>
                      <span className="text-xs text-slate-500">{buyer.total} notification{buyer.total === 1 ? '' : 's'}</span>
                    </div>

                    {/* Sections under this buyer: Payments / Hold / Wipe / Remove / Other */}
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {SECTIONS.filter((sec) => buyer.sections[sec.key].length > 0).map((sec) => {
                        const list = buyer.sections[sec.key];
                        return (
                          <div key={sec.key} className={`overflow-hidden rounded-lg border border-slate-200 border-l-2 ${sec.border} dark:border-slate-800`}>
                            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900/70">
                              <span className="text-xs font-semibold">{sec.label} section</span>
                              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${sec.badge}`}>{list.length}</span>
                            </div>
                            <div className="divide-y divide-slate-100 dark:divide-slate-800">
                              {list.map((n) => {
                                const pay = n.payment;
                                const clickable = n.category === 'PAYMENT' || n.category === 'HOLD' || n.category === 'WIPE' || n.category === 'REMOVE';
                                return (
                                  <div
                                    key={n.id}
                                    onClick={() => clickable && openNotificationTarget(n)}
                                    className={`flex flex-col gap-2 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between ${clickable ? 'cursor-pointer transition hover:bg-slate-50 dark:hover:bg-slate-800/60' : ''}`}
                                  >
                                    <div className="min-w-0 flex-1 space-y-0.5 break-words">
                                      <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                                        <span>{n.title}</span>
                                        {pay?.sets?.length > 0 && (
                                          <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400">
                                            ({pay.sets.map((s) => s.inventoryCode).join(', ')})
                                          </span>
                                        )}
                                        {clickable && <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                                      </div>
                                      <div className="break-all text-slate-600 dark:text-slate-300">{n.body}</div>
                                      <div className="text-[11px] text-slate-500">
                                        <strong className="font-semibold text-slate-700 dark:text-slate-200">{fdt(n.createdAt)}</strong>
                                      </div>
                                    </div>

                                    {pay && (
                                      <div className="flex shrink-0 items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                                        {pay.status === 'SUBMITTED' ? (
                                          <>
                                            <button
                                              className="btn-primary !px-2 !py-1 text-xs"
                                              disabled={busyId === pay.id}
                                              onClick={() => verifyPayment(pay)}
                                            >
                                              <Check className="h-3.5 w-3.5" />
                                              {busyId === pay.id ? 'Verifying…' : `Verify ${inr(pay.amount)}`}
                                            </button>
                                            <button
                                              className="btn-ghost !px-2 !py-1 text-xs text-rose-600 dark:text-rose-400"
                                              disabled={busyId === pay.id}
                                              onClick={() => { setRejectTarget(pay); setReason(''); }}
                                            >
                                              <X className="h-3.5 w-3.5" />Reject
                                            </button>
                                          </>
                                        ) : pay.status === 'VERIFIED' ? (
                                          <>
                                            <Badge value={pay.status} />
                                            <button
                                              className="btn-ghost !px-2 !py-1 text-xs text-amber-600 dark:text-amber-400"
                                              disabled={busyId === pay.id}
                                              onClick={() => unverifyPayment(pay)}
                                              title="Change back to pending"
                                            >
                                              <RotateCcw className="h-3 w-3" />Undo
                                            </button>
                                          </>
                                        ) : (
                                          <Badge value={pay.status} />
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {rejectTarget && (
        <Modal title={`Reject ${rejectTarget.paymentCode}`} onClose={() => setRejectTarget(null)}>
          <p className="mb-2 text-sm text-slate-500">Reject this payment request of <b>{inr(rejectTarget.amount)}</b>? The set will return to pending.</p>
          <textarea className="input mb-3" rows={2} placeholder="Reason (required, min 3 chars)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setRejectTarget(null)}>Cancel</button>
            <button className="btn-danger" disabled={busyId === rejectTarget.id || reason.trim().length < 3} onClick={rejectPayment}>
              {busyId === rejectTarget.id ? 'Rejecting…' : 'Reject payment'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
