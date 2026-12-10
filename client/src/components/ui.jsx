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
  AVAILABLE: 'green', ASSIGNED: 'blue', HOLD: 'amber', WIPED: 'slate', ISSUE: 'red',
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

export const Stat = ({ label, value, sub, accent }) => (
  <div className="card p-4">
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
import api, { errMsg } from '../api';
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
