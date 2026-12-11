import axios from 'axios';

const api = axios.create({ baseURL: '/api/v1' });
// NOTE: tokens live in localStorage for simplicity; httpOnly cookies are a hardening option (see README).
export const tokens = {
  get access() { return localStorage.getItem('ms_access'); },
  get refresh() { return localStorage.getItem('ms_refresh'); },
  set({ accessToken, refreshToken }) { localStorage.setItem('ms_access', accessToken); localStorage.setItem('ms_refresh', refreshToken); },
  clear() { localStorage.removeItem('ms_access'); localStorage.removeItem('ms_refresh'); },
};

api.interceptors.request.use((cfg) => {
  if (tokens.access) cfg.headers.Authorization = `Bearer ${tokens.access}`;
  return cfg;
});

let refreshing = null;
api.interceptors.response.use((r) => r, async (err) => {
  const orig = err.config;
  const isAuthCall = orig?.url?.startsWith('/auth/');
  if (err.response?.status === 401 && !orig._retried && !isAuthCall && tokens.refresh) {
    orig._retried = true;
    try {
      refreshing ??= axios.post('/api/v1/auth/refresh', { refreshToken: tokens.refresh }).finally(() => { refreshing = null; });
      const { data } = await refreshing;
      tokens.set(data);
      return api(orig);
    } catch {
      tokens.clear();
      window.dispatchEvent(new Event('ms:logout'));
    }
  }
  return Promise.reject(err);
});

export const errMsg = (e) => e?.response?.data?.error?.message || e?.message || 'Something went wrong';
export const errCode = (e) => e?.response?.data?.error?.code;

export const inr = (v) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(Number(v ?? 0));
export const fdate = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—');
export const fdt = (v) => (v ? new Date(v).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—');
export const uuid = () => crypto.randomUUID();

export async function downloadBuyerTxt(buyer) {
  const res = await api.get(`/buyers/${buyer.id}/export.txt`, { responseType: 'blob' });
  const dispo = res.headers['content-disposition'] || '';
  const match = dispo.match(/filename="([^"]+)"/);
  const filename = match?.[1] || `${buyer.name || buyer.buyerCode}.txt`;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default api;
