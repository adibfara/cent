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
import { buildSmoothAreaPath, buildSmoothLinePath } from '../../shared/chart/smoothPath';
import {
  ChartHoverTooltip,
  useChartTooltip,
} from '../../shared/chart/ChartHoverTooltip';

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
  const { containerRef, hover, showTooltip, hideTooltip } = useChartTooltip();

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

  const baselineY = padTop + plotH;
  const points = activeData.series;
  const xForIndex = (idx: number) =>
    points.length <= 1
      ? padLeft + plotW / 2
      : padLeft + (idx / (points.length - 1)) * plotW;
  const yForSec = (sec: number) => padTop + plotH - (sec / maxSec) * plotH;

  const chartPoints = points.map((pt, idx) => ({
    id: pt.id,
    x: xForIndex(idx),
    y: yForSec(pt.seconds),
    seconds: pt.seconds,
    tooltip: pt.tooltip,
  }));
  const smoothOptions = { minY: padTop, maxY: baselineY };
  const linePath = buildSmoothLinePath(chartPoints, smoothOptions);
  const areaPath = buildSmoothAreaPath(chartPoints, baselineY, smoothOptions);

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
            onClick={() => navigate('/session?mode=express')}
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
        <div ref={containerRef} className="relative space-y-2">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-44 overflow-visible"
            role="img"
            aria-label={
              view === 'daily'
                ? 'Daily practice duration line chart'
                : 'Per-card practice duration line chart'
            }
          >
            <defs>
              <linearGradient id="practice-duration-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity="0.35" />
                <stop offset="100%" stopColor="var(--accent-primary)" stopOpacity="0.02" />
              </linearGradient>
            </defs>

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

            {/* Filled smooth line */}
            {areaPath && <path d={areaPath} fill="url(#practice-duration-area)" />}
            {chartPoints.length > 1 && (
              <path
                d={linePath}
                fill="none"
                stroke="var(--accent-primary)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {chartPoints.map((pt) => (
              <g
                key={pt.id}
                onMouseEnter={(event) =>
                  showTooltip(event, formatDuration(pt.seconds))
                }
                onMouseMove={(event) =>
                  showTooltip(event, formatDuration(pt.seconds))
                }
                onMouseLeave={hideTooltip}
              >
                <circle cx={pt.x} cy={pt.y} r="9" fill="transparent" />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={pt.seconds > 0 ? 3.2 : 1.8}
                  fill={pt.seconds > 0 ? 'var(--bg-surface)' : 'var(--accent-primary)'}
                  stroke="var(--accent-primary)"
                  strokeWidth="2"
                  opacity={pt.seconds > 0 ? 1 : 0.45}
                />
              </g>
            ))}

            {/* X axis labels */}
            {points.map((pt, idx) => {
              const showTick =
                points.length <= 10 ||
                idx === 0 ||
                idx === points.length - 1 ||
                idx % 3 === 0;
              if (!showTick) return null;
              return (
                <text
                  key={pt.id}
                  x={xForIndex(idx)}
                  y={svgHeight - 6}
                  textAnchor="middle"
                  fontSize="9.5"
                  fill="var(--ink-muted)"
                >
                  {pt.label}
                </text>
              );
            })}
          </svg>
          <ChartHoverTooltip hover={hover} />

          <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--ink-muted)] px-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 rounded-full bg-[var(--accent-primary)]" />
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
