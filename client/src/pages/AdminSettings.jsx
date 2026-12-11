import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import api, { errMsg } from '../api';
import { useApp } from '../context';
import { Field } from '../components/ui';

export default function AdminSettings() {
  const { user, adoptSession, toast } = useApp();
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (k) => (e) => setF((prev) => ({ ...prev, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (f.newPassword !== f.confirmPassword) {
      setError('New password and confirmation do not match');
      return;
    }
    setBusy(true);
    try {
      const { data } = await api.post('/auth/change-password', {
        currentPassword: f.currentPassword,
        newPassword: f.newPassword,
      });
      adoptSession(data);
      setF({ currentPassword: '', newPassword: '', confirmPassword: '' });
      toast('Admin password updated');
    } catch (er) {
      const d = er.response?.data?.error?.details;
      setError(Array.isArray(d) ? d.map((x) => x.message).join(', ') : errMsg(er));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="text-xs text-slate-500">Signed in as <b>{user.name}</b> (<span className="font-mono">@{user.username}</span>)</p>
      </div>

      <div className="card max-w-md p-5">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold">
          <KeyRound className="h-4 w-4 text-indigo-500" />
          <span>Change admin login password</span>
        </div>
        <form onSubmit={submit} className="space-y-3">
          {error && (
            <div className="rounded-lg bg-rose-50 p-2.5 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </div>
          )}
          <Field label="Current password">
            <input className="input" type="password" autoComplete="current-password" required value={f.currentPassword} onChange={set('currentPassword')} />
          </Field>
          <Field label="New password">
            <input className="input" type="password" autoComplete="new-password" required value={f.newPassword} onChange={set('newPassword')} />
          </Field>
          <Field label="Confirm new password">
            <input className="input" type="password" autoComplete="new-password" required value={f.confirmPassword} onChange={set('confirmPassword')} />
          </Field>
          <div className="pt-1">
            <button className="btn-primary w-full" disabled={busy}>
              {busy ? 'Updating…' : 'Update password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
