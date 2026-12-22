import React from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'warm' | 'clean' | 'shaky' | 'slipped';
type Size = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

const VARIANT_CLASSES: Record<Variant, string> = {
  primary:
    'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] shadow-[var(--shadow-sm)]',
  secondary:
    'bg-[var(--bg-surface)] text-[var(--ink-primary)] border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]',
  ghost:
    'bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]',
  warm: 'bg-[var(--accent-warm)] text-white hover:opacity-90 shadow-[var(--shadow-sm)]',
  clean:
    'bg-[var(--grade-clean-bg)] text-[var(--grade-clean-text)] border border-[var(--grade-clean-border)] [@media(hover:hover)]:hover:brightness-95',
  shaky:
    'bg-[var(--grade-shaky-bg)] text-[var(--grade-shaky-text)] border border-[var(--grade-shaky-border)] [@media(hover:hover)]:hover:brightness-95',
  slipped:
    'bg-[var(--grade-slipped-bg)] text-[var(--grade-slipped-text)] border border-[var(--grade-slipped-border)] [@media(hover:hover)]:hover:brightness-95',
};

const SIZE_CLASSES: Record<Size, string> = {
  sm: 'min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg gap-1.5',
  md: 'min-h-[44px] px-4 py-2 text-sm font-medium rounded-xl gap-2',
  lg: 'min-h-[52px] px-5 py-3 text-base font-semibold rounded-xl gap-2',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
