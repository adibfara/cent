import React from 'react';

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  elevated?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const PAD = {
  none: '',
  sm: 'p-3',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6',
};

export function Card({
  elevated = false,
  padding = 'md',
  className = '',
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={`rounded-2xl border border-[var(--border-subtle)] ${
        elevated
          ? 'bg-[var(--bg-elevated)] shadow-[var(--shadow-md)]'
          : 'bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]'
      } ${PAD[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
