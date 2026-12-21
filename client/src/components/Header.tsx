import { Bell, BellOff, LogOut, Radio, ShieldCheck, User as UserIcon, WifiOff } from 'lucide-react';
import type { SocketStatus } from '../hooks/useMatchSocket';
import type { User } from '../types';

interface HeaderProps {
  status: SocketStatus;
  lastSeq: number;
  user: User | null;
  wicketAlertsEnabled: boolean;
  onToggleWicketAlerts: () => void;
  onOpenAuth: () => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
}

export function Header({
  status,
  lastSeq,
  user,
  wicketAlertsEnabled,
  onToggleWicketAlerts,
  onOpenAuth,
  onOpenAdmin,
  onLogout,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090d16]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 shadow-lg shadow-emerald-500/20">
            <Radio className="h-5 w-5 text-white" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-extrabold tracking-tight text-white sm:text-lg">
                Krikbuzz <span className="text-emerald-400">Live</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-400 ring-1 ring-rose-500/30">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                Live
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              {status === 'connected' && (
                <>
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <span className="tabular-nums">Synced · seq #{lastSeq}</span>
                </>
              )}
              {status === 'connecting' && <span>Connecting stream...</span>}
              {status === 'reconnecting' && (
                <span className="text-amber-400">Reconnecting &amp; catching up...</span>
              )}
              {status === 'offline' && (
                <span className="inline-flex items-center gap-1 text-amber-300">
                  <WifiOff className="h-3 w-3" aria-hidden="true" />
                  Offline PWA Cache
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleWicketAlerts}
            aria-label={wicketAlertsEnabled ? 'Disable wicket push alerts' : 'Enable wicket push alerts'}
            title={wicketAlertsEnabled ? 'Wicket alerts ON' : 'Enable wicket push alerts'}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
              wicketAlertsEnabled
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800 ring-1 ring-slate-700'
            }`}
          >
            {wicketAlertsEnabled ? (
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {wicketAlertsEnabled ? 'Wicket Alerts On' : 'Wicket Alerts'}
            </span>
          </button>

          {user?.role === 'admin' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-300 ring-1 ring-amber-500/40 transition hover:bg-amber-500/25 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Simulator</span>
            </button>
          )}

          {user ? (
            <div className="flex items-center gap-1.5">
              <div className="hidden items-center gap-1.5 rounded-lg bg-slate-800/90 px-2.5 py-1.5 text-xs text-slate-200 ring-1 ring-slate-700 md:flex">
                <UserIcon className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span className="max-w-[110px] truncate font-medium">{user.name}</span>
                {user.role === 'admin' && (
                  <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                    Admin
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Log out"
                title="Log out"
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 ring-1 ring-slate-700 transition hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-400"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-300"
            >
              Sign In
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
