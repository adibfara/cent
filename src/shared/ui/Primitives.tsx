import React from 'react';
import { FEATURE_META, type FeatureTag } from '../../core/types/taxonomy';

interface TagChipProps {
  label: string;
  active?: boolean;
  tone?: 'default' | 'accent' | 'warm';
  onClick?: () => void;
  className?: string;
}

export function TagChip({
  label,
  active = false,
  tone = 'default',
  onClick,
  className = '',
}: TagChipProps) {
  const base =
    'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium transition-colors';
  let color =
    'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border border-transparent';

  if (active) {
    color =
      tone === 'warm'
        ? 'bg-[var(--accent-warm)] text-white'
        : 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]';
  } else if (tone === 'accent') {
    color = 'bg-[var(--accent-soft)] text-[var(--accent-primary)]';
  } else if (tone === 'warm') {
    color = 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)]';
  }

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${base} ${color} cursor-pointer hover:opacity-90 ${className}`}
      >
        {label}
      </button>
    );
  }

  return <span className={`${base} ${color} ${className}`}>{label}</span>;
}

export function FeatureChip({
  feature,
  active,
  onClick,
}: {
  feature: FeatureTag;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <TagChip
      label={FEATURE_META[feature]?.label ?? feature}
      active={active}
      tone="accent"
      onClick={onClick}
    />
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-8 px-4 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)]">
      {icon && <div className="text-[var(--ink-muted)] mb-2">{icon}</div>}
      <p className="text-sm font-semibold text-[var(--ink-primary)]">{title}</p>
      <p className="text-xs text-[var(--ink-muted)] mt-1 max-w-sm">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
