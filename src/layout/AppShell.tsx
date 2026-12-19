import React from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  Home,
  BookA,
  Mic,
  Library,
  Scissors,
  AlertCircle,
  Sun,
  Moon,
  Monitor,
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

export function AppShell({
  queuedSlipsCount,
  onOpenLogSlip,
  onOpenAccountSync,
  children,
}: AppShellProps) {
  const { preference, cycleTheme } = useTheme();
  const { user, syncState } = useAuth();

  const ThemeIcon =
    preference === 'dark' ? Moon : preference === 'light' ? Sun : Monitor;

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
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Top Toolbar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-3">
          <Link to="/" className="flex items-center leading-tight shrink-0 rounded-lg">
            <span className="text-sm sm:text-base font-bold tracking-tight text-[var(--ink-primary)]">
              Cent - Accent Trainer
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-1" aria-label="Primary">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-1.5 lg:gap-2 px-2.5 lg:px-3 py-2 rounded-xl text-xs lg:text-sm font-medium whitespace-nowrap transition-colors ${
                    isActive
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] font-semibold'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/clipper"
              title="Quick Clipper"
              aria-label="Quick Clipper"
              className="p-2 rounded-lg border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <Scissors className="w-4 h-4" />
            </Link>
            <button
              type="button"
              onClick={onOpenAccountSync}
              title={user ? `Cloud Sync (${user.email ?? 'Signed in'})` : 'Sign In & Cloud Sync'}
              aria-label={user ? 'Cloud sync account' : 'Sign in for cloud sync'}
              className="relative p-2 rounded-lg border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt=""
                  className="w-4 h-4 rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              {user && (
                <span
                  className={`absolute top-1 right-1 w-2 h-2 rounded-full ${statusDotClass}`}
                  aria-hidden="true"
                />
              )}
            </button>
            <button
              type="button"
              onClick={cycleTheme}
              title={`Theme: ${preference}`}
              aria-label={`Toggle theme (${preference})`}
              className="p-2 rounded-lg border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <ThemeIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onOpenLogSlip}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-warm)] text-white px-3 py-2 text-xs sm:text-sm font-semibold shadow-[var(--shadow-sm)] hover:opacity-95 whitespace-nowrap cursor-pointer"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>+ Log Slip</span>
              {queuedSlipsCount > 0 && (
                <span className="rounded-full bg-white/25 px-1.5 py-0.5 text-[11px] leading-none">
                  {queuedSlipsCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 pb-28 md:pb-10">
        <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6">{children}</div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur pb-safe"
      >
        <div className="grid grid-cols-4">
          {NAV_ITEMS.map(({ to, mobileLabel, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center py-2 text-[11px] font-medium ${
                  isActive ? 'text-[var(--accent-primary)] font-semibold' : 'text-[var(--ink-muted)]'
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
