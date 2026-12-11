import { NavLink, Outlet } from 'react-router-dom';
import { LayoutDashboard, Boxes, Users, CreditCard, Moon, Sun, LogOut, Wallet, Package, History, Bell, ArchiveRestore, Settings } from 'lucide-react';
import { useApp } from '../context';

const adminNav = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/inventory', label: 'Sets', icon: Boxes },
  { to: '/admin/buyers', label: 'Buyers', icon: Users },
  { to: '/admin/payments', label: 'Payments', icon: CreditCard },
  { to: '/admin/reported', label: 'Hold / Wipe / Remove', icon: ArchiveRestore },
  { to: '/admin/notifications', label: 'Notifications', icon: Bell },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
];
const buyerNav = [
  { to: '/buyer', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/buyer/sets', label: 'My Sets & Pay', icon: Package },
  { to: '/buyer/payments', label: 'Payment History', icon: History },
  { to: '/buyer/notifications', label: 'Notifications', icon: Bell },
];

export default function Layout() {
  const { user, logout, dark, setDark } = useApp();
  const nav = user.role === 'BUYER' ? buyerNav : adminNav;
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white p-4 md:flex dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-6 flex items-center gap-2 px-2 text-lg font-semibold"><Wallet className="h-5 w-5 text-indigo-500" />MailStock</div>
        <nav className="flex-1 space-y-1">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end}
              className={({ isActive }) => `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'}`}>
              <Icon className="h-4 w-4" />{label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
          <div className="px-2 font-medium">{user.name}</div>
          <div className="px-2 text-slate-500">{user.buyerCode || user.role.replace('_', ' ')}</div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex gap-1 md:hidden">
            {nav.map(({ to, icon: Icon, end, label }) => (
              <NavLink key={to} to={to} end={end} title={label} className={({ isActive }) => `rounded-md p-2 ${isActive ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10' : 'text-slate-500'}`}><Icon className="h-4 w-4" /></NavLink>
            ))}
          </div>
          <div className="flex-1" />
          <button className="btn-ghost !p-2" onClick={() => setDark(!dark)} aria-label="Toggle theme">{dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</button>
          <button className="btn-ghost" onClick={logout}><LogOut className="h-4 w-4" />Logout</button>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-6"><Outlet /></main>
      </div>
    </div>
  );
}
