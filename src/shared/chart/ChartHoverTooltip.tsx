import { useRef, useState } from 'react';
import type { MouseEvent } from 'react';

export interface ChartHoverState {
  label: string;
  x: number;
  y: number;
}

export function useChartTooltip() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<ChartHoverState | null>(null);

  const showTooltip = (event: MouseEvent<Element>, label: string) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setHover({
      label,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
  };

  const hideTooltip = () => setHover(null);

  return { containerRef, hover, showTooltip, hideTooltip };
}

export function ChartHoverTooltip({ hover }: { hover: ChartHoverState | null }) {
  if (!hover) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-20 -translate-y-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--ink-primary)] shadow-[var(--shadow-sm)] tabular-nums whitespace-nowrap"
      style={{ left: hover.x + 10, top: hover.y - 6 }}
    >
      {hover.label}
    </div>
  );
}
