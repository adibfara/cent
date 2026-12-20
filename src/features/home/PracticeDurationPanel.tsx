import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BarChart3 } from 'lucide-react';
import {
  computeDurationAnalytics,
  formatDuration,
  type PeriodDelta,
} from '../../core/curriculum/durationAnalytics';
import type { RatingEvent } from '../../core/types/entities';
import type { DailyActivity } from '../../core/types/progress';
import { Card } from '../../shared/ui/Card';

type ChartViewMode = 'daily' | 'card';

interface PracticeDurationPanelProps {
  activities: DailyActivity[];
  ratingEvents: RatingEvent[];
  todayKey: string;
}

function DeltaBadge({ delta }: { delta: PeriodDelta }) {
  const colorClass =
    delta.direction === 'up'
      ? 'bg-[var(--rate-clean-soft)] text-[var(--rate-clean)]'
      : delta.direction === 'down'
        ? 'bg-[var(--rate-slipped-soft)] text-[var(--rate-slipped)]'
        : 'bg-[var(--bg-subtle)] text-[var(--ink-muted)]';

  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-bold leading-none ${colorClass}`}
    >
      {delta.label}
    </span>
  );
}

export function PracticeDurationPanel({
  activities,
  ratingEvents,
  todayKey,
}: PracticeDurationPanelProps) {
  const navigate = useNavigate();
  const [view, setView] = useState<ChartViewMode>('daily');

  const analytics = useMemo(
    () => computeDurationAnalytics(activities, ratingEvents, todayKey),
    [activities, ratingEvents, todayKey],
  );

  const activeData = view === 'daily' ? analytics.daily : analytics.card;
  const hasAnyDuration = activeData.series.some((pt) => pt.seconds > 0);
  const needsPracticeToday = activeData.todaySec <= 0;

  const maxSec = useMemo(() => {
    const peak = Math.max(
      1,
      activeData.weekAvgSec,
      activeData.monthAvgSec,
      ...activeData.series.map((p) => p.seconds),
    );
    return peak;
  }, [activeData]);

  const svgWidth = 560;
  const svgHeight = 170;
  const padLeft = 42;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 26;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const points = activeData.series;
  const stepX = points.length > 0 ? plotW / points.length : plotW;
  const barW = Math.max(8, Math.min(24, stepX * 0.62));

  const yForSec = (sec: number) => padTop + plotH - (sec / maxSec) * plotH;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[var(--accent-primary)]" />
          <div>
            <h3 className="text-sm font-bold text-[var(--ink-primary)]">
              Practice Duration
            </h3>
            <p className="text-[11px] text-[var(--ink-muted)]">
              {view === 'daily'
                ? 'Time practiced per day (last 14 days)'
                : 'Time spent per card (last 20 timed cards)'}
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="Practice duration view"
          className="inline-flex rounded-xl bg-[var(--bg-subtle)] p-1"
        >
          {([
            { id: 'daily', label: 'By Day' },
            { id: 'card', label: 'By Card' },
          ] as const).map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={view === opt.id}
              onClick={() => setView(opt.id)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                view === opt.id
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-sm)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Trading-style KPI row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {needsPracticeToday ? (
          <button
            type="button"
            onClick={() => navigate('/session')}
            className="text-left rounded-xl border border-[var(--rate-slipped)] bg-[var(--rate-slipped-soft)] p-3 space-y-1 transition-colors hover:brightness-95 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rate-slipped)]"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-[var(--rate-slipped)]">
                {view === 'daily' ? 'Today' : 'Today Avg / Card'}
              </span>
              <AlertTriangle className="w-3.5 h-3.5 text-[var(--rate-slipped)]" aria-hidden="true" />
            </div>
            <div className="text-lg font-bold text-[var(--rate-slipped)]">
              Practice now!
            </div>
            <div className="text-[11px] text-[var(--ink-muted)]">
              Yesterday: {formatDuration(activeData.yesterdaySec)}
            </div>
          </button>
        ) : (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
                {view === 'daily' ? 'Today' : 'Today Avg / Card'}
              </span>
              <DeltaBadge delta={activeData.todayDelta} />
            </div>
            <div className="text-lg font-bold text-[var(--ink-primary)]">
              {formatDuration(activeData.todaySec)}
            </div>
            <div className="text-[11px] text-[var(--ink-muted)]">
              Yesterday: {formatDuration(activeData.yesterdaySec)}
            </div>
          </div>
        )}

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
              {view === 'daily' ? '7d Avg / Day' : '7d Avg / Card'}
            </span>
            <DeltaBadge delta={activeData.weekDelta} />
          </div>
          <div className="text-lg font-bold text-[var(--ink-primary)]">
            {formatDuration(activeData.weekAvgSec)}
          </div>
          <div className="text-[11px] text-[var(--ink-muted)]">
            Prev 7d avg: {formatDuration(activeData.prevWeekAvgSec)}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
              {view === 'daily' ? '30d Avg / Day' : '30d Avg / Card'}
            </span>
            <DeltaBadge delta={activeData.monthDelta} />
          </div>
          <div className="text-lg font-bold text-[var(--ink-primary)]">
            {formatDuration(activeData.monthAvgSec)}
          </div>
          <div className="text-[11px] text-[var(--ink-muted)]">
            Prev 30d avg: {formatDuration(activeData.prevMonthAvgSec)}
          </div>
        </div>
      </div>

      {/* Bar chart + reference averages */}
      {!hasAnyDuration ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-8 px-4 text-center text-xs text-[var(--ink-muted)]">
          {view === 'daily'
            ? 'Complete a practice card or session to plot your time-per-day chart.'
            : 'Rate practice cards to record and plot per-card duration.'}
        </div>
      ) : (
        <div className="space-y-2">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-44 overflow-visible"
            role="img"
            aria-label={
              view === 'daily'
                ? 'Daily practice duration bar chart'
                : 'Per-card practice duration bar chart'
            }
          >
            {/* Grid lines & Y labels */}
            {[0, 0.5, 1].map((ratio) => {
              const val = Math.round(maxSec * ratio);
              const y = yForSec(val);
              return (
                <g key={ratio}>
                  <line
                    x1={padLeft}
                    x2={svgWidth - padRight}
                    y1={y}
                    y2={y}
                    stroke="var(--border-subtle)"
                    strokeWidth="1"
                  />
                  <text
                    x={padLeft - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--ink-muted)"
                  >
                    {formatDuration(val)}
                  </text>
                </g>
              );
            })}

            {/* Bars */}
            {points.map((pt, idx) => {
              const x = padLeft + idx * stepX + (stepX - barW) / 2;
              const barH = pt.seconds > 0 ? Math.max(3, (pt.seconds / maxSec) * plotH) : 0;
              const y = padTop + plotH - barH;
              const showTick =
                points.length <= 10 ||
                idx === 0 ||
                idx === points.length - 1 ||
                idx % 3 === 0;

              return (
                <g key={pt.id}>
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx={4}
                    fill={
                      pt.seconds > 0
                        ? 'var(--accent-primary)'
                        : 'var(--bg-subtle)'
                    }
                    opacity={pt.seconds > 0 ? 0.9 : 0.4}
                  >
                    <title>{pt.tooltip}</title>
                  </rect>
                  {showTick && (
                    <text
                      x={x + barW / 2}
                      y={svgHeight - 6}
                      textAnchor="middle"
                      fontSize="9.5"
                      fill="var(--ink-muted)"
                    >
                      {pt.label}
                    </text>
                  )}
                </g>
              );
            })}

            {/* 7d avg dashed line */}
            {activeData.weekAvgSec > 0 && (
              <line
                x1={padLeft}
                x2={svgWidth - padRight}
                y1={yForSec(activeData.weekAvgSec)}
                y2={yForSec(activeData.weekAvgSec)}
                stroke="var(--accent-warm)"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
            )}

            {/* 30d avg dashed line */}
            {activeData.monthAvgSec > 0 && (
              <line
                x1={padLeft}
                x2={svgWidth - padRight}
                y1={yForSec(activeData.monthAvgSec)}
                y2={yForSec(activeData.monthAvgSec)}
                stroke="var(--rate-clean)"
                strokeWidth="1.5"
                strokeDasharray="2 3"
              />
            )}
          </svg>

          <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--ink-muted)] px-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[var(--accent-primary)]" />
              {view === 'daily' ? 'Daily duration' : 'Card duration'}
            </span>
            {activeData.weekAvgSec > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 border-t-2 border-dashed border-[var(--accent-warm)]" />
                7d avg ({formatDuration(activeData.weekAvgSec)})
              </span>
            )}
            {activeData.monthAvgSec > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 border-t-2 border-dotted border-[var(--rate-clean)]" />
                30d avg ({formatDuration(activeData.monthAvgSec)})
              </span>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
