import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Wallet } from 'lucide-react';
import { useApp } from '../context';
import { errMsg } from '../api';

export default function Login() {
  const { user, login } = useApp();
  const nav = useNavigate();
  const [f, setF] = useState({ username: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (user) return <Navigate to="/" replace />;

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const u = await login(f.username, f.password); nav(u.mustChangePassword ? '/change-password' : '/', { replace: true }); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <div className="flex items-center gap-2 text-xl font-semibold"><Wallet className="h-6 w-6 text-indigo-500" />MailStock</div>
        <p className="text-sm text-slate-500">Sign in to manage subscription inventory.</p>
        {error && <div className="rounded-lg bg-rose-50 p-2.5 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{error}</div>}
        <div><label className="label">Username</label><input className="input" autoFocus autoComplete="username" required value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></div>
        <div><label className="label">Password</label><input className="input" type="password" autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="text-center text-xs text-slate-500">Forgot your password? Contact an admin (self-service reset arrives in a later phase).</p>
      </form>
    </div>
  );
}
