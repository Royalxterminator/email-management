import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Calendar, Check, ChevronDown, ChevronRight, Copy, RefreshCw, RotateCcw, Trash2, Users } from 'lucide-react';
import api, { errMsg, fdt } from '../api';
import { useApp } from '../context';
import { Empty, ErrorBox, Field, Modal, Spinner, useFetch } from '../components/ui';

const COLUMNS = [
  { key: 'hold', title: 'Hold', badge: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300', border: 'border-t-amber-500' },
  { key: 'wiped', title: 'Wipe', badge: 'bg-slate-200 text-slate-700 dark:bg-slate-700/70 dark:text-slate-200', border: 'border-t-slate-500' },
  { key: 'removed', title: 'Remove', badge: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300', border: 'border-t-rose-500' },
];

const istKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const istLabelFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });

function dateMeta(iso) {
  if (!iso) return { key: 'unknown', label: 'Unknown date' };
  const d = new Date(iso);
  return { key: istKeyFmt.format(d), label: istLabelFmt.format(d) };
}

/** Groups a flat list of reported emails into: Date -> Buyer -> Set -> Emails[] */
function groupByDateBuyerSet(list) {
  const dateMap = new Map();
  for (const item of list) {
    const dm = dateMeta(item.reportedAt);
    if (!dateMap.has(dm.key)) {
      dateMap.set(dm.key, { key: dm.key, label: dm.label, total: 0, emails: [], buyers: new Map() });
    }
    const dayGroup = dateMap.get(dm.key);
    dayGroup.total += 1;
    dayGroup.emails.push(item.email);

    const bKey = item.buyer ? item.buyer.id : 'admin';
    if (!dayGroup.buyers.has(bKey)) {
      dayGroup.buyers.set(bKey, {
        key: bKey,
        label: item.buyer ? `${item.buyer.name} (${item.buyer.buyerCode})` : 'Admin',
        sets: new Map(),
      });
    }
    const buyerGroup = dayGroup.buyers.get(bKey);
    const sKey = item.inventoryId;
    if (!buyerGroup.sets.has(sKey)) {
      buyerGroup.sets.set(sKey, {
        key: sKey,
        code: item.inventoryCode,
        service: item.service,
        items: [],
      });
    }
    buyerGroup.sets.get(sKey).items.push(item);
  }
  return [...dateMap.values()].map((d) => ({
    ...d,
    buyers: [...d.buyers.values()].map((b) => ({ ...b, sets: [...b.sets.values()] })),
  }));
}

export default function AdminReportedEmails() {
  const { toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [openSets, setOpenSets] = useState(() => new Set());
  const [replacing, setReplacing] = useState(null); // item being replaced
  const [replaceInput, setReplaceInput] = useState('');
  const [replacePass, setReplacePass] = useState('');
  const [copiedKey, setCopiedKey] = useState(null);
  const { data, loading, error, reload } = useFetch('/inventory/reported-emails', { q: q || undefined });

  const copyEmails = (emails, key, label) => {
    if (!emails?.length) return;
    navigator.clipboard?.writeText(emails.join('\n'));
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    toast(`Copied ${emails.length} email${emails.length === 1 ? '' : 's'}${label ? ` (${label})` : ''}`);
  };

  useEffect(() => {
    const expand = searchParams.get('expand'); // format: "<colKey>:<inventoryId>"
    if (!expand || !data) return;
    const [colKey, invId] = expand.split(':');
    const list = data[colKey] ?? [];
    const days = groupByDateBuyerSet(list);
    const matches = [];
    for (const day of days) {
      for (const buyer of day.buyers) {
        for (const s of buyer.sets) {
          if (s.key === invId) matches.push(`${colKey}:${day.key}:${buyer.key}:${s.key}`);
        }
      }
    }
    if (matches.length) {
      setOpenSets((prev) => new Set([...prev, ...matches]));
    }
    const next = new URLSearchParams(searchParams);
    next.delete('expand');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, data]);

  const toggleSet = (id) => {
    setOpenSets((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const restore = async (item) => {
    setBusyId(item.id);
    try {
      await api.post(`/inventory/${item.inventoryId}/items/${item.id}/status`, { status: 'ACTIVE' });
      toast(`Restored ${item.email} back to ${item.inventoryCode}`);
      reload();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const permanentDelete = async (item) => {
    setBusyId(item.id);
    try {
      await api.delete(`/inventory/${item.inventoryId}/items/${item.id}`);
      toast(`Deleted ${item.email}`);
      reload();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const submitReplace = async (e) => {
    e.preventDefault();
    const raw = replaceInput.trim();
    if (!raw || !replacing) return;
    const idx = raw.indexOf(',');
    const parsedEmail = idx === -1 ? raw : raw.slice(0, idx).trim();
    const inlinePass = idx === -1 ? '' : raw.slice(idx + 1).trim();
    const credential = replacePass.trim() || inlinePass || undefined;
    const body = { email: parsedEmail, credential };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
      toast('Enter a valid email address', 'error');
      return;
    }
    setBusyId(replacing.id);
    try {
      await api.post(`/inventory/${replacing.inventoryId}/items/${replacing.id}/replace`, body);
      toast(`Replaced ${replacing.email} with ${body.email} in ${replacing.inventoryCode}`);
      setReplacing(null); setReplaceInput(''); setReplacePass('');
      reload();
    } catch (er) {
      toast(errMsg(er), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold sm:text-xl">Hold / Wipe / Remove</h1>
          <p className="text-xs text-slate-500">Grouped by Date → Buyer → Set. Tap any set name to view its reported emails.</p>
        </div>
        <input
          className="input sm:!w-64"
          placeholder="Search email, set no., buyer"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {loading ? <Spinner /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {COLUMNS.map((col) => {
            const list = data?.[col.key] ?? [];
            const days = groupByDateBuyerSet(list);
            return (
              <div key={col.key} className={`card flex flex-col border-t-2 ${col.border}`}>
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <h2 className="text-sm font-semibold">{col.title}</h2>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${col.badge}`}>{list.length}</span>
                </div>
                <div className="flex-1 divide-y divide-slate-200 dark:divide-slate-800">
                  {days.length === 0 ? (
                    <Empty title={`No ${col.title.toLowerCase()} emails`} />
                  ) : days.map((day) => (
                    <div key={day.key} className="space-y-3 p-3.5">
                      {/* Date breaker */}
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-100 px-2.5 py-1.5 text-xs dark:bg-slate-800/80">
                        <div className="flex items-center gap-2">
                          <span className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                            <Calendar className="h-3.5 w-3.5 text-indigo-500" />
                            {day.label}
                          </span>
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            · {day.buyers.length} buyer{day.buyers.length === 1 ? '' : 's'} · {day.total} email{day.total === 1 ? '' : 's'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyEmails(day.emails, `${col.key}:${day.key}`, `${col.title} · ${day.label}`)}
                          className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 shadow-2xs transition hover:bg-indigo-50 hover:text-indigo-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300"
                          title={`Copy all ${day.total} ${col.title.toLowerCase()} email(s) from ${day.label}`}
                        >
                          {copiedKey === `${col.key}:${day.key}` ? (
                            <><Check className="h-3 w-3 text-emerald-500" />Copied</>
                          ) : (
                            <><Copy className="h-3 w-3" />Copy emails</>
                          )}
                        </button>
                      </div>

                      <div className="space-y-3 pl-1">
                        {day.buyers.map((buyer) => (
                          <div key={buyer.key} className="space-y-2">
                            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                              <Users className="h-3.5 w-3.5 text-indigo-500" />
                              <span>{buyer.label}</span>
                            </div>
                            <div className="space-y-2 pl-2">
                              {buyer.sets.map((setGroup) => {
                                const toggleKey = `${col.key}:${day.key}:${buyer.key}:${setGroup.key}`;
                                const isOpen = openSets.has(toggleKey);
                                return (
                                  <div key={setGroup.key} className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-900/60">
                                    <button
                                      type="button"
                                      onClick={() => toggleSet(toggleKey)}
                                      className="flex w-full items-center justify-between px-3 py-2 text-left text-xs transition hover:bg-slate-100 dark:hover:bg-slate-800/70"
                                    >
                                      <span className="flex items-center gap-1.5">
                                        {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-slate-400" /> : <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}
                                        <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">{setGroup.code}</span>
                                        <span className="text-slate-500">· {setGroup.service}</span>
                                      </span>
                                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${col.badge}`}>{setGroup.items.length}</span>
                                    </button>
                                    {isOpen && (
                                      <div className="divide-y divide-slate-100 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                                        {setGroup.items.map((item) => (
                                          <div key={item.id} className="space-y-1.5 px-3 py-2 text-xs">
                                            <div className="break-all font-mono font-medium" title={item.email}>{item.email}</div>
                                            <div className="text-[11px] text-slate-500">
                                              Reported: <strong className="font-semibold text-slate-800 dark:text-slate-100">{fdt(item.reportedAt)}</strong>
                                            </div>
                                            {item.reason && (
                                              <div className="rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                                {item.reason}
                                              </div>
                                            )}
                                            <div className="flex items-center justify-end gap-1.5 pt-0.5">
                                              <button
                                                className="btn-ghost !px-2 !py-1 text-xs text-indigo-600 dark:text-indigo-400"
                                                disabled={busyId === item.id}
                                                onClick={() => { setReplacing(item); setReplaceInput(''); }}
                                              >
                                                <RefreshCw className="h-3 w-3" />
                                                Replace
                                              </button>
                                              <button
                                                className="btn-ghost !px-2 !py-1 text-xs text-emerald-600 dark:text-emerald-400"
                                                disabled={busyId === item.id}
                                                onClick={() => restore(item)}
                                              >
                                                <RotateCcw className="h-3 w-3" />
                                                Restore
                                              </button>
                                              <button
                                                className="btn-ghost !px-2 !py-1 text-xs text-rose-600 dark:text-rose-400"
                                                disabled={busyId === item.id}
                                                onClick={() => permanentDelete(item)}
                                                title="Verify & permanently delete email"
                                              >
                                                <Trash2 className="h-3 w-3" />
                                                Delete
                                              </button>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )}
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
              </div>
            );
          })}
        </div>
      )}
      {replacing && (
        <Modal title={`Replace email in ${replacing.inventoryCode}`} onClose={() => { setReplacing(null); setReplaceInput(''); setReplacePass(''); }}>
          <form onSubmit={submitReplace} className="space-y-3">
            <p className="text-xs text-slate-500">
              Replacing <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">{replacing.email}</span> in <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">{replacing.inventoryCode}</span>. The buyer will be notified with the old email, new email, and optional password.
            </p>
            <Field label="New email">
              <input
                className="input font-mono text-sm"
                autoFocus
                required
                placeholder="newemail@domain.com"
                value={replaceInput}
                onChange={(e) => setReplaceInput(e.target.value)}
              />
            </Field>
            <Field label="Password (optional)">
              <input
                className="input font-mono text-sm"
                placeholder="Leave blank if no password"
                value={replacePass}
                onChange={(e) => setReplacePass(e.target.value)}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => { setReplacing(null); setReplaceInput(''); setReplacePass(''); }}>Cancel</button>
              <button className="btn-primary" disabled={busyId === replacing.id || !replaceInput.trim()}>
                {busyId === replacing.id ? 'Replacing…' : 'Replace email'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
