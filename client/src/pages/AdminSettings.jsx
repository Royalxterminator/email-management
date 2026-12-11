import { useState } from 'react';
import { Bot, Check, Copy, ExternalLink, KeyRound, Link2, RefreshCw, Unlink } from 'lucide-react';
import api, { errMsg, fdt } from '../api';
import { useApp } from '../context';
import { Field, Spinner, useFetch } from '../components/ui';

export default function AdminSettings() {
  const { user, adoptSession, toast } = useApp();
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const tg = useFetch('/telegram/status');
  const [tokenInput, setTokenInput] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const [linkInfo, setLinkInfo] = useState(null);
  const [tgBusy, setTgBusy] = useState(false);
  const [copied, setCopied] = useState(false);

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

  const saveBotToken = async (e) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setSavingToken(true);
    try {
      const { data } = await api.post('/telegram/bot-token', { token: tokenInput.trim() });
      setTokenInput('');
      toast(data.botUsername ? `Connected Telegram bot @${data.botUsername}` : 'Telegram bot token saved');
      tg.reload();
    } catch (er) {
      toast(errMsg(er), 'error');
    } finally {
      setSavingToken(false);
    }
  };

  const clearBotToken = async () => {
    if (!window.confirm('Disconnect saved Telegram bot token?')) return;
    setSavingToken(true);
    try {
      await api.post('/telegram/bot-token', { token: '' });
      toast('Telegram bot token removed');
      tg.reload();
    } catch (er) {
      toast(errMsg(er), 'error');
    } finally {
      setSavingToken(false);
    }
  };

  const generateCode = async () => {
    setTgBusy(true);
    try {
      const { data } = await api.post('/telegram/link-code');
      setLinkInfo(data);
    } catch (er) {
      toast(errMsg(er), 'error');
    } finally {
      setTgBusy(false);
    }
  };

  const unlinkAccount = async () => {
    if (!window.confirm('Unlink your Admin Telegram account?')) return;
    setTgBusy(true);
    try {
      await api.delete('/telegram/link');
      setLinkInfo(null);
      toast('Telegram unlinked');
      tg.reload();
    } catch (er) {
      toast(errMsg(er), 'error');
    } finally {
      setTgBusy(false);
    }
  };

  const copyCommand = (text) => {
    navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="text-xs text-slate-500">Signed in as <b>{user.name}</b> (<span className="font-mono">@{user.username}</span>)</p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Telegram Bot Setup & Linking */}
        <div className="card space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Bot className="h-4 w-4 text-indigo-500" />
              <span>Telegram Bot (Replace & Search)</span>
            </div>
            <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={tg.reload} title="Refresh status">
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          {tg.loading ? <Spinner /> : (
            <>
              {/* Step 1: Bot connection status */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">Bot Status: </span>
                    {tg.data?.botConfigured ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                        ● Active {tg.data.botUsername ? `(@${tg.data.botUsername})` : ''}
                      </span>
                    ) : (
                      <span className="font-semibold text-amber-600 dark:text-amber-400">
                        ● Token not configured
                      </span>
                    )}
                  </div>
                  {tg.data?.tokenSource === 'env' && (
                    <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                      TELEGRAM_BOT_TOKEN (env)
                    </span>
                  )}
                  {tg.data?.tokenSource === 'settings' && (
                    <button type="button" className="text-rose-600 hover:underline dark:text-rose-400" disabled={savingToken} onClick={clearBotToken}>
                      Remove token
                    </button>
                  )}
                </div>

                {tg.data?.tokenSource !== 'env' && (
                  <form onSubmit={saveBotToken} className="mt-2.5 flex gap-2">
                    <input
                      className="input font-mono text-xs"
                      type="password"
                      placeholder={tg.data?.botConfigured ? 'Paste new @BotFather token to replace…' : 'Paste @BotFather token (or set TELEGRAM_BOT_TOKEN)…'}
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                    />
                    <button className="btn-primary shrink-0 !py-1.5 text-xs" disabled={savingToken || !tokenInput.trim()}>
                      {savingToken ? 'Connecting…' : 'Connect Bot'}
                    </button>
                  </form>
                )}
              </div>

              {/* Step 2: Admin Account Link */}
              <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                <div className="font-semibold text-slate-700 dark:text-slate-200">Your Admin Telegram Link</div>
                {tg.data?.linked ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-slate-600 dark:text-slate-300">
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">Linked</span>
                      {' '}· Telegram ID <span className="font-mono">{tg.data.telegramId}</span>
                      {tg.data.linkedAt && <span className="text-slate-400"> ({fdt(tg.data.linkedAt)})</span>}
                    </div>
                    <button type="button" className="btn-ghost !px-2.5 !py-1 text-xs text-rose-600 dark:text-rose-400" disabled={tgBusy} onClick={unlinkAccount}>
                      <Unlink className="h-3.5 w-3.5" />Unlink
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-slate-500">
                      Link your Telegram account so you can run <span className="font-mono">/rep</span> and <span className="font-mono">/search</span> directly in the bot and receive Hold/Wipe/Remove alerts.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="btn-primary !py-1.5 text-xs" disabled={tgBusy} onClick={generateCode}>
                        <Link2 className="h-3.5 w-3.5" />{tgBusy ? 'Generating…' : 'Generate Link Code'}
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
                          Send this command to {linkInfo.botUsername ? <b>@{linkInfo.botUsername}</b> : 'your Telegram bot'} (expires in 15 min):
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="rounded bg-white px-2.5 py-1 font-mono text-xs font-semibold text-indigo-700 dark:bg-slate-900 dark:text-indigo-300">
                            {linkInfo.command}
                          </code>
                          <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => copyCommand(linkInfo.command)}>
                            {copied ? <><Check className="h-3.5 w-3.5 text-emerald-500" />Copied</> : <><Copy className="h-3.5 w-3.5" />Copy</>}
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

              {/* Step 3: How to Use Reference */}
              <div className="space-y-1.5 rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800/50">
                <div className="font-semibold text-slate-700 dark:text-slate-200">How to Use (No Commands Needed)</div>
                <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <div>• <b>Search:</b> Just paste <code className="font-mono text-indigo-600 dark:text-indigo-400">any@mail.com</code> → shows Buyer &amp; Set + a 1-tap <b>🔄 Replace</b> button.</div>
                  <div>• <b>1-Tap Replace:</b> Tap <b>📋 Hold / Wipe / Remove</b> (or the <b>🔄 Replace</b> button on any alert/search) → paste the new email.</div>
                  <div>• <b>Quick Paste Replace:</b> Paste <code className="font-mono text-indigo-600 dark:text-indigo-400">old@mail.com new@mail.com</code> (or <code className="font-mono text-indigo-600 dark:text-indigo-400">old@mail.com new@mail.com pass123</code>) directly.</div>
                </div>
                <p className="pt-1 text-[11px] text-slate-500">
                  Buyers can link their Telegram under <b>Notifications → Connect Telegram</b> to receive instant replacement alerts on Telegram as well as on the website.
                </p>
              </div>
            </>
          )}
        </div>

        {/* Change Admin Password */}
        <div className="card h-fit p-5">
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
    </div>
  );
}
