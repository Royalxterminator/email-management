import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import api, { tokens } from './api';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function AppProvider({ children }) {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [toasts, setToasts] = useState([]);
  const [dark, setDark] = useState(() => localStorage.getItem('ms_theme') !== 'light');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('ms_theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    const off = () => setUser(null);
    window.addEventListener('ms:logout', off);
    if (!tokens.access) { setBooting(false); return () => window.removeEventListener('ms:logout', off); }
    api.get('/auth/me').then((r) => setUser(r.data.user)).catch(() => tokens.clear()).finally(() => setBooting(false));
    return () => window.removeEventListener('ms:logout', off);
  }, []);

  const toast = useCallback((message, type = 'success') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);

  const login = async (username, password) => {
    const { data } = await api.post('/auth/login', { username, password });
    tokens.set(data); setUser(data.user); return data.user;
  };
  const adoptSession = (data) => { tokens.set(data); setUser(data.user); };
  const logout = async () => {
    try { await api.post('/auth/logout'); } catch { /* ignore */ }
    tokens.clear(); setUser(null);
  };

  return (
    <Ctx.Provider value={{ user, booting, login, logout, adoptSession, toast, dark, setDark }}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 space-y-2">
        {toasts.map((t) => (
          <div key={t.id} className={`rounded-lg px-4 py-2.5 text-sm text-white shadow-lg ${t.type === 'error' ? 'bg-rose-600' : 'bg-emerald-600'}`}>{t.message}</div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
