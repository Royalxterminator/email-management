import { useEffect, useState } from 'react';
import { Download, KeyRound, Plus, Trash2 } from 'lucide-react';
import api, { downloadBuyerTxt, errMsg, fdate } from '../api';
import { useApp } from '../context';
import { Badge, Empty, ErrorBox, Field, Modal, Pager, Spinner, useFetch } from '../components/ui';

export default function AdminBuyers() {
  const { toast } = useApp();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState(null); // { x, y, buyer }
  const [delBuyer, setDelBuyer] = useState(null);
  const [delBusy, setDelBusy] = useState(false);
  const [resetBuyer, setResetBuyer] = useState(null);
  const [newPass, setNewPass] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const { data, loading, error, reload } = useFetch('/buyers', { page, q: q || undefined });

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e) => e.key === 'Escape' && setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', onKey); };
  }, [ctxMenu]);

  const confirmDelete = async () => {
    if (!delBuyer) return;
    setDelBusy(true);
    try {
      await api.delete(`/buyers/${delBuyer.id}`);
      toast(`Deleted ${delBuyer.name} (${delBuyer.buyerCode})`);
      setDelBuyer(null);
      reload();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setDelBusy(false);
    }
  };

  const submitReset = async (e) => {
    e.preventDefault();
    if (!resetBuyer || !newPass) return;
    setResetBusy(true);
    try {
      await api.post(`/buyers/${resetBuyer.id}/reset-password`, { password: newPass });
      toast(`Password updated for ${resetBuyer.name} (@${resetBuyer.username})`);
      setResetBuyer(null);
      setNewPass('');
    } catch (er) {
      toast(errMsg(er), 'error');
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Buyers</h1>
        <div className="flex gap-2">
          <input className="input !w-56" placeholder="Search code, name, username" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <button className="btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />New buyer</button>
        </div>
      </div>
      <div className="card overflow-x-auto">
        {loading ? <Spinner /> : error ? <div className="p-4"><ErrorBox message={error} onRetry={reload} /></div> : data.items.length === 0 ? <Empty title="No buyers found" hint="Create the first buyer account." /> : (
          <>
            <table className="w-full">
              <thead><tr className="border-b border-slate-200 dark:border-slate-800"><th className="th">ID</th><th className="th">Name</th><th className="th">Username</th><th className="th">Active sets</th><th className="th">Total emails</th><th className="th">Status</th><th className="th">Created</th><th className="th" /></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.items.map((b) => (
                  <tr
                    key={b.id}
                    onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, buyer: b }); }}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    title="Right-click for options"
                  ><td className="td font-mono">{b.buyerCode}</td><td className="td font-medium">{b.name}</td><td className="td">{b.username}</td><td className="td">{b.activeSets}</td><td className="td font-medium">{b.totalEmails ?? 0}</td>
                    <td className="td"><Badge value={b.isActive ? 'ACTIVE' : 'REJECTED'} /></td><td className="td">{fdate(b.createdAt)}</td>
                    <td className="td text-right">
                      <button
                        className="btn-ghost !px-2 !py-1 text-xs"
                        onClick={() => downloadBuyerTxt(b).catch((e) => toast(errMsg(e), 'error'))}
                        title="Download full buyer backup (.txt)"
                      >
                        <Download className="h-3.5 w-3.5" />.txt
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      {ctxMenu && (
        <div
          style={{ top: ctxMenu.y, left: ctxMenu.x }}
          className="fixed z-50 min-w-[180px] rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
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
            onClick={() => { setResetBuyer(ctxMenu.buyer); setNewPass(''); setCtxMenu(null); }}
          >
            <KeyRound className="h-3.5 w-3.5 text-indigo-500" />Reset password
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
            onClick={() => { setDelBuyer(ctxMenu.buyer); setCtxMenu(null); }}
          >
            <Trash2 className="h-3.5 w-3.5" />Delete buyer ({ctxMenu.buyer.name})
          </button>
        </div>
      )}
      {resetBuyer && (
        <Modal title={`Reset password · ${resetBuyer.name}`} onClose={() => setResetBuyer(null)}>
          <form onSubmit={submitReset} className="space-y-3">
            <p className="text-xs text-slate-500">
              Set a new password for <b>{resetBuyer.name}</b> (<span className="font-mono">@{resetBuyer.username}</span> · {resetBuyer.buyerCode}).
            </p>
            <Field label="New password">
              <div className="flex gap-2">
                <input className="input" type="text" autoFocus required value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="Enter new password" />
                <button type="button" className="btn-ghost shrink-0 text-xs" onClick={() => setNewPass(`Pass@${Math.random().toString(36).slice(2, 7)}9`)}>Generate</button>
              </div>
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setResetBuyer(null)}>Cancel</button>
              <button className="btn-primary" disabled={resetBusy || !newPass}>{resetBusy ? 'Saving…' : 'Update password'}</button>
            </div>
          </form>
        </Modal>
      )}
      {delBuyer && (
        <Modal title={`Delete buyer · ${delBuyer.name}`} onClose={() => setDelBuyer(null)}>
          <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">
            Delete <b>{delBuyer.name}</b> ({delBuyer.buyerCode})? Their login will be disabled and any assigned sets will return to Unassigned / Stock.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setDelBuyer(null)}>Cancel</button>
            <button type="button" className="btn-danger" disabled={delBusy} onClick={confirmDelete}>
              {delBusy ? 'Deleting…' : 'Delete buyer'}
            </button>
          </div>
        </Modal>
      )}
      {open && <NewBuyer onClose={() => setOpen(false)} onDone={(b) => { toast(`Created ${b.buyerCode}`); setOpen(false); reload(); }} />}
    </div>
  );
}

function NewBuyer({ onClose, onDone }) {
  const [f, setF] = useState({ name: '', username: '', password: '', phone: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const { data } = await api.post('/buyers', { ...f, phone: f.phone || undefined }); onDone(data); }
    catch (er) { const d = er.response?.data?.error?.details; setErr(Array.isArray(d) ? d.map((x) => `${x.path}: ${x.message}`).join('; ') : errMsg(er)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="New buyer" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {err && <div className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40">{err}</div>}
        <Field label="Full name"><input className="input" required value={f.name} onChange={set('name')} /></Field>
        <Field label="Username"><input className="input" required value={f.username} onChange={set('username')} /></Field>
        <Field label="Temporary password (buyer must change it at first login)"><input className="input" type="text" required value={f.password} onChange={set('password')} /></Field>
        <Field label="Phone (optional)"><input className="input" value={f.phone} onChange={set('phone')} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create buyer'}</button></div>
      </form>
    </Modal>
  );
}
