import { useState } from 'react';
import { Eye, Plus, UserPlus } from 'lucide-react';
import api, { errMsg, fdate, inr } from '../api';
import { useApp } from '../context';
import { Badge, Empty, ErrorBox, Field, Modal, Pager, Spinner, useFetch } from '../components/ui';

const STATUSES = ['', 'AVAILABLE', 'ASSIGNED', 'HOLD', 'WIPED', 'ISSUE'];
const apiErr = (e) => { const d = e.response?.data?.error?.details; return Array.isArray(d) ? d.map((x) => `${x.path}: ${x.message}`).join('; ') : errMsg(e); };

export default function AdminInventory() {
  const { toast } = useApp();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null); // {type:'add'|'assign'|'reveal', item?}
  const { data, loading, error, reload } = useFetch('/inventory', { page, status: status || undefined, q: q || undefined });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Inventory</h1>
        <div className="flex flex-wrap gap-2">
          <input className="input !w-52" placeholder="Search ID, ref, buyer" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <select className="input !w-40" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>{STATUSES.map((s) => <option key={s} value={s}>{s || 'All statuses'}</option>)}</select>
          <button className="btn-primary" onClick={() => setModal({ type: 'add' })}><Plus className="h-4 w-4" />Add item</button>
        </div>
      </div>
      <div className="card overflow-x-auto">
        {loading ? <Spinner /> : error ? <div className="p-4"><ErrorBox message={error} onRetry={reload} /></div> : data.items.length === 0 ? <Empty title="No inventory found" hint="Add your first item to get started." /> : (
          <>
            <table className="w-full">
              <thead><tr className="border-b border-slate-200 dark:border-slate-800"><th className="th">ID</th><th className="th">Service</th><th className="th">Reference</th><th className="th">Price</th><th className="th">Status</th><th className="th">Buyer</th><th className="th">Renewal</th><th className="th" /></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.items.map((i) => (
                  <tr key={i.id}>
                    <td className="td font-mono">{i.inventoryCode}</td><td className="td">{i.service.name}</td><td className="td">{i.internalRef}</td>
                    <td className="td">{inr(i.sellingPrice)}</td><td className="td"><Badge value={i.status} /></td>
                    <td className="td">{i.assignment ? `${i.assignment.buyerCode}` : '—'}</td><td className="td">{fdate(i.assignment?.renewalDate)}</td>
                    <td className="td"><div className="flex gap-1.5">
                      {i.status === 'AVAILABLE' && <button className="btn-ghost !px-2.5 !py-1" onClick={() => setModal({ type: 'assign', item: i })}><UserPlus className="h-3.5 w-3.5" />Assign</button>}
                      <button className="btn-ghost !px-2.5 !py-1" onClick={() => setModal({ type: 'reveal', item: i })} title="Reveal credential (audited)"><Eye className="h-3.5 w-3.5" /></button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      {modal?.type === 'add' && <AddItem onClose={() => setModal(null)} onDone={(i) => { toast(`Added ${i.inventoryCode}`); setModal(null); reload(); }} />}
      {modal?.type === 'assign' && <Assign item={modal.item} onClose={() => setModal(null)} onDone={() => { toast('Assigned to buyer'); setModal(null); reload(); }} />}
      {modal?.type === 'reveal' && <Reveal item={modal.item} onClose={() => setModal(null)} />}
    </div>
  );
}

function AddItem({ onClose, onDone }) {
  const services = useFetch('/services');
  const [f, setF] = useState({ serviceId: '', internalRef: '', credential: '', purchaseDate: new Date().toISOString().slice(0, 10), sellingPrice: '', remarks: '' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    const body = { ...f }; Object.keys(body).forEach((k) => body[k] === '' && delete body[k]);
    try { const { data } = await api.post('/inventory', body); onDone(data); } catch (er) { setErr(apiErr(er)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add inventory item" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {err && <div className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40">{err}</div>}
        <Field label="Service">
          <select className="input" required value={f.serviceId} onChange={set('serviceId')}>
            <option value="">Select…</option>{services.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name} · {inr(s.defaultPrice)} / {s.billingPeriodDays}d</option>)}
          </select>
        </Field>
        <Field label="Internal reference"><input className="input" required value={f.internalRef} onChange={set('internalRef')} /></Field>
        <Field label="Credential (encrypted at rest; only for assets you are authorized to manage)"><input className="input" type="password" autoComplete="off" value={f.credential} onChange={set('credential')} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Purchase date"><input className="input" type="date" required value={f.purchaseDate} onChange={set('purchaseDate')} /></Field>
          <Field label="Selling price (blank = service default)"><input className="input" inputMode="decimal" value={f.sellingPrice} onChange={set('sellingPrice')} /></Field>
        </div>
        <Field label="Remarks"><input className="input" value={f.remarks} onChange={set('remarks')} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add item'}</button></div>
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
        <p className="text-sm text-slate-500">{item.service.name} · {inr(item.sellingPrice)} per {item.service.billingPeriodDays} days. First renewal date = today + billing period (IST).</p>
        {buyers.loading ? <Spinner /> : buyers.data?.items.length === 0 ? <Empty title="No buyers yet" hint="Create a buyer first." /> : (
          <Field label="Buyer"><select className="input" required value={buyerId} onChange={(e) => setBuyerId(e.target.value)}><option value="">Select…</option>{buyers.data?.items.map((b) => <option key={b.id} value={b.id}>{b.buyerCode} · {b.name}</option>)}</select></Field>
        )}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !buyerId}>{busy ? 'Assigning…' : 'Assign'}</button></div>
      </form>
    </Modal>
  );
}

function Reveal({ item, onClose }) {
  const [state, setState] = useState({ loading: false, value: null, error: '' });
  const go = async () => {
    setState({ loading: true, value: null, error: '' });
    try { const { data } = await api.post(`/inventory/${item.id}/credential`); setState({ loading: false, value: data.credential, error: '' }); }
    catch (e) { setState({ loading: false, value: null, error: errMsg(e) }); }
  };
  return (
    <Modal title={`Credential · ${item.inventoryCode}`} onClose={onClose}>
      <p className="mb-3 text-sm text-slate-500">Revealing a credential is recorded in the audit log.</p>
      {state.error && <div className="mb-3 rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40">{state.error}</div>}
      {state.value !== null ? <pre className="mb-3 overflow-x-auto rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">{state.value}</pre> : <button className="btn-primary mb-3" onClick={go} disabled={state.loading}>{state.loading ? 'Decrypting…' : 'Reveal credential'}</button>}
      <div className="flex justify-end"><button className="btn-ghost" onClick={onClose}>Close</button></div>
    </Modal>
  );
}
