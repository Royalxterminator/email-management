import { useMemo, useRef, useState } from 'react';
import { Bot, Check, Copy, CreditCard, ExternalLink, Eye, Link2, Pencil, Plus, RefreshCw, Search, Unlink } from 'lucide-react';
import api, { errMsg, fdate, fdt, inr, uuid } from '../api';
import { useApp } from '../context';
import { Badge, Empty, ErrorBox, Modal, Pager, Spinner, Stat, ThreeMonthStrip, useFetch } from '../components/ui';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtMonth(ym) {
  if (!ym) return 'this month';
  const [y, m] = ym.split('-').map(Number);
  return `${MONTH_NAMES[(m || 1) - 1]} ${y}`;
}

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
        <Stat label={`Paid (${fmtMonth(d.currentMonth)})`} value={inr(d.thisMonthPaid)} accent="text-emerald-500" />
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
  const [q, setQ] = useState('');

  const items = data?.items ?? [];
  const term = q.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!term) return items;
    return items.filter(
      (s) =>
        s.inventoryCode.toLowerCase().includes(term) ||
        s.emails.some((e) => e.toLowerCase().includes(term)),
    );
  }, [items, term]);
  const eligible = visible.filter((s) => s.payable);
  const total = useMemo(() => items.filter((s) => sel.has(s.assignmentId)).reduce((t, s) => t + Math.round(Number(s.totalAmount ?? s.price) * 100), 0) / 100, [sel, items]);
  const toggle = (id) => setSel((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  if (loading) return <Spinner />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <h1 className="text-lg font-semibold sm:text-xl">My sets</h1>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              className="input !pl-8 sm:!w-60"
              placeholder="Search email or set no…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-start">
            <button className="btn-ghost !px-2.5 !py-1.5 text-xs sm:!px-3.5 sm:!py-2 sm:text-sm" disabled={!eligible.length} onClick={() => setSel(new Set(eligible.map((s) => s.assignmentId)))}>Select all eligible</button>
            <span className="text-xs sm:text-sm">Selected: <b>{inr(total)}</b></span>
            <button className="btn-primary !px-3 !py-1.5 text-xs sm:!px-3.5 sm:!py-2 sm:text-sm" disabled={!sel.size} onClick={() => setPay(true)}>Mark as paid…</button>
          </div>
        </div>
      </div>
      <div className="card overflow-hidden">
        {items.length === 0 ? <Empty title="No sets assigned yet" hint="Your admin will assign sets to you." /> : visible.length === 0 ? <Empty title="No matching email found" hint={`No set contains "${q}".`} /> : (
          <>
            {/* Mobile card list */}
            <div className="divide-y divide-slate-200 md:hidden dark:divide-slate-800">
              {visible.map((s) => {
                const matchedEmails = term ? s.emails.filter((e) => e.toLowerCase().includes(term)) : [];
                const isPaid = s.billingStatus === 'PAID';
                const isPendingVerify = s.billingStatus === 'PENDING_VERIFICATION';
                const rowTint = isPaid
                  ? 'bg-emerald-50/50 active:bg-emerald-50 dark:bg-emerald-500/5 dark:active:bg-emerald-500/15'
                  : 'bg-amber-50/50 active:bg-amber-50 dark:bg-amber-500/5 dark:active:bg-amber-500/15';
                return (
                  <div
                    key={s.assignmentId}
                    onClick={() => setCred(s)}
                    className={`cursor-pointer space-y-2 p-3.5 transition ${rowTint}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          className="h-4 w-4 shrink-0"
                          disabled={!s.payable}
                          checked={sel.has(s.assignmentId)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggle(s.assignmentId)}
                        />
                        <span className="whitespace-nowrap font-mono text-sm font-semibold text-indigo-600 dark:text-indigo-400">
                          {s.inventoryCode}
                        </span>
                        <span className="truncate text-xs text-slate-500">· {s.service}</span>
                      </div>
                      {isPaid ? (
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-300">
                          <span className="h-2 w-2 rounded-full bg-emerald-500" />Paid
                        </span>
                      ) : isPendingVerify ? (
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
                          <span className="h-2 w-2 rounded-full bg-amber-500" />Pending verify
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
                          <span className="h-2 w-2 rounded-full bg-amber-500" />Pending
                        </span>
                      )}
                    </div>

                    {matchedEmails.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {matchedEmails.slice(0, 3).map((em) => (
                          <span key={em} className="break-all rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                            {em}
                          </span>
                        ))}
                        {matchedEmails.length > 3 && <span className="text-[11px] text-slate-500">+{matchedEmails.length - 3} more</span>}
                      </div>
                    ) : (
                      <div className="truncate text-xs text-slate-500">
                        {s.emails.length} email(s) · {s.emails.join(', ')}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                      <div>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">{inr(s.totalAmount ?? s.price)}</span>
                        <span className="ml-1 text-slate-500">({s.emailCount ?? s.emails.length} × {inr(s.price)})</span>
                      </div>
                      <div className="text-slate-500">
                        Renewal: <span className="font-medium text-slate-700 dark:text-slate-300">{fdate(s.renewalDate)}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full">
                <thead><tr className="border-b border-slate-200 dark:border-slate-800"><th className="th" /><th className="th">Set</th><th className="th">Service</th><th className="th">Amount</th><th className="th">Renewal</th><th className="th">Status</th><th className="th" /></tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visible.map((s) => {
                    const matchedEmails = term ? s.emails.filter((e) => e.toLowerCase().includes(term)) : [];
                    const isPaid = s.billingStatus === 'PAID';
                    const isPendingVerify = s.billingStatus === 'PENDING_VERIFICATION';
                    const rowTint = isPaid
                      ? 'bg-emerald-50/50 hover:bg-emerald-50 dark:bg-emerald-500/5 dark:hover:bg-emerald-500/10'
                      : 'bg-amber-50/50 hover:bg-amber-50 dark:bg-amber-500/5 dark:hover:bg-amber-500/10';
                    return (
                    <tr key={s.assignmentId} className={`cursor-pointer transition ${rowTint}`} onClick={() => setCred(s)}>
                      <td className="td" onClick={(e) => e.stopPropagation()}><input type="checkbox" disabled={!s.payable} checked={sel.has(s.assignmentId)} onChange={() => toggle(s.assignmentId)} /></td>
                      <td className="td">
                        <div className="whitespace-nowrap font-mono font-semibold text-indigo-600 dark:text-indigo-400">{s.inventoryCode}</div>
                        {matchedEmails.length > 0 ? (
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {matchedEmails.slice(0, 3).map((em) => (
                              <span key={em} className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                                {em}
                              </span>
                            ))}
                            {matchedEmails.length > 3 && <span className="text-[11px] text-slate-500">+{matchedEmails.length - 3} more</span>}
                          </div>
                        ) : (
                          <div className="max-w-[18rem] truncate text-xs text-slate-500">{s.emails.length} email(s) · {s.emails.join(', ')}</div>
                        )}
                      </td>
                      <td className="td whitespace-nowrap">{s.service}</td>
                      <td className="td whitespace-nowrap">
                        <div className="font-medium">{inr(s.totalAmount ?? s.price)}</div>
                        <div className="text-[11px] text-slate-500">{s.emailCount ?? s.emails.length} × {inr(s.price)}</div>
                      </td>
                      <td className="td whitespace-nowrap">{fdate(s.renewalDate)}</td>
                      <td className="td whitespace-nowrap">
                        {isPaid ? (
                          <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-300">
                            <span className="h-2 w-2 rounded-full bg-emerald-500" />Paid
                          </span>
                        ) : isPendingVerify ? (
                          <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
                            <span className="h-2 w-2 rounded-full bg-amber-500" />Pending verify
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
                            <span className="h-2 w-2 rounded-full bg-amber-500" />Pending
                          </span>
                        )}
                      </td>
                      <td className="td whitespace-nowrap" onClick={(e) => e.stopPropagation()}><button className="btn-ghost !px-2.5 !py-1" onClick={() => setCred(s)}>Open set</button></td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      {pay && <PayModal total={total} ids={[...sel]} onClose={() => setPay(false)} onDone={() => { setPay(false); setSel(new Set()); toast('Payment submitted for admin verification'); reload(); }} />}
      {cred && <BuyerSetModal set={items.find((x) => x.assignmentId === cred.assignmentId) || cred} highlight={term} onClose={() => setCred(null)} onReload={reload} />}
    </div>
  );
}

function addDaysStr(dateStr, days) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function PayModal({ ids, total, onClose, onDone }) {
  const [paymentDate, setPaymentDate] = useState(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
  const [billingDays, setBillingDays] = useState('30');
  const keyRef = useRef(uuid()); // one idempotency key per modal session => double-click/retry safe
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault(); if (busy) return; setBusy(true); setErr('');
    try {
      await api.post('/me/payments', {
        assignmentIds: ids,
        paymentDate,
        billingDays: Number(billingDays) || 30,
        idempotencyKey: keyRef.current,
      });
      onDone();
    } catch (er) {
      const d = er.response?.data?.error?.details;
      setErr(Array.isArray(d) ? d.map((x) => x.message).join('; ') : errMsg(er));
      setBusy(false);
    }
  };
  return (
    <Modal title="Submit payment" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {err && <div className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{err}</div>}
        <p className="text-sm">Paying for <b>{ids.length}</b> set(s): <b>{inr(total)}</b>. Choose the start date for the month you are paying for.</p>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="label">From date (billing month)</label>
            <input className="input" type="date" required value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
          </div>
          <div>
            <label className="label">Days (default 30)</label>
            <input className="input" type="number" min="1" max="366" required value={billingDays} onChange={(e) => setBillingDays(e.target.value)} />
          </div>
        </div>
        <div className="text-xs text-slate-500">
          Period: <b>{fdate(paymentDate)}</b> – <b>{fdate(addDaysStr(paymentDate, Number(billingDays) || 30))}</b>
        </div>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Submitting…' : `Paid ${inr(total)}`}</button></div>
      </form>
    </Modal>
  );
}

function BuyerSetModal({ set, highlight = '', onClose, onReload }) {
  const { toast } = useApp();
  const [creds, setCreds] = useState(null);
  const [revealing, setRevealing] = useState(false);
  const [copied, setCopied] = useState(null);
  const [editingPrice, setEditingPrice] = useState(false);
  const [priceInput, setPriceInput] = useState('');
  const [addingEmails, setAddingEmails] = useState(false);
  const [addEmailsText, setAddEmailsText] = useState('');
  const [emailQuery, setEmailQuery] = useState(highlight || '');
  const [showPay, setShowPay] = useState(false);
  const [payDate, setPayDate] = useState(() => set.expectedStartDate || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
  const [payDays, setPayDays] = useState(() => String(set.billingDays || 30));
  const payKeyRef = useRef(uuid());
  const [busy, setBusy] = useState(false);

  const emailItems = set.items ?? set.emails.map((email) => ({ id: email, email, status: 'ACTIVE' }));
  const eq = emailQuery.trim().toLowerCase();
  const visibleEmails = eq ? emailItems.filter((x) => x.email.toLowerCase().includes(eq)) : emailItems;
  const totalPay = (Math.round(Number(set.price) * 100) * emailItems.length) / 100;

  const reveal = async () => {
    setRevealing(true);
    try {
      const { data } = await api.post(`/me/sets/${set.assignmentId}/credential`);
      setCreds(Object.fromEntries(data.items.map((x) => [x.email, x.credential])));
    } catch (e) { toast(errMsg(e), 'error'); } finally { setRevealing(false); }
  };

  const copy = (text, key) => {
    navigator.clipboard?.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
  };

  const emailAction = async (item, target) => {
    const label = target === 'REMOVED' ? 'Remove' : target === 'WIPED' ? 'Wipe' : 'Hold';
    setBusy(true);
    try {
      await api.post(`/me/sets/${set.assignmentId}/items/${item.id}/action`, { action: target });
      toast(`${item.email} moved to ${label} and removed from set`);
      setCreds(null);
      onReload();
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };

  const submitPay = async (e) => {
    e.preventDefault();
    const daysNum = Number(payDays);
    if (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 366) {
      toast('Enter valid days (1-366)', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.post('/me/payments', {
        assignmentIds: [set.assignmentId],
        paymentDate: payDate,
        billingDays: daysNum,
        idempotencyKey: payKeyRef.current,
      });
      payKeyRef.current = uuid();
      toast('Payment request sent to admin (pending verification)');
      setShowPay(false);
      onReload();
    } catch (er) {
      toast(errMsg(er), 'error');
    } finally {
      setBusy(false);
    }
  };

  const savePrice = async (e) => {
    e.preventDefault();
    if (!/^\d+(\.\d{1,2})?$/.test(priceInput.trim())) {
      toast('Enter a valid rate (e.g. 7 or 7.50)', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.patch(`/me/sets/${set.assignmentId}/price`, { price: priceInput.trim() });
      toast(`Rate updated to ${inr(priceInput.trim())}`);
      setEditingPrice(false);
      onReload();
    } catch (er) { toast(errMsg(er), 'error'); } finally { setBusy(false); }
  };

  const submitAddEmails = async (e) => {
    e.preventDefault();
    const parsed = String(addEmailsText || '').replace(/[\r\u2028\u2029]/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const i = l.indexOf(',');
      return i === -1 ? { email: l } : { email: l.slice(0, i).trim(), credential: l.slice(i + 1).trim() || undefined };
    });
    if (!parsed.length) return;
    const bad = parsed.find((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email));
    if (bad) { toast(`Invalid email: ${bad.email}`, 'error'); return; }
    setBusy(true);
    try {
      await api.post(`/me/sets/${set.assignmentId}/items`, { emails: parsed });
      toast(`Added ${parsed.length} email(s) to ${set.inventoryCode}`);
      setAddingEmails(false); setAddEmailsText(''); setCreds(null);
      onReload();
    } catch (er) {
      const d = er.response?.data?.error?.details;
      toast(Array.isArray(d) && typeof d[0] === 'string' ? `${errMsg(er)}: ${d.join(', ')}` : errMsg(er), 'error');
    } finally { setBusy(false); }
  };

  return (
    <Modal title={`${set.inventoryCode} · ${set.service}`} onClose={onClose} width="max-w-3xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-2.5 text-xs sm:gap-3 sm:p-3 sm:text-sm dark:bg-slate-800/60">
          <Badge value={set.status} />
          {editingPrice ? (
            <form onSubmit={savePrice} className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500">$</span>
              <input className="input !w-20 !py-1 text-xs" autoFocus inputMode="decimal" value={priceInput} onChange={(e) => setPriceInput(e.target.value)} />
              <button className="btn-primary !px-2 !py-1 text-xs" disabled={busy}>Save</button>
              <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setEditingPrice(false)}>Cancel</button>
            </form>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <b>{inr(set.price)}</b> <span className="text-xs text-slate-500">/ email</span>
              {!set.locked && (
                <button
                  type="button"
                  className="btn-ghost !px-1.5 !py-0.5 text-xs text-indigo-600 dark:text-indigo-400"
                  title="Change rate for this set"
                  onClick={() => { setPriceInput(String(set.price)); setEditingPrice(true); }}
                >
                  <Pencil className="h-3 w-3" />Edit rate
                </button>
              )}
            </span>
          )}
          <span>Renewal: <b>{fdate(set.renewalDate)}</b></span>
        </div>

        <ThreeMonthStrip months={set.lastThreeMonths} />

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Emails ({emailItems.length})</h4>
            <div className="flex flex-wrap items-center gap-1.5">
              {set.inventoryStatus === 'ASSIGNED' && (
                <button
                  className="btn-primary !px-2.5 !py-1 text-xs"
                  onClick={() => setAddingEmails((v) => !v)}
                >
                  <Plus className="h-3.5 w-3.5" />Add email
                </button>
              )}
              {emailItems.length > 0 && (
                <>
                  <button
                    className="btn-ghost !px-2.5 !py-1 text-xs"
                    onClick={() => copy(emailItems.map((x) => x.email).join('\n'), 'all')}
                  >
                    {copied === 'all' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied === 'all' ? 'Copied!' : 'Copy emails'}
                  </button>
                  {set.inventoryStatus === 'ASSIGNED' && (
                    <button className="btn-ghost !px-2.5 !py-1 text-xs" onClick={reveal} disabled={revealing}>
                      <Eye className="h-3.5 w-3.5" />{revealing ? 'Loading…' : creds ? 'Refresh passwords' : 'Show passwords'}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
          {addingEmails && (
            <form onSubmit={submitAddEmails} className="mb-2 space-y-2 rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 dark:border-indigo-500/30 dark:bg-indigo-950/30">
              <div className="text-xs font-medium">Add email(s) to <span className="font-mono">{set.inventoryCode}</span> — one per line (optional: email,password)</div>
              <textarea
                className="input font-mono text-xs"
                rows={3}
                autoFocus
                required
                placeholder={'new1@mail.com\nnew2@mail.com,password'}
                value={addEmailsText}
                onChange={(e) => setAddEmailsText(e.target.value)}
              />
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => { setAddingEmails(false); setAddEmailsText(''); }}>Cancel</button>
                <button className="btn-primary !py-1 text-xs" disabled={busy || !addEmailsText.trim()}>{busy ? 'Adding…' : 'Add to set'}</button>
              </div>
            </form>
          )}
          {emailItems.length > 0 && (
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                className="input !py-1.5 !pl-8 text-xs"
                placeholder="Search email in this set…"
                value={emailQuery}
                onChange={(e) => setEmailQuery(e.target.value)}
              />
            </div>
          )}
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {emailItems.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-500">No active emails in this set.</div>
            ) : visibleEmails.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-500">No email matching "{emailQuery}".</div>
            ) : visibleEmails.map((item, idx) => {
              const pw = creds?.[item.email];
              const full = pw ? `${item.email} | ${pw}` : item.email;
              const isMatch = Boolean(highlight && item.email.toLowerCase().includes(highlight));
              return (
                <div
                  key={item.id}
                  className={`flex flex-col gap-2 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between ${isMatch ? 'bg-indigo-50/80 dark:bg-indigo-500/15' : ''}`}
                >
                  <div className="min-w-0 flex-1 break-all leading-relaxed">
                    <span className="mr-1.5 text-xs text-slate-400">{idx + 1}.</span>
                    <span className="whitespace-pre-line font-mono text-xs text-slate-800 dark:text-slate-100">{item.email}</span>
                    {item.recentlyReplaced && (
                      <span className="ml-2 inline-block rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                        Replaced
                      </span>
                    )}
                    {creds && (
                      <span className="ml-2 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {pw || 'no password'}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1 sm:shrink-0">
                    <button className="btn-ghost !p-1.5" title="Copy" onClick={() => copy(full, item.id)}>
                      {copied === item.id ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                    {set.inventoryStatus === 'ASSIGNED' && (
                      <>
                        <button className="btn-ghost !px-2 !py-1 text-xs text-amber-600 dark:text-amber-400" disabled={busy} onClick={() => emailAction(item, 'HOLD')}>Hold</button>
                        <button className="btn-ghost !px-2 !py-1 text-xs text-slate-600 dark:text-slate-300" disabled={busy} onClick={() => emailAction(item, 'WIPED')}>Wipe</button>
                        <button className="btn-ghost !px-2 !py-1 text-xs text-rose-600 dark:text-rose-400" disabled={busy} onClick={() => emailAction(item, 'REMOVED')}>Remove</button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {set.inventoryStatus === 'ASSIGNED' && (
          <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Payment</div>
              {set.locked ? (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                  Pending admin verification
                </span>
              ) : !showPay ? (
                <button className="btn-primary !px-3 !py-1.5 text-xs" disabled={emailItems.length === 0} onClick={() => setShowPay(true)}>
                  <CreditCard className="h-3.5 w-3.5" />Pay {inr(totalPay)}
                </button>
              ) : null}
            </div>

            {set.locked && set.pendingPayment && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300">
                Request <b>{set.pendingPayment.paymentCode}</b> for <b>{inr(set.pendingPayment.amount)}</b> ({fdate(set.pendingPayment.paymentDate)} · {set.pendingPayment.billingDays} days) is <b>pending</b> until the admin verifies it.
              </div>
            )}

            {!set.locked && showPay && (
              <form onSubmit={submitPay} className="space-y-3 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                <div className="flex items-center justify-between rounded-md border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs dark:border-indigo-500/30 dark:bg-indigo-950/40">
                  <span className="text-slate-600 dark:text-slate-300">
                    Total pay: <b>{emailItems.length}</b> email{emailItems.length === 1 ? '' : 's'} × <b>{inr(set.price)}</b>
                  </span>
                  <span className="text-sm font-bold text-indigo-700 dark:text-indigo-300">{inr(totalPay)}</span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label className="label">From date</label>
                    <input className="input" type="date" required value={payDate} onChange={(e) => setPayDate(e.target.value)} />
                  </div>
                  <div>
                    <label className="label">To date</label>
                    <input
                      className="input"
                      type="date"
                      required
                      min={payDate}
                      value={addDaysStr(payDate, Number(payDays) || 30)}
                      onChange={(e) => {
                        const toVal = e.target.value;
                        if (!toVal || !payDate) return;
                        const diff = Math.round((new Date(`${toVal}T00:00:00Z`) - new Date(`${payDate}T00:00:00Z`)) / 86400000);
                        if (diff >= 1 && diff <= 366) setPayDays(String(diff));
                      }}
                    />
                  </div>
                  <div>
                    <label className="label">Days</label>
                    <input className="input" type="number" min="1" max="366" required value={payDays} onChange={(e) => setPayDays(e.target.value)} />
                  </div>
                </div>
                <div className="text-[11px] text-slate-500">
                  Paying for <b>{fmtMonth(payDate.slice(0, 7))}</b> ({fdate(payDate)} – {fdate(addDaysStr(payDate, Number(payDays) || 30))}) · change From date to pay for an earlier month (e.g. Nov).
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-slate-500">Sent to admin for verification</span>
                  <div className="flex gap-2">
                    <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setShowPay(false)}>Cancel</button>
                    <button className="btn-primary !py-1 text-xs" disabled={busy || emailItems.length === 0}>{busy ? 'Submitting…' : `Paid ${inr(totalPay)}`}</button>
                  </div>
                </div>
              </form>
            )}
          </div>
        )}

        {set.recentHistory?.length > 0 && (
          <div>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Recent history (last 72h)</h4>
            <ul className="space-y-1 text-xs text-slate-500">
              {set.recentHistory.slice(0, 10).map((m) => (
                <li key={m.id} className="flex justify-between gap-2">
                  <span><b>{m.type.replaceAll('_', ' ')}</b>{m.reason ? ` — ${m.reason}` : ''}</span>
                  <span className="shrink-0">{fdt(m.createdAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex justify-end"><button className="btn-ghost" onClick={onClose}>Close</button></div>
      </div>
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
      <div className="card overflow-hidden">
        {data.items.length === 0 ? <Empty title="No payments yet" /> : (
          <>
            {/* Mobile cards */}
            <div className="divide-y divide-slate-100 md:hidden dark:divide-slate-800">
              {data.items.map((p) => (
                <div key={p.id} className="space-y-1.5 p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">{p.paymentCode}</span>
                    <Badge value={p.status} />
                  </div>
                  <div className="text-slate-500">Sets: <span className="font-mono text-slate-700 dark:text-slate-200">{p.sets.map((s) => s.inventoryCode).join(', ')}</span></div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{inr(p.amount)}</span>
                    <span className="text-slate-400">{fdt(p.createdAt)}</span>
                  </div>
                  {p.rejectReason && <div className="rounded bg-rose-50 px-2 py-1 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{p.rejectReason}</div>}
                </div>
              ))}
            </div>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full">
                <thead><tr className="border-b border-slate-200 dark:border-slate-800"><th className="th">Payment</th><th className="th">Sets</th><th className="th">Amount</th><th className="th">Status</th><th className="th">Submitted</th></tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.items.map((p) => (
                    <tr key={p.id}><td className="td whitespace-nowrap font-mono">{p.paymentCode}</td><td className="td text-xs">{p.sets.map((s) => s.inventoryCode).join(', ')}</td><td className="td whitespace-nowrap">{inr(p.amount)}</td>
                      <td className="td"><Badge value={p.status} />{p.rejectReason && <div className="text-xs text-slate-500">{p.rejectReason}</div>}</td><td className="td whitespace-nowrap text-xs">{fdt(p.createdAt)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
    </div>
  );
}

export function BuyerNotifications() {
  const { toast } = useApp();
  const { data, loading, error, reload } = useFetch('/me/notifications');
  const tg = useFetch('/telegram/status');
  const [linkInfo, setLinkInfo] = useState(null);
  const [tgBusy, setTgBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState(null);

  const copyText = (text, key) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
  };

  const generateCode = async () => {
    setTgBusy(true);
    try {
      const { data: res } = await api.post('/telegram/link-code');
      setLinkInfo(res);
    } catch (er) {
      toast(errMsg(er), 'error');
    } finally {
      setTgBusy(false);
    }
  };

  const unlinkTg = async () => {
    if (!window.confirm('Disconnect Telegram notifications?')) return;
    setTgBusy(true);
    try {
      await api.delete('/telegram/link');
      setLinkInfo(null);
      toast('Telegram disconnected');
      tg.reload();
    } catch (er) {
      toast(errMsg(er), 'error');
    } finally {
      setTgBusy(false);
    }
  };

  if (loading) return <Spinner />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Notifications</h1>

      {/* Telegram Instant Alerts card */}
      <div className="card space-y-2.5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Bot className="h-4 w-4 text-indigo-500" />
            <span>Telegram Replacement Alerts</span>
          </div>
          <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={tg.reload} title="Refresh Telegram status">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        {tg.loading ? (
          <div className="text-xs text-slate-500">Checking Telegram connection…</div>
        ) : tg.data?.linked ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">● Connected</span>
              {' '}· You will automatically receive Telegram messages when an email is replaced (old email, new email & optional password).
            </div>
            <button type="button" className="btn-ghost !px-2.5 !py-1 text-xs text-rose-600 dark:text-rose-400" disabled={tgBusy} onClick={unlinkTg}>
              <Unlink className="h-3.5 w-3.5" />Unlink
            </button>
          </div>
        ) : (
          <div className="space-y-2 text-xs">
            <p className="text-slate-500">
              Connect Telegram to receive instant notifications whenever an email in your sets is replaced.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn-primary !py-1.5 text-xs" disabled={tgBusy} onClick={generateCode}>
                <Link2 className="h-3.5 w-3.5" />{tgBusy ? 'Generating…' : 'Connect Telegram'}
              </button>
              {linkInfo && (
                <button type="button" className="btn-ghost !py-1.5 text-xs" onClick={tg.reload}>
                  Check connection
                </button>
              )}
            </div>
            {linkInfo && (
              <div className="space-y-2 rounded-lg bg-indigo-50/70 p-2.5 dark:bg-indigo-950/30">
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  Send this command to {linkInfo.botUsername ? <b>@{linkInfo.botUsername}</b> : 'the MailStock Telegram bot'} (valid for 15 minutes):
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="rounded bg-white px-2.5 py-1 font-mono text-xs font-semibold text-indigo-700 dark:bg-slate-900 dark:text-indigo-300">
                    {linkInfo.command}
                  </code>
                  <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => copyText(linkInfo.command, 'tg-cmd')}>
                    {copiedKey === 'tg-cmd' ? <><Check className="h-3.5 w-3.5 text-emerald-500" />Copied</> : <><Copy className="h-3.5 w-3.5" />Copy</>}
                  </button>
                  {linkInfo.deepLink && (
                    <a href={linkInfo.deepLink} target="_blank" rel="noreferrer" className="btn-primary !px-2.5 !py-1 text-xs">
                      Open in Telegram <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="card divide-y divide-slate-100 dark:divide-slate-800">
        {data.items.length === 0 ? <Empty title="No notifications" /> : data.items.map((n) => {
          const isReplacement = n.title?.toLowerCase().includes('replaced');
          return (
            <div key={n.id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="text-sm font-medium">{n.title}</div>
                {isReplacement && (
                  <button
                    type="button"
                    className="btn-ghost shrink-0 !px-2 !py-0.5 text-[11px]"
                    onClick={() => copyText(n.body, n.id)}
                  >
                    {copiedKey === n.id ? <><Check className="h-3 w-3 text-emerald-500" />Copied</> : <><Copy className="h-3 w-3" />Copy details</>}
                  </button>
                )}
              </div>
              <div className={`mt-1 whitespace-pre-line ${isReplacement ? 'rounded-md bg-slate-50 p-2 font-mono text-xs text-slate-700 dark:bg-slate-800/60 dark:text-slate-200' : 'text-sm text-slate-500'}`}>
                {n.body}
              </div>
              <div className="mt-1 text-xs text-slate-400">{fdt(n.createdAt)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
