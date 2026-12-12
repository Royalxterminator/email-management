import { NavLink, Outlet } from 'react-router-dom';
import { LayoutDashboard, Boxes, Users, CreditCard, Moon, Sun, LogOut, Wallet, Package, History, Bell, ArchiveRestore, Settings } from 'lucide-react';
import { useApp } from '../context';

const adminNav = [
  { to: '/admin', label: 'Dashboard', short: 'Home', icon: LayoutDashboard, end: true },
  { to: '/admin/inventory', label: 'Sets', short: 'Sets', icon: Boxes },
  { to: '/admin/buyers', label: 'Buyers', short: 'Buyers', icon: Users },
  { to: '/admin/payments', label: 'Payments', short: 'Pay', icon: CreditCard },
  { to: '/admin/reported', label: 'Hold / Wipe / Remove', short: 'Issues', icon: ArchiveRestore },
  { to: '/admin/notifications', label: 'Notifications', short: 'Alerts', icon: Bell },
  { to: '/admin/settings', label: 'Settings', short: 'Settings', icon: Settings },
];
const buyerNav = [
  { to: '/buyer', label: 'Overview', short: 'Home', icon: LayoutDashboard, end: true },
  { to: '/buyer/sets', label: 'My Sets & Pay', short: 'My Sets', icon: Package },
  { to: '/buyer/payments', label: 'Payment History', short: 'History', icon: History },
  { to: '/buyer/notifications', label: 'Notifications', short: 'Alerts', icon: Bell },
];

export default function Layout() {
  const { user, logout, dark, setDark } = useApp();
  const nav = user.role === 'BUYER' ? buyerNav : adminNav;
  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white p-4 md:flex dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-6 flex items-center gap-2 px-2 text-lg font-semibold">
          <Wallet className="h-5 w-5 text-indigo-500" />MailStock
        </div>
        <nav className="flex-1 space-y-1">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
          <div className="px-2 font-medium">{user.name}</div>
          <div className="px-2 text-slate-500">{user.buyerCode || user.role.replace('_', ' ')}</div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top header */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3.5 py-2.5 backdrop-blur md:px-4 md:py-3 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center gap-2 md:hidden">
            <Wallet className="h-5 w-5 text-indigo-500" />
            <span className="text-sm font-semibold">MailStock</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {user.buyerCode || user.name}
            </span>
          </div>
          <div className="hidden md:block" />
          <div className="flex items-center gap-1.5">
            <button className="btn-ghost !p-2" onClick={() => setDark(!dark)} aria-label="Toggle theme">
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button className="btn-ghost !px-2.5 !py-1.5 text-xs sm:!px-3.5 sm:!py-2 sm:text-sm" onClick={logout}>
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        {/* Main content (bottom padding on mobile so sticky tab bar never covers content) */}
        <main className="mx-auto w-full max-w-6xl flex-1 p-3 pb-20 sm:p-4 sm:pb-20 md:p-6 md:pb-6">
          <Outlet />
        </main>

        {/* Mobile bottom navigation bar */}
        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden dark:border-slate-800 dark:bg-slate-900/95"
        >
          <div className="flex items-stretch justify-around overflow-x-auto">
            {nav.map(({ to, short, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex min-w-[3.25rem] flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition ${
                    isActive
                      ? 'text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{short}</span>
              </NavLink>
            ))}
          </div>
        </nav>
      </div>
    </div>
  );
}
