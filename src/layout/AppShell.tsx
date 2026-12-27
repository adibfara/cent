import React, { useEffect, useRef } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  Home,
  BookA,
  Mic,
  Library,
  Scissors,
  Plus,
  Sun,
  Moon,
  LogIn,
} from 'lucide-react';
import { useAuth } from '../core/auth/AuthProvider';
import { useTheme } from '../theme/ThemeProvider';

interface AppShellProps {
  queuedSlipsCount: number;
  onOpenLogSlip: () => void;
  onOpenAccountSync: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { to: '/', label: 'Home', mobileLabel: 'Home', icon: Home, end: true },
  { to: '/dictionary', label: 'Dictionary', mobileLabel: 'Dictionary', icon: BookA },
  { to: '/free-speech', label: 'Speak', mobileLabel: 'Speak', icon: Mic },
  { to: '/library', label: 'Library & Progress', mobileLabel: 'Library', icon: Library },
];

function getInitials(user: { displayName: string | null; email: string | null }): string {
  const source = (user.displayName || user.email || 'Cent').trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function AppShell({
  queuedSlipsCount,
  onOpenLogSlip,
  onOpenAccountSync,
  children,
}: AppShellProps) {
  const { preference, cycleTheme } = useTheme();
  const { user, syncState } = useAuth();
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
  }, [pathname]);

  const ThemeIcon = preference === 'dark' ? Moon : Sun;

  const statusDotClass =
    syncState.status === 'conflict'
      ? 'bg-[var(--accent-warm)]'
      : syncState.status === 'error'
        ? 'bg-[var(--rate-slipped)]'
        : syncState.status === 'synced'
          ? 'bg-[var(--rate-clean)]'
          : syncState.status === 'syncing' || syncState.status === 'connecting'
            ? 'bg-[var(--accent-primary)] animate-pulse'
            : 'bg-[var(--ink-muted)]';

  return (
    <div className="app-shell-viewport md:min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Quiet top toolbar */}
      <header className="shrink-0 sticky top-0 max-md:static z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-nav)] backdrop-blur-[12px]">
        <div className="mx-auto max-w-[1180px] px-3 sm:px-6 h-[58px] flex items-center justify-between gap-2 sm:gap-4">
          <Link
            to="/"
            className="flex items-center gap-2 leading-tight shrink-0 rounded-lg text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]"
          >
            <img
              src={`${import.meta.env.BASE_URL}icon-192.png`}
              alt=""
              aria-hidden="true"
              className="w-7 h-7 shrink-0 rounded-[7px] object-cover"
            />
            <span>Cent</span>
          </Link>

          <nav className="hidden md:flex items-center gap-1" aria-label="Primary">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `inline-flex items-center gap-[7px] px-3 py-[7px] rounded-[8px] text-[13.5px] font-medium whitespace-nowrap transition-colors ${
                    isActive
                      ? 'text-[var(--ink-primary)] bg-[var(--bg-subtle)] shadow-[inset_0_0_0_1px_var(--border-subtle)]'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={`w-[15px] h-[15px] shrink-0 ${
                        isActive
                          ? 'text-[var(--accent-primary)]'
                          : 'opacity-[0.78]'
                      }`}
                    />
                    <span>{label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Link
              to="/clipper"
              title="Quick Clipper"
              aria-label="Quick Clipper"
              className="w-8 h-8 sm:w-[34px] sm:h-[34px] inline-flex items-center justify-center rounded-[8px] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <Scissors className="w-4 h-4" />
            </Link>
            <button
              type="button"
              onClick={onOpenAccountSync}
              title={user ? `Cloud Sync (${user.email ?? 'Signed in'})` : 'Sign In & Cloud Sync'}
              aria-label={user ? 'Cloud sync account' : 'Sign in for cloud sync'}
              className={
                user
                  ? 'relative inline-flex items-center justify-center rounded-full cursor-pointer'
                  : 'w-8 h-8 sm:w-[34px] sm:h-[34px] inline-flex items-center justify-center rounded-[8px] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer'
              }
            >
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt=""
                  className="w-[30px] h-[30px] rounded-full object-cover border border-[var(--border-subtle)]"
                  referrerPolicy="no-referrer"
                />
              ) : user ? (
                <span
                  aria-hidden="true"
                  className="w-[30px] h-[30px] rounded-full inline-flex items-center justify-center text-[11px] font-semibold text-white border border-[var(--border-subtle)]"
                  style={{
                    background:
                      'linear-gradient(135deg, var(--accent-primary), #2d4a43)',
                  }}
                >
                  {getInitials(user)}
                </span>
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              {user && (
                <span
                  className={`absolute -bottom-px -right-px w-[9px] h-[9px] rounded-full border-2 border-[var(--bg-canvas)] ${statusDotClass}`}
                  aria-hidden="true"
                />
              )}
            </button>
            <button
              type="button"
              onClick={cycleTheme}
              title={`Theme: ${preference}`}
              aria-label={`Toggle theme (${preference})`}
              className="w-8 h-8 sm:w-[34px] sm:h-[34px] inline-flex items-center justify-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
            >
              <ThemeIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onOpenLogSlip}
              aria-label="+ Log Slip"
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-transparent px-2 sm:px-[11px] py-[6px] text-[13px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] whitespace-nowrap transition-colors cursor-pointer"
            >
              <Plus className="w-[13px] h-[13px] shrink-0" aria-hidden="true" />
              <span>Log Slip</span>
              {queuedSlipsCount > 0 && (
                <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] leading-none text-[var(--ink-muted)]">
                  {queuedSlipsCount} {queuedSlipsCount === 1 ? 'slip' : 'slips'}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        ref={mainRef}
        className="flex-1 min-h-0 max-md:overflow-y-auto max-md:overflow-x-hidden max-md:overscroll-y-contain pb-6 md:pb-12"
      >
        <div className="mx-auto max-w-[1140px] px-4 sm:px-6 pt-5">{children}</div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden shrink-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-nav)] backdrop-blur-[12px] pb-safe"
      >
        <div className="grid grid-cols-4">
          {NAV_ITEMS.map(({ to, mobileLabel, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center py-2 text-[11px] font-medium ${
                  isActive
                    ? 'text-[var(--accent-primary)] font-semibold'
                    : 'text-[var(--ink-muted)]'
                }`
              }
            >
              <Icon className="w-5 h-5 mb-0.5" />
              <span>{mobileLabel}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
