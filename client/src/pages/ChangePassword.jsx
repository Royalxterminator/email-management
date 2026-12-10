import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import api, { errMsg } from '../api';
import { useApp } from '../context';

export default function ChangePassword() {
  const { user, adoptSession, toast } = useApp();
  const nav = useNavigate();
  const [f, setF] = useState({ currentPassword: '', newPassword: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!user) return <Navigate to="/login" replace />;
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const { data } = await api.post('/auth/change-password', f); adoptSession(data); toast('Password updated'); nav('/', { replace: true }); }
    catch (err) { const d = err.response?.data?.error?.details; setError(d?.length ? d.map((x) => x.message).join(', ') : errMsg(err)); }
    finally { setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <h1 className="text-lg font-semibold">Change password</h1>
        {user.mustChangePassword && <p className="text-sm text-amber-600">You are using a temporary password. Choose a new one to continue.</p>}
        {error && <div className="rounded-lg bg-rose-50 p-2.5 text-sm text-rose-700 dark:bg-rose-950/40">{error}</div>}
        <div><label className="label">Current password</label><input className="input" type="password" required value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} /></div>
        <div><label className="label">New password (10+ chars, upper, lower, digit)</label><input className="input" type="password" required minLength={10} value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} /></div>
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Saving…' : 'Update password'}</button>
      </form>
    </div>
  );
}
