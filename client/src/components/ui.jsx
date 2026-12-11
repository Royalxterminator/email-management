import { Loader2, Inbox, X, AlertTriangle } from 'lucide-react';

const tone = {
  green: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  amber: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  red: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
  blue: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300',
  violet: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
};
const map = {
  AVAILABLE: 'green', ASSIGNED: 'blue', HOLD: 'amber', WIPED: 'slate', ISSUE: 'red', REMOVED: 'red',
  SUBMITTED: 'amber', VERIFIED: 'green', REJECTED: 'red', PENDING: 'slate',
  ACTIVE: 'green', RENEWAL_DUE: 'amber', OVERDUE: 'red', PAYMENT_PENDING: 'violet',
};
export const Badge = ({ value }) => (
  <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${tone[map[value] || 'slate']}`}>{String(value).replaceAll('_', ' ')}</span>
);

export const Spinner = ({ label = 'Loading…' }) => (
  <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />{label}</div>
);
export const Empty = ({ title = 'Nothing here yet', hint }) => (
  <div className="flex flex-col items-center gap-2 py-14 text-center text-slate-500">
    <Inbox className="h-8 w-8" /><div className="text-sm font-medium">{title}</div>{hint && <div className="text-xs">{hint}</div>}
  </div>
);
export const ErrorBox = ({ message, onRetry }) => (
  <div className="flex items-center gap-3 rounded-lg border border-rose-300 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
    <AlertTriangle className="h-4 w-4" /><span className="flex-1">{message}</span>
    {onRetry && <button className="btn-ghost" onClick={onRetry}>Retry</button>}
  </div>
);

export function Modal({ title, onClose, children, width = 'max-w-md' }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-4" onMouseDown={onClose}>
      <div className={`card w-full ${width} p-5`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold">{title}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const Field = ({ label, error, children }) => (
  <div><label className="label">{label}</label>{children}{error && <p className="mt-1 text-xs text-rose-500">{error}</p>}</div>
);

export const Stat = ({ label, value, sub, accent, onClick }) => (
  <div
    onClick={onClick}
    className={`card p-4 ${onClick ? 'cursor-pointer transition hover:border-indigo-500/60 hover:bg-slate-50/70 dark:hover:bg-slate-800/50' : ''}`}
  >
    <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
    <div className={`mt-1 text-2xl font-semibold ${accent || ''}`}>{value}</div>
    {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
  </div>
);

export function Pager({ page, limit, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-xs text-slate-500 dark:border-slate-800">
      <span>{total} total</span>
      <div className="flex items-center gap-2">
        <button className="btn-ghost !px-2 !py-1" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</button>
        <span>Page {page} / {pages}</span>
        <button className="btn-ghost !px-2 !py-1" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

/** Generic data-loading hook state UI */
import { useCallback, useEffect, useState } from 'react';
import api, { errMsg, fdate, inr } from '../api';

function addDaysStr(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function ThreeMonthStrip({ months, editable = false, busyMonth = null, onChangeMonth }) {
  const [openMonth, setOpenMonth] = useState(null);
  const [paidPrompt, setPaidPrompt] = useState(null); // { m, fromDate, toDate }
  const [pageOffset, setPageOffset] = useState(0); // 0 = latest 3 months, 1 = 3 months before that, etc.
  const [showAll, setShowAll] = useState(false);
  const [customMonth, setCustomMonth] = useState('');
  if (!months?.length) return null;

  const total = months.length;
  const maxOffset = Math.max(0, Math.ceil(total / 3) - 1);
  const endIdx = Math.max(3, total - pageOffset * 3);
  const startIdx = Math.max(0, endIdx - 3);
  const visibleMonths = showAll ? months : months.slice(startIdx, endIdx);

  const pick = async (m, target) => {
    setOpenMonth(null);
    if (target === 'PAID' && !m.pendingVerification) {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const fromDate = today.slice(0, 7) === m.month ? today : `${m.month}-01`;
      setPaidPrompt({ m, fromDate, toDate: addDaysStr(fromDate, 30) });
      return;
    }
    setPaidPrompt(null);
    await onChangeMonth?.(m, target);
  };

  const openCustomMonth = (ym) => {
    setCustomMonth(ym);
    if (!/^\d{4}-\d{2}$/.test(ym)) return;
    const existing = months.find((x) => x.month === ym);
    const label = existing?.label || new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    const fromDate = `${ym}-01`;
    setPaidPrompt({ m: { month: ym, label }, fromDate, toDate: addDaysStr(fromDate, 30) });
  };

  const confirmPaid = async (e) => {
    e.preventDefault();
    if (!paidPrompt) return;
    const { m, fromDate, toDate } = paidPrompt;
    setPaidPrompt(null);
    setCustomMonth('');
    await onChangeMonth?.(m, 'PAID', { fromDate, toDate });
  };

  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Monthly payment status {showAll ? `(${total} months)` : ''}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {editable && (
            <input
              type="month"
              className="input !w-auto !px-2 !py-0.5 text-[11px]"
              title="Mark any month (even older than 12 months) as paid"
              value={customMonth}
              onChange={(e) => openCustomMonth(e.target.value)}
            />
          )}
          {!showAll && total > 3 && (
            <>
              <button
                type="button"
                className="btn-ghost !px-2 !py-0.5 text-[11px]"
                disabled={pageOffset >= maxOffset}
                onClick={() => setPageOffset((p) => Math.min(maxOffset, p + 1))}
              >
                ← Older
              </button>
              <button
                type="button"
                className="btn-ghost !px-2 !py-0.5 text-[11px]"
                disabled={pageOffset <= 0}
                onClick={() => setPageOffset((p) => Math.max(0, p - 1))}
              >
                Newer →
              </button>
            </>
          )}
          {total > 3 && (
            <button
              type="button"
              className="btn-ghost !px-2 !py-0.5 text-[11px]"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? 'Show 3' : `All ${total}`}
            </button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {visibleMonths.map((m) => {
          const isPaid = m.status === 'PAID';
          const isPending = m.status === 'PENDING';
          const box = isPaid
            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
            : isPending
              ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300'
              : 'border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-500';
          const dot = isPaid ? 'bg-emerald-500' : isPending ? 'bg-amber-400' : 'bg-slate-400';
          const isOpen = editable && openMonth === m.month;
          const isBusy = busyMonth === m.month;
          return (
            <div
              key={m.month}
              onClick={() => editable && !isBusy && setOpenMonth((cur) => (cur === m.month ? null : m.month))}
              className={`rounded-lg border p-2.5 text-xs transition ${box} ${editable ? 'cursor-pointer hover:ring-2 hover:ring-indigo-500/40' : ''}`}
            >
              <div className="flex items-center justify-between font-semibold">
                <span>{m.label}</span>
                <span className={`h-2 w-2 rounded-full ${dot}`} />
              </div>
              <div className="mt-1 font-medium">
                {isBusy ? 'Updating…' : isPaid ? 'Paid' : isPending ? (m.pendingVerification ? 'Pending verification' : 'Pending') : '—'}
              </div>
              {m.amount != null && (
                <div className="mt-0.5 text-[11px] opacity-80">
                  {inr(m.amount)}{m.paymentCode ? ` · ${m.paymentCode}` : ''}
                </div>
              )}
              {isPaid && m.periodStart && m.periodEnd && (
                <div className="mt-0.5 text-[10px] opacity-75">
                  {fdate(m.periodStart)} – {fdate(m.periodEnd)}
                </div>
              )}
              {isPaid && m.verifiedAt && (
                <div className="mt-0.5 text-[10px] opacity-70">
                  Paid on {fdate(m.verifiedAt)}
                </div>
              )}
              {isOpen && (
                <div className="mt-2 flex flex-wrap gap-1 border-t border-current/15 pt-2" onClick={(e) => e.stopPropagation()}>
                  {!isPaid && (
                    <button
                      type="button"
                      className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-500"
                      onClick={() => pick(m, 'PAID')}
                    >
                      Mark Paid
                    </button>
                  )}
                  {isPaid && (
                    <button
                      type="button"
                      className="rounded bg-amber-500 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-amber-400"
                      onClick={() => pick(m, 'PENDING')}
                    >
                      Set Pending
                    </button>
                  )}
                  {(isPaid || m.pendingVerification) && (
                    <button
                      type="button"
                      className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-500"
                      onClick={() => pick(m, 'UNPAID')}
                    >
                      Mark Unpaid
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {paidPrompt && (
        <form onSubmit={confirmPaid} className="mt-2 space-y-2 rounded-lg border border-emerald-300 bg-emerald-50/70 p-3 dark:border-emerald-500/40 dark:bg-emerald-950/30">
          <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            Mark {paidPrompt.m.label} as Paid — select period dates
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">From date</label>
              <input
                type="date"
                className="input !py-1.5 text-xs"
                required
                value={paidPrompt.fromDate}
                onChange={(e) => {
                  const fd = e.target.value;
                  setPaidPrompt((p) => ({ ...p, fromDate: fd, toDate: fd ? addDaysStr(fd, 30) : p.toDate }));
                }}
              />
            </div>
            <div>
              <label className="label">To date</label>
              <input
                type="date"
                className="input !py-1.5 text-xs"
                required
                min={paidPrompt.fromDate}
                value={paidPrompt.toDate}
                onChange={(e) => setPaidPrompt((p) => ({ ...p, toDate: e.target.value }))}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setPaidPrompt(null)}>Cancel</button>
            <button className="btn-primary !py-1 text-xs" disabled={busyMonth === paidPrompt.m.month}>Confirm Paid</button>
          </div>
        </form>
      )}
    </div>
  );
}
export function useFetch(url, params, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try { const { data } = await api.get(url, { params }); setState({ data, loading: false, error: null }); }
    catch (e) { setState({ data: null, loading: false, error: errMsg(e) }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, JSON.stringify(params), ...deps]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}
