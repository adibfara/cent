import React from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  Home,
  BookA,
  Scissors,
  Library,
  AlertCircle,
  Sun,
  Moon,
  Monitor,
} from 'lucide-react';
import { useTheme } from '../theme/ThemeProvider';

interface AppShellProps {
  queuedSlipsCount: number;
  onOpenLogSlip: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { to: '/', label: 'Home', mobileLabel: 'Home', icon: Home, end: true },
  { to: '/dictionary', label: 'Dictionary', mobileLabel: 'Dictionary', icon: BookA },
  { to: '/clipper', label: 'Quick Clipper', mobileLabel: 'Clipper', icon: Scissors },
  { to: '/library', label: 'Library & Progress', mobileLabel: 'Library', icon: Library },
];

export function AppShell({
  queuedSlipsCount,
  onOpenLogSlip,
  children,
}: AppShellProps) {
  const { preference, cycleTheme } = useTheme();

  const ThemeIcon =
    preference === 'dark' ? Moon : preference === 'light' ? Sun : Monitor;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Top Toolbar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-3">
          <Link to="/" className="flex flex-col leading-tight shrink-0 rounded-lg">
            <span className="text-sm sm:text-base font-bold tracking-tight text-[var(--ink-primary)]">
              SSB Studio
            </span>
            <span className="hidden lg:block text-[11px] text-[var(--ink-muted)]">
              Modern RP Motor Trainer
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
