import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, ChevronRight, Copy, Download, Eye, KeyRound, ListPlus, MoreVertical, Pencil, Plus, Search, Settings2, Trash2, UserPlus, Users } from 'lucide-react';
import api, { downloadBuyerTxt, errMsg, fdate, fdt, inr as money } from '../api';
import { useApp } from '../context';
import { Badge, Empty, ErrorBox, Field, Modal, Pager, Spinner, ThreeMonthStrip, useFetch } from '../components/ui';

const STATUSES = ['', 'AVAILABLE', 'ASSIGNED', 'HOLD', 'WIPED', 'ISSUE'];
const normalizeLines = (t) => String(t || '').replace(/[\r\u2028\u2029]/g, '\n');
const parseLine = (l) => {
  const i = l.indexOf(',');
  return i === -1 ? { email: l.trim() } : { email: l.slice(0, i).trim(), credential: l.slice(i + 1).trim() || undefined };
};
/** Lines are emails (optional ",password"). A blank line starts a new set. */
const parseSets = (text) =>
  normalizeLines(text)
    .split(/\n\s*\n/)
    .map((blk) => ({ emails: blk.split('\n').map((l) => l.trim()).filter(Boolean).map(parseLine) }))
    .filter((x) => x.emails.length);

const apiErr = (e) => {
  const d = e.response?.data?.error?.details;
  if (!Array.isArray(d) || !d.length) return errMsg(e);
  if (typeof d[0] === 'string') return `${errMsg(e)}: ${d.join(', ')}`;
  return d.map((x) => `${x.path}: ${x.message}`).join('; ');
};

function SetStatusPill({ status, monthStatus }) {
  if (monthStatus === 'PAID') {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-300">
        <span className="h-2 w-2 rounded-full bg-emerald-500" />Paid
      </span>
    );
  }
  if (monthStatus === 'PENDING_VERIFICATION') {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
        <span className="h-2 w-2 rounded-full bg-amber-500" />Pending verify
      </span>
    );
  }
  if (monthStatus === 'PENDING') {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
        <span className="h-2 w-2 rounded-full bg-amber-500" />Pending
      </span>
    );
  }
  return <Badge value={status} />;
}

export default function AdminInventory() {
  const { toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedBuyer, setSelectedBuyer] = useState(null);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);
  const [ctxMenu, setCtxMenu] = useState(null); // { x, y, buyer }

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e) => e.key === 'Escape' && setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', onKey); };
  }, [ctxMenu]);

  useEffect(() => {
    const openSet = searchParams.get('openSet');
    if (openSet) {
      setModal({ type: 'detail', id: openSet });
      const next = new URLSearchParams(searchParams);
      next.delete('openSet');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const buyers = useFetch('/buyers', { limit: 100 });
  const showSetsTable = Boolean(selectedBuyer || q.trim() || status);
  const { data, loading, error, reload } = useFetch('/inventory', {
    page,
    status: status || undefined,
    q: q || undefined,
    buyerId: selectedBuyer?.id || undefined,
  });

  const refreshAll = () => { reload(); buyers.reload(); };
  const activeBuyerMeta = selectedBuyer
    ? buyers.data?.items?.find((x) => x.id === selectedBuyer.id) ?? selectedBuyer
    : null;

  const openBuyerMenu = (x, y, buyer) => {
    const safeX = typeof window !== 'undefined' ? Math.min(x, Math.max(12, window.innerWidth - 205)) : x;
    const safeY = typeof window !== 'undefined' ? Math.min(y, Math.max(12, window.innerHeight - 140)) : y;
    setCtxMenu({ x: safeX, y: safeY, buyer });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {selectedBuyer && (
            <button className="btn-ghost !px-2.5 !py-1.5 text-xs sm:text-sm" onClick={() => { setSelectedBuyer(null); setPage(1); setStatus(''); }}>
              <ArrowLeft className="h-4 w-4" />Buyers
            </button>
          )}
          <h1 className="text-lg font-semibold sm:text-xl">
            {selectedBuyer ? (selectedBuyer.buyerCode ? `${selectedBuyer.name} (${selectedBuyer.buyerCode})` : selectedBuyer.name) : 'Sets'}
          </h1>
          {activeBuyerMeta && activeBuyerMeta.totalEmails !== undefined && (
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              {activeBuyerMeta.totalEmails} total email{activeBuyerMeta.totalEmails === 1 ? '' : 's'}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <input
            className="input sm:!w-56"
            placeholder="Search set no., email, buyer"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
          />
          <div className="flex flex-wrap gap-1.5">
            {selectedBuyer && (
              <button
                className="btn-ghost !px-2.5 !py-1.5 text-xs sm:!px-3 sm:!py-2 sm:text-sm"
                onClick={() => downloadBuyerTxt(selectedBuyer).catch((e) => toast(errMsg(e), 'error'))}
                title="Download full buyer data as .txt"
              >
                <Download className="h-4 w-4" />.txt
              </button>
            )}
            <button className="btn-ghost !px-2.5 !py-1.5 text-xs sm:!px-3 sm:!py-2 sm:text-sm" onClick={() => setModal({ type: 'services' })}>
              <Settings2 className="h-4 w-4" />Services
            </button>
            <button className="btn-ghost !px-2.5 !py-1.5 text-xs sm:!px-3 sm:!py-2 sm:text-sm" onClick={() => setModal({ type: 'addBuyer' })}>
              <UserPlus className="h-4 w-4" />Add buyer
            </button>
            <button className="btn-ghost !px-2.5 !py-1.5 text-xs sm:!px-3 sm:!py-2 sm:text-sm" onClick={() => setModal({ type: 'bulk' })}>
              <ListPlus className="h-4 w-4" />Add list
            </button>
            <button className="btn-primary !px-2.5 !py-1.5 text-xs sm:!px-3.5 sm:!py-2 sm:text-sm" onClick={() => setModal({ type: 'add' })}>
              <Plus className="h-4 w-4" />Add set
            </button>
          </div>
        </div>
      </div>

      {showSetsTable && (
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {STATUSES.map((s) => (
            <button
              key={s || 'ALL'}
              onClick={() => { setStatus(s); setPage(1); }}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                status === s
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {s || 'ALL'}
            </button>
          ))}
        </div>
      )}

      {!showSetsTable ? (
        buyers.loading ? <Spinner /> : buyers.error ? <ErrorBox message={buyers.error} onRetry={buyers.reload} /> : (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">Tap a buyer to view their sets, then tap any set to inspect or manage its emails.</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {buyers.data.items.map((b) => (
                <div
                  key={b.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => { setSelectedBuyer({ id: b.id, name: b.name, buyerCode: b.buyerCode }); setPage(1); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedBuyer({ id: b.id, name: b.name, buyerCode: b.buyerCode }); setPage(1); } }}
                  onContextMenu={(e) => { e.preventDefault(); openBuyerMenu(e.clientX, e.clientY, b); }}
                  className="card flex cursor-pointer items-center justify-between gap-2 p-3.5 text-left transition hover:border-indigo-500/60 hover:bg-slate-50/70 sm:p-4 dark:hover:bg-slate-800/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 shrink-0 text-indigo-500" />
                      <span className="truncate font-semibold">{b.name}</span>
                    </div>
                    <div className="mt-1 truncate font-mono text-xs text-slate-500">{b.buyerCode} · @{b.username}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                        {b.activeSets} set{b.activeSets === 1 ? '' : 's'}
                      </span>
                      <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                        {b.totalEmails ?? 0} email{(b.totalEmails ?? 0) === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className="btn-ghost !px-2 !py-1 text-xs"
                      title="Download full buyer data (.txt)"
                      onClick={(e) => { e.stopPropagation(); downloadBuyerTxt(b).catch((er) => toast(errMsg(er), 'error')); }}
                    >
                      <Download className="h-3.5 w-3.5" />.txt
                    </button>
                    <button
                      type="button"
                      className="btn-ghost !p-1.5 text-slate-500"
                      title="More buyer actions"
                      aria-label="More buyer actions"
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        openBuyerMenu(rect.left, rect.bottom + 4, b);
                      }}
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                    <ChevronRight className="hidden h-5 w-5 text-slate-400 sm:block" />
                  </div>
                </div>
              ))}
            </div>
            {buyers.data.items.length === 0 && <Empty title="No buyers yet" hint="Tap Add buyer above to create your first buyer." />}
          </div>
        )
      ) : (
        <div className="card overflow-hidden">
          {loading ? <Spinner /> : error ? <div className="p-4"><ErrorBox message={error} onRetry={reload} /></div> : data.items.length === 0 ? <Empty title="No sets found" hint="Add a set, or use Add list for sets you already sold." /> : (
            <>
              {/* Mobile card list */}
              <div className="divide-y divide-slate-200 md:hidden dark:divide-slate-800">
                {data.items.map((i) => {
                  const mSt = i.currentMonthStatus;
                  const unitPrice = i.assignment?.price ?? i.sellingPrice;
                  const setTotal = (Math.round(Number(unitPrice) * 100) * i.emailCount) / 100;
                  const rowTint = mSt === 'PAID'
                    ? 'bg-emerald-50/50 active:bg-emerald-50 dark:bg-emerald-500/5 dark:active:bg-emerald-500/15'
                    : mSt === 'PENDING' || mSt === 'PENDING_VERIFICATION'
                      ? 'bg-amber-50/50 active:bg-amber-50 dark:bg-amber-500/5 dark:active:bg-amber-500/15'
                      : 'active:bg-slate-50 dark:active:bg-slate-800/50';
                  return (
                    <div
                      key={i.id}
                      onClick={() => setModal({ type: 'detail', id: i.id })}
                      className={`cursor-pointer space-y-2 p-3.5 transition ${rowTint}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="whitespace-nowrap font-mono text-sm font-semibold text-indigo-600 dark:text-indigo-400">
                            {i.inventoryCode}
                          </span>
                          <span className="truncate text-xs text-slate-500">· {i.service.name}</span>
                        </div>
                        <SetStatusPill status={i.status} monthStatus={mSt} />
                      </div>

                      {!selectedBuyer && i.assignment && (
                        <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                          Buyer: {i.assignment.buyerName} <span className="font-mono text-slate-400">({i.assignment.buyerCode})</span>
                        </div>
                      )}

                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                          <span>{i.emailCount} email(s)</span>
                          {i.itemCounts?.hold > 0 && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-300">{i.itemCounts.hold} hold</span>}
                          {i.itemCounts?.wiped > 0 && <span className="rounded bg-slate-500/15 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300">{i.itemCounts.wiped} wiped</span>}
                          {i.itemCounts?.removed > 0 && <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-600 dark:text-rose-300">{i.itemCounts.removed} removed</span>}
                        </div>
                        {i.emails.length > 0 && (
                          <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                            {i.emails.join(', ')}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                        <div>
                          <span className="font-semibold text-slate-800 dark:text-slate-100">{money(setTotal)}</span>
                          <span className="ml-1 text-slate-500">({i.emailCount} × {money(unitPrice)})</span>
                        </div>
                        <div className="text-slate-500">
                          Renewal: <span className="font-medium text-slate-700 dark:text-slate-300">{fdate(i.assignment?.renewalDate)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800">
                      <th className="th">Set</th>
                      <th className="th">Emails</th>
                      <th className="th">Service</th>
                      <th className="th">Total (Rate)</th>
                      <th className="th">Status</th>
                      {!selectedBuyer && <th className="th">Buyer</th>}
                      <th className="th">Renewal</th>
                      <th className="th" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.items.map((i) => {
                      const mSt = i.currentMonthStatus;
                      const rowTint = mSt === 'PAID'
                        ? 'bg-emerald-50/50 hover:bg-emerald-50 dark:bg-emerald-500/5 dark:hover:bg-emerald-500/10'
                        : mSt === 'PENDING' || mSt === 'PENDING_VERIFICATION'
                          ? 'bg-amber-50/50 hover:bg-amber-50 dark:bg-amber-500/5 dark:hover:bg-amber-500/10'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50';
                      return (
                        <tr key={i.id} className={`cursor-pointer transition ${rowTint}`} onClick={() => setModal({ type: 'detail', id: i.id })}>
                          <td className="td whitespace-nowrap font-mono font-medium text-indigo-600 dark:text-indigo-400">{i.inventoryCode}</td>
                          <td className="td text-xs">
                            <div className="flex flex-wrap items-center gap-1.5 font-medium">
                              <span>{i.emailCount} email(s)</span>
                              {i.itemCounts?.hold > 0 && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-300">{i.itemCounts.hold} hold</span>}
                              {i.itemCounts?.wiped > 0 && <span className="rounded bg-slate-500/15 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300">{i.itemCounts.wiped} wiped</span>}
                              {i.itemCounts?.removed > 0 && <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-600 dark:text-rose-300">{i.itemCounts.removed} removed</span>}
                            </div>
                            <div className="max-w-[16rem] truncate text-slate-500" title={i.emails.join(', ')}>{i.emails.join(', ')}</div>
                          </td>
                          <td className="td whitespace-nowrap">{i.service.name}</td>
                          <td className="td whitespace-nowrap">
                            <div className="font-medium">{money((Math.round(Number(i.assignment?.price ?? i.sellingPrice) * 100) * i.emailCount) / 100)}</div>
                            <div className="text-[11px] text-slate-500">{i.emailCount} × {money(i.assignment?.price ?? i.sellingPrice)}</div>
                          </td>
                          <td className="td whitespace-nowrap">
                            <SetStatusPill status={i.status} monthStatus={mSt} />
                          </td>
                          {!selectedBuyer && <td className="td whitespace-nowrap">{i.assignment ? `${i.assignment.buyerName} (${i.assignment.buyerCode})` : '—'}</td>}
                          <td className="td whitespace-nowrap">{fdate(i.assignment?.renewalDate)}</td>
                          <td className="td" onClick={(e) => e.stopPropagation()}>
                            <div className="flex gap-1.5">
                              {i.status === 'AVAILABLE' && <button className="btn-ghost !px-2.5 !py-1" onClick={() => setModal({ type: 'assign', item: i })}><UserPlus className="h-3.5 w-3.5" />Assign</button>}
                              <button className="btn-ghost !px-2.5 !py-1" onClick={() => setModal({ type: 'detail', id: i.id })} title="Open set details"><Eye className="h-3.5 w-3.5" /></button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
            </>
          )}
        </div>
      )}

      {ctxMenu && (
        <div
          style={{ top: ctxMenu.y, left: ctxMenu.x }}
          className="fixed z-50 min-w-[190px] rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            onClick={() => { const b = ctxMenu.buyer; setCtxMenu(null); downloadBuyerTxt(b).catch((e) => toast(errMsg(e), 'error')); }}
          >
            <Download className="h-3.5 w-3.5 text-emerald-500" />Download .txt
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            onClick={() => { setModal({ type: 'resetPassword', buyer: ctxMenu.buyer }); setCtxMenu(null); }}
          >
            <KeyRound className="h-3.5 w-3.5 text-indigo-500" />Reset password
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
            onClick={() => { setModal({ type: 'deleteBuyer', buyer: ctxMenu.buyer }); setCtxMenu(null); }}
          >
            <Trash2 className="h-3.5 w-3.5" />Delete buyer ({ctxMenu.buyer.name})
          </button>
        </div>
      )}
      {modal?.type === 'resetPassword' && (
        <ResetBuyerPasswordModal
          buyer={modal.buyer}
          onClose={() => setModal(null)}
          onDone={() => {
            toast(`Password updated for ${modal.buyer.name} (@${modal.buyer.username})`);
            setModal(null);
          }}
        />
      )}
      {modal?.type === 'deleteBuyer' && (
        <DeleteBuyerModal
          buyer={modal.buyer}
          onClose={() => setModal(null)}
          onDone={() => {
            toast(`Deleted ${modal.buyer.name} (${modal.buyer.buyerCode})`);
            if (selectedBuyer?.id === modal.buyer.id) setSelectedBuyer(null);
            setModal(null);
            refreshAll();
          }}
        />
      )}
      {modal?.type === 'detail' && <SetDetail id={modal.id} onClose={() => setModal(null)} onChanged={refreshAll} onAssign={(item) => setModal({ type: 'assign', item })} />}
      {modal?.type === 'addBuyer' && <QuickAddBuyer onClose={() => setModal(null)} onDone={(b) => { toast(`Created ${b.name} (${b.buyerCode})`); setModal(null); refreshAll(); }} />}
      {modal?.type === 'services' && <Services onClose={() => setModal(null)} />}
      {modal?.type === 'bulk' && <BulkAdd defaultBuyerId={selectedBuyer && selectedBuyer.id !== 'unassigned' ? selectedBuyer.id : ''} onClose={() => setModal(null)} onDone={(r) => { toast(`Created ${r.setCodes.join(', ')}`); setModal(null); refreshAll(); }} />}
      {modal?.type === 'add' && <AddItem defaultBuyerId={selectedBuyer && selectedBuyer.id !== 'unassigned' ? selectedBuyer.id : ''} onClose={() => setModal(null)} onDone={(i) => { toast(`Created ${i.inventoryCode}`); setModal(null); refreshAll(); }} />}
      {modal?.type === 'assign' && <Assign item={modal.item} onClose={() => setModal(null)} onDone={() => { toast('Assigned to buyer'); setModal(null); refreshAll(); }} />}
    </div>
  );
}

function AddItem({ defaultBuyerId = '', onClose, onDone }) {
  const services = useFetch('/services');
  const buyers = useFetch('/buyers', { limit: 100 });
  const [f, setF] = useState({ buyerId: defaultBuyerId, serviceId: '', text: '', purchaseDate: new Date().toISOString().slice(0, 10), sellingPrice: '7', remarks: '' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const emails = normalizeLines(f.text).split('\n').map((l) => l.trim()).filter(Boolean).map(parseLine);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    const body = {
      serviceId: f.serviceId, emails, purchaseDate: f.purchaseDate,
      sellingPrice: f.sellingPrice || undefined, remarks: f.remarks || undefined,
      buyerId: f.buyerId || undefined,
    };
    try { const { data } = await api.post('/inventory', body); onDone(data); } catch (er) { setErr(apiErr(er)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add a set (set number is automatic)" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {err && <div className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{err}</div>}
        <Field label="Buyer">
          <select className="input" required value={f.buyerId} onChange={set('buyerId')}>
            <option value="">Select buyer…</option>
            {buyers.data?.items.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.buyerCode})</option>)}
          </select>
        </Field>
        <Field label="Service">
          <select className="input" required value={f.serviceId} onChange={set('serviceId')}>
            <option value="">Select…</option>{services.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name} · {money(s.defaultPrice)} / {s.billingPeriodDays}d</option>)}
          </select>
        </Field>
        <Field label={`Emails in this set — one per line, optional password after a comma (${emails.length} found)`}>
          <textarea className="input font-mono text-xs sm:text-sm" rows={6} required placeholder={'one@mail.com\ntwo@mail.com,password'} value={f.text} onChange={set('text')} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Purchase date"><input className="input" type="date" required value={f.purchaseDate} onChange={set('purchaseDate')} /></Field>
          <Field label="Rate per email ($ — default 7)"><input className="input" inputMode="decimal" value={f.sellingPrice} onChange={set('sellingPrice')} /></Field>
        </div>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !emails.length}>{busy ? 'Adding…' : 'Create set'}</button></div>
      </form>
    </Modal>
  );
}

function Assign({ item, onClose, onDone }) {
  const buyers = useFetch('/buyers', { limit: 100 });
  const [buyerId, setBuyerId] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api.post(`/inventory/${item.id}/assign`, { buyerId }); onDone(); } catch (er) { setErr(apiErr(er)); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Assign ${item.inventoryCode}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {err && <div className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40">{err}</div>}
        <p className="text-sm text-slate-500">{item.service.name} · {money(item.sellingPrice)} per email every {item.service.billingPeriodDays} days ({item.emailCount} email(s) in this set). First renewal date = today + billing period (IST).</p>
        {buyers.loading ? <Spinner /> : buyers.data?.items.length === 0 ? <Empty title="No buyers yet" hint="Create a buyer first." /> : (
          <Field label="Buyer"><select className="input" required value={buyerId} onChange={(e) => setBuyerId(e.target.value)}><option value="">Select…</option>{buyers.data?.items.map((b) => <option key={b.id} value={b.id}>{b.buyerCode} · {b.name}</option>)}</select></Field>
        )}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !buyerId}>{busy ? 'Assigning…' : 'Assign'}</button></div>
      </form>
    </Modal>
  );
}

function SetDetail({ id, onClose, onChanged, onAssign }) {
  const { toast } = useApp();
  const { data: set, loading, error, reload } = useFetch(`/inventory/${id}`);
  const [creds, setCreds] = useState(null);
  const [revealing, setRevealing] = useState(false);
  const [copied, setCopied] = useState(null);
  const [reason, setReason] = useState('');
  const [pendingAction, setPendingAction] = useState(null);
  const [replacing, setReplacing] = useState(null);
  const [replaceInput, setReplaceInput] = useState('');
  const [replacePass, setReplacePass] = useState('');
  const [editingPrice, setEditingPrice] = useState(false);
  const [priceInput, setPriceInput] = useState('');
  const [addingEmails, setAddingEmails] = useState(false);
  const [addEmailsText, setAddEmailsText] = useState('');
  const [emailQuery, setEmailQuery] = useState('');
  const [busyMonth, setBusyMonth] = useState(null);
  const [busy, setBusy] = useState(false);

  const reveal = async () => {
    setRevealing(true);
    try {
      const { data } = await api.post(`/inventory/${id}/credential`);
      setCreds(Object.fromEntries(data.items.map((x) => [x.email, x.credential])));
    } catch (e) { toast(errMsg(e), 'error'); } finally { setRevealing(false); }
  };

  const copy = (text, key) => {
    navigator.clipboard?.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
  };

  const runAction = async () => {
    setBusy(true);
    try {
      if (pendingAction === 'REMOVE') {
        await api.delete(`/inventory/${id}`, { data: { reason: reason || undefined } });
        toast(`${set.inventoryCode} removed`);
        onChanged();
        onClose();
        return;
      }
      await api.post(`/inventory/${id}/status`, { status: pendingAction, reason: reason || undefined });
      toast(`${set.inventoryCode} moved to ${pendingAction}`);
      setPendingAction(null); setReason(''); setCreds(null);
      reload(); onChanged();
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };

  const setEmailStatus = async (item, target) => {
    if (target === 'WIPED' && !window.confirm(`Wipe ${item.email}? Its stored password will be erased.`)) return;
    setBusy(true);
    try {
      await api.post(`/inventory/${id}/items/${item.id}/status`, { status: target });
      toast(target === 'ACTIVE' ? `Restored ${item.email} back to ${set.inventoryCode}` : `${item.email} moved to ${target}`);
      setCreds(null);
      reload(); onChanged();
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };

  const submitReplace = async (e) => {
    e.preventDefault();
    const parsed = parseLine(replaceInput);
    const credential = replacePass.trim() || parsed.credential || undefined;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parsed.email)) {
      toast('Enter a valid email address', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.post(`/inventory/${id}/items/${replacing.id}/replace`, { email: parsed.email, credential });
      toast(`Replaced ${replacing.email} with ${parsed.email} in ${set.inventoryCode}`);
      setReplacing(null); setReplaceInput(''); setReplacePass(''); setCreds(null);
      reload(); onChanged();
    } catch (er) { toast(apiErr(er), 'error'); } finally { setBusy(false); }
  };

  const savePrice = async (e) => {
    e.preventDefault();
    if (!/^\d+(\.\d{1,2})?$/.test(priceInput.trim())) {
      toast('Enter a valid rate (e.g. 7 or 7.50)', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.patch(`/inventory/${id}/price`, { price: priceInput.trim() });
      toast(`Rate updated to ${money(priceInput.trim())}`);
      setEditingPrice(false);
      reload(); onChanged();
    } catch (er) { toast(apiErr(er), 'error'); } finally { setBusy(false); }
  };

  const submitAddEmails = async (e) => {
    e.preventDefault();
    const parsed = normalizeLines(addEmailsText).split('\n').map((l) => l.trim()).filter(Boolean).map(parseLine);
    if (!parsed.length) return;
    const bad = parsed.find((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email));
    if (bad) { toast(`Invalid email: ${bad.email}`, 'error'); return; }
    setBusy(true);
    try {
      await api.post(`/inventory/${id}/items`, { emails: parsed });
      toast(`Added ${parsed.length} email(s) to ${set.inventoryCode}`);
      setAddingEmails(false); setAddEmailsText(''); setCreds(null);
      reload(); onChanged();
    } catch (er) { toast(apiErr(er), 'error'); } finally { setBusy(false); }
  };

  const changeMonthStatus = async (m, targetStatus, dates) => {
    setBusyMonth(m.month);
    try {
      await api.post(`/inventory/${id}/months/${m.month}/status`, {
        status: targetStatus,
        ...(dates?.fromDate ? { fromDate: dates.fromDate, toDate: dates.toDate } : {}),
      });
      toast(`${m.label} updated to ${targetStatus}`);
      reload(); onChanged();
    } catch (er) {
      toast(apiErr(er), 'error');
    } finally {
      setBusyMonth(null);
    }
  };

  const activeItems = set?.items?.filter((x) => (x.status || 'ACTIVE') === 'ACTIVE') ?? [];
  const eq = emailQuery.trim().toLowerCase();
  const visibleItems = eq ? activeItems.filter((x) => x.email.toLowerCase().includes(eq)) : activeItems;

  return (
    <Modal title={set ? `${set.inventoryCode} · ${set.service.name}` : 'Set details'} onClose={onClose} width="max-w-3xl">
      {loading ? <Spinner /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-2.5 text-xs sm:p-3 sm:text-sm dark:bg-slate-800/60">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <Badge value={set.status} />
              {editingPrice ? (
                <form onSubmit={savePrice} className="flex items-center gap-1.5">
                  <span className="text-xs text-slate-500">$</span>
                  <input className="input !w-20 !py-1 text-xs" autoFocus inputMode="decimal" value={priceInput} onChange={(e) => setPriceInput(e.target.value)} />
                  <button className="btn-primary !px-2 !py-1 text-xs" disabled={busy}>Save</button>
                  <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setEditingPrice(false)}>Cancel</button>
                </form>
              ) : (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <b>{money(set.assignment?.price ?? set.sellingPrice)}</b> / email
                  <span className="text-xs text-slate-500">
                    ({activeItems.length} × {money(set.assignment?.price ?? set.sellingPrice)} = <b>{money((Math.round(Number(set.assignment?.price ?? set.sellingPrice) * 100) * activeItems.length) / 100)}</b>)
                  </span>
                  <button
                    type="button"
                    className="btn-ghost !px-1.5 !py-0.5 text-xs text-indigo-600 dark:text-indigo-400"
                    title="Change rate for this set"
                    onClick={() => { setPriceInput(String(set.assignment?.price ?? set.sellingPrice)); setEditingPrice(true); }}
                  >
                    <Pencil className="h-3 w-3" />Edit rate
                  </button>
                </span>
              )}
              {set.assignment && (
                <span className="text-xs sm:text-sm">
                  Buyer: <b>{set.assignment.buyerCode}</b> ({set.assignment.buyerName}) · Renews <b>{fdate(set.assignment.renewalDate)}</b>
                </span>
              )}
            </div>
            {set.status === 'AVAILABLE' && <button className="btn-primary !px-2.5 !py-1 text-xs" onClick={() => onAssign(set)}><UserPlus className="h-3.5 w-3.5" />Assign</button>}
          </div>

          <ThreeMonthStrip months={set.lastThreeMonths} editable busyMonth={busyMonth} onChangeMonth={changeMonthStatus} />

          <div>
            <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Active emails in this set ({activeItems.length})</h4>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  className="btn-primary !px-2.5 !py-1 text-xs"
                  onClick={() => setAddingEmails((v) => !v)}
                >
                  <Plus className="h-3.5 w-3.5" />Add email
                </button>
                {activeItems.length > 0 && (
                  <>
                    <button
                      className="btn-ghost !px-2.5 !py-1 text-xs"
                      onClick={() => copy(activeItems.map((x) => x.email).join('\n'), 'all')}
                    >
                      {copied === 'all' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                      {copied === 'all' ? 'Copied!' : 'Copy emails'}
                    </button>
                    {set.status !== 'WIPED' && (
                      <button className="btn-ghost !px-2.5 !py-1 text-xs" onClick={reveal} disabled={revealing}>
                        <Eye className="h-3.5 w-3.5" />{revealing ? 'Decrypting…' : creds ? 'Refresh passwords' : 'Reveal passwords'}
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
            {activeItems.length > 0 && (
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

            {replacing && (
              <form onSubmit={submitReplace} className="mb-2 space-y-2 rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 dark:border-indigo-500/30 dark:bg-indigo-950/30">
                <div className="break-all text-xs font-medium">
                  Replace <span className="font-mono">{replacing.email}</span> in <span className="font-mono">{set.inventoryCode}</span>
                  <span className="ml-1 text-[11px] font-normal text-slate-500">(buyer notified with old email, new email &amp; optional password)</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    className="input font-mono text-xs"
                    autoFocus
                    required
                    placeholder="New email (e.g. new@domain.com)"
                    value={replaceInput}
                    onChange={(e) => setReplaceInput(e.target.value)}
                  />
                  <input
                    className="input font-mono text-xs"
                    placeholder="Password (optional)"
                    value={replacePass}
                    onChange={(e) => setReplacePass(e.target.value)}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => { setReplacing(null); setReplaceInput(''); setReplacePass(''); }}>Cancel</button>
                  <button className="btn-primary !py-1 text-xs" disabled={busy || !replaceInput.trim()}>{busy ? 'Replacing…' : 'Confirm replace'}</button>
                </div>
              </form>
            )}

            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {activeItems.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-slate-500">No active emails left in this set.</div>
              ) : visibleItems.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-slate-500">No email matching "{emailQuery}".</div>
              ) : visibleItems.map((item, idx) => {
                const pw = creds?.[item.email];
                const full = pw ? `${item.email} | ${pw}` : item.email;
                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-2 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 break-all leading-relaxed">
                      <span className="mr-1.5 text-xs text-slate-400">{idx + 1}.</span>
                      <span className="whitespace-pre-line font-mono text-xs text-slate-800 dark:text-slate-100">
                        {item.email}
                      </span>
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
                      <button className="btn-ghost !px-2 !py-1 text-xs text-indigo-600 dark:text-indigo-400" disabled={busy} onClick={() => { setReplacing(item); setReplaceInput(''); }}>Replace</button>
                      <button className="btn-ghost !px-2 !py-1 text-xs text-amber-600 dark:text-amber-400" disabled={busy} onClick={() => setEmailStatus(item, 'HOLD')}>Hold</button>
                      <button className="btn-ghost !px-2 !py-1 text-xs text-slate-600 dark:text-slate-300" disabled={busy} onClick={() => setEmailStatus(item, 'WIPED')}>Wipe</button>
                      <button className="btn-ghost !px-2 !py-1 text-xs text-rose-600 dark:text-rose-400" disabled={busy} onClick={() => setEmailStatus(item, 'REMOVED')}>Remove</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Danger zone</div>
              <button className="btn-danger !px-2.5 !py-1.5 text-xs" disabled={busy} onClick={() => setPendingAction('REMOVE')}>
                <Trash2 className="h-4 w-4" />Delete set
              </button>
            </div>
            {pendingAction === 'REMOVE' && (
              <div className="mt-2 space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/70">
                <div className="text-xs font-medium">Delete {set.inventoryCode} permanently from active stock?</div>
                <input className="input" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
                <div className="flex justify-end gap-2">
                  <button className="btn-ghost !py-1" onClick={() => { setPendingAction(null); setReason(''); }}>Cancel</button>
                  <button className="btn-danger !py-1" disabled={busy} onClick={runAction}>
                    {busy ? 'Deleting…' : 'Confirm delete'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {set.movements?.length > 0 && (
            <div>
              <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Recent movement history (last 24h)</h4>
              <ul className="space-y-1.5 text-xs text-slate-500">
                {set.movements.slice(0, 8).map((m) => (
                  <li key={m.id} className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-2">
                    <span className="break-all"><b>{m.type.replaceAll('_', ' ')}</b>{m.reason ? ` — ${m.reason}` : ''}</span>
                    <span className="shrink-0 text-[11px] text-slate-400">{fdt(m.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function BulkAdd({ defaultBuyerId = '', onClose, onDone }) {
  const buyers = useFetch('/buyers', { limit: 100 });
  const services = useFetch('/services');
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ buyerId: defaultBuyerId, serviceId: '', text: '', assignedDate: today, price: '7', alreadyPaid: true });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const sets = parseSets(f.text);
  const items = sets;
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const { data } = await api.post('/inventory/bulk-assign', {
        buyerId: f.buyerId, serviceId: f.serviceId, sets, assignedDate: f.assignedDate,
        price: f.price || undefined, alreadyPaid: f.alreadyPaid,
      });
      onDone(data);
    } catch (er) { setErr(apiErr(er)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add existing sales to a buyer" onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-3">
        {err && <div className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40">{err}</div>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Buyer"><select className="input" required value={f.buyerId} onChange={set('buyerId')}><option value="">Select…</option>{buyers.data?.items.map((b) => <option key={b.id} value={b.id}>{b.buyerCode} · {b.name}</option>)}</select></Field>
          <Field label="Service"><select className="input" required value={f.serviceId} onChange={set('serviceId')}><option value="">Select…</option>{services.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name} · {money(s.defaultPrice)}/{s.billingPeriodDays}d</option>)}</select></Field>
        </div>
        <Field label={`Emails — one per line (optional: email,password). Leave a BLANK LINE between sets. ${sets.length} set(s), ${sets.reduce((n, x) => n + x.emails.length, 0)} email(s) found`}>
          <textarea className="input font-mono text-xs sm:text-sm" rows={7} required placeholder={'a1@mail.com\na2@mail.com\n\nb1@mail.com\nb2@mail.com   <- second set'} value={f.text} onChange={set('text')} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Date sold / assigned"><input className="input" type="date" required value={f.assignedDate} onChange={set('assignedDate')} /></Field>
          <Field label="Rate per email ($ — default 7)"><input className="input" inputMode="decimal" value={f.price} onChange={set('price')} /></Field>
        </div>
        <label className="flex items-start gap-2 text-xs sm:text-sm"><input className="mt-0.5" type="checkbox" checked={f.alreadyPaid} onChange={(e) => setF({ ...f, alreadyPaid: e.target.checked })} /><span>Already paid (record as received on the sold date; next renewal = sold date + billing period)</span></label>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !items.length}>{busy ? 'Saving…' : `Create ${sets.length} set(s)`}</button></div>
      </form>
    </Modal>
  );
}

function Services({ onClose }) {
  const { toast } = useApp();
  const { data, loading, reload } = useFetch('/services');
  const [f, setF] = useState({ name: '', defaultPrice: '7', billingPeriodDays: '30' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api.post('/services', { ...f, billingPeriodDays: Number(f.billingPeriodDays) }); toast('Service added'); setF({ name: '', defaultPrice: '', billingPeriodDays: '30' }); reload(); }
    catch (er) { setErr(apiErr(er)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Services & pricing" onClose={onClose}>
      {loading ? <Spinner /> : data.items.length === 0 ? <Empty title="No services yet" hint="Add one below (e.g. Gmail, price, 30 days)." /> : (
        <ul className="mb-4 divide-y divide-slate-100 text-sm dark:divide-slate-800">{data.items.map((s) => <li key={s.id} className="flex justify-between py-2"><span>{s.name}</span><span className="text-slate-500">{money(s.defaultPrice)} / {s.billingPeriodDays} days</span></li>)}</ul>
      )}
      <form onSubmit={submit} className="space-y-3">
        {err && <div className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40">{err}</div>}
        <Field label="Service name"><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Price ($)"><input className="input" required inputMode="decimal" value={f.defaultPrice} onChange={(e) => setF({ ...f, defaultPrice: e.target.value })} /></Field>
          <Field label="Billing period (days)"><input className="input" required type="number" min="1" value={f.billingPeriodDays} onChange={(e) => setF({ ...f, billingPeriodDays: e.target.value })} /></Field>
        </div>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add service'}</button></div>
      </form>
    </Modal>
  );
}

function QuickAddBuyer({ onClose, onDone }) {
  const [f, setF] = useState({ name: '', username: '', password: '', phone: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const genPass = () => {
    const rand = Math.random().toString(36).slice(2, 8);
    setF((prev) => ({ ...prev, password: `Buyer@${rand}9` }));
  };
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const { data } = await api.post('/buyers', { ...f, phone: f.phone || undefined });
      onDone(data);
    } catch (er) {
      setErr(apiErr(er));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Add buyer" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {err && <div className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{err}</div>}
        <Field label="Buyer name"><input className="input" required value={f.name} onChange={set('name')} placeholder="e.g. John" /></Field>
        <Field label="Username (for buyer login)"><input className="input" required value={f.username} onChange={set('username')} placeholder="e.g. john" /></Field>
        <Field label="Password">
          <div className="flex gap-2">
            <input className="input" type="text" required value={f.password} onChange={set('password')} />
            <button type="button" className="btn-ghost shrink-0 text-xs" onClick={genPass}>Generate</button>
          </div>
        </Field>
        <Field label="Phone (optional)"><input className="input" value={f.phone} onChange={set('phone')} /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create buyer'}</button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteBuyerModal({ buyer, onClose, onDone }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const confirmDelete = async () => {
    setBusy(true);
    try {
      await api.delete(`/buyers/${buyer.id}`);
      onDone();
    } catch (er) {
      toast(apiErr(er), 'error');
      setBusy(false);
    }
  };
  return (
    <Modal title={`Delete buyer · ${buyer.name}`} onClose={onClose}>
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">
        Delete <b>{buyer.name}</b> ({buyer.buyerCode})? Their login will be disabled and their sets soft-deleted while retaining payment and audit history.
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-danger" disabled={busy} onClick={confirmDelete}>
          {busy ? 'Deleting…' : 'Delete buyer'}
        </button>
      </div>
    </Modal>
  );
}

function ResetBuyerPasswordModal({ buyer, onClose, onDone }) {
  const { toast } = useApp();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!password) return;
    setBusy(true);
    try {
      await api.post(`/buyers/${buyer.id}/reset-password`, { password });
      onDone();
    } catch (er) {
      toast(apiErr(er), 'error');
      setBusy(false);
    }
  };
  return (
    <Modal title={`Reset password · ${buyer.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-xs text-slate-500">
          Set a new password for <b>{buyer.name}</b> (<span className="font-mono">@{buyer.username}</span> · {buyer.buyerCode}).
        </p>
        <Field label="New password">
          <div className="flex gap-2">
            <input className="input" type="text" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter new password" />
            <button type="button" className="btn-ghost shrink-0 text-xs" onClick={() => setPassword(`Pass@${Math.random().toString(36).slice(2, 7)}9`)}>Generate</button>
          </div>
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || !password}>{busy ? 'Saving…' : 'Update password'}</button>
        </div>
      </form>
    </Modal>
  );
}
