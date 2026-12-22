import { useMemo } from 'react';
import { Gauge } from 'lucide-react';
import {
  computeProficiencyAnalytics,
  formatScore,
  PROFICIENCY_WINDOW_DAYS,
} from '../../core/curriculum/proficiencyAnalytics';
import type { PeriodDelta } from '../../core/curriculum/durationAnalytics';
import type { ClipAnalysisRecord } from '../../core/types/entities';
import { getScoreColorVar } from '../speech-analysis/ScoreTrendChart';
import { Card } from '../../shared/ui/Card';
import { buildSmoothAreaPath, buildSmoothSegments } from '../../shared/chart/smoothPath';
import {
  ChartHoverTooltip,
  useChartTooltip,
} from '../../shared/chart/ChartHoverTooltip';

interface BritishProficiencyPanelProps {
  analyses: ClipAnalysisRecord[];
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

export function BritishProficiencyPanel({ analyses, todayKey }: BritishProficiencyPanelProps) {
  const analytics = useMemo(
    () => computeProficiencyAnalytics(analyses, todayKey),
    [analyses, todayKey],
  );
  const { containerRef, hover, showTooltip, hideTooltip } = useChartTooltip();

  const points = analytics.series;
  const hasAnyScore = points.some((pt) => pt.score !== null);

  const svgWidth = 640;
  const svgHeight = 190;
  const padLeft = 34;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 26;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const baselineY = padTop + plotH;
  const xForIndex = (idx: number) =>
    points.length <= 1
      ? padLeft + plotW / 2
      : padLeft + (idx / (points.length - 1)) * plotW;
  const yForScore = (score: number) => padTop + plotH - (score / 100) * plotH;

  const chartPoints = points.flatMap((pt, idx) =>
    pt.score === null
      ? []
      : [
          {
            id: pt.id,
            x: xForIndex(idx),
            y: yForScore(pt.score),
            score: pt.score,
            tooltip: pt.tooltip,
          },
        ],
  );
  const smoothOptions = { minY: padTop, maxY: baselineY };
  const lineSegments = buildSmoothSegments(chartPoints, smoothOptions);
  const areaPath = buildSmoothAreaPath(chartPoints, baselineY, smoothOptions);

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="w-4 h-4 text-[var(--accent-primary)]" />
          <div>
            <h3 className="text-sm font-bold text-[var(--ink-primary)]">
              British Proficiency
            </h3>
            <p className="text-[11px] text-[var(--ink-muted)]">
              Average daily AI score per card (last {PROFICIENCY_WINDOW_DAYS} days)
            </p>
          </div>
        </div>
        <span className="text-[11px] text-[var(--ink-muted)]">
          {analyses.length} AI analysis{analyses.length === 1 ? '' : 'es'} recorded
        </span>
      </div>

      {/* KPI row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
              Today Score
            </span>
            {analytics.todayScore !== null && analytics.yesterdayScore !== null && (
              <DeltaBadge delta={analytics.todayDelta} />
            )}
          </div>
          <div className="text-lg font-bold text-[var(--ink-primary)] tabular-nums">
            {formatScore(analytics.todayScore)}
          </div>
          <div className="text-[11px] text-[var(--ink-muted)]">
            Yesterday: {formatScore(analytics.yesterdayScore)}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
              7d Avg Score
            </span>
            {analytics.weekAvgScore !== null && analytics.prevWeekAvgScore !== null && (
              <DeltaBadge delta={analytics.weekDelta} />
            )}
          </div>
          <div className="text-lg font-bold text-[var(--ink-primary)] tabular-nums">
            {formatScore(analytics.weekAvgScore)}
          </div>
          <div className="text-[11px] text-[var(--ink-muted)]">
            Prev 7d avg: {formatScore(analytics.prevWeekAvgScore)}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
              30d Avg Score
            </span>
            {analytics.monthAvgScore !== null && analytics.prevMonthAvgScore !== null && (
              <DeltaBadge delta={analytics.monthDelta} />
            )}
          </div>
          <div className="text-lg font-bold text-[var(--ink-primary)] tabular-nums">
            {formatScore(analytics.monthAvgScore)}
          </div>
          <div className="text-[11px] text-[var(--ink-muted)]">
            Prev 30d avg: {formatScore(analytics.prevMonthAvgScore)}
          </div>
        </div>
      </div>

      {!hasAnyScore ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-8 px-4 text-center text-xs text-[var(--ink-muted)]">
          Record yourself on a practice card and run AI Analyze to plot your British
          Proficiency over the last {PROFICIENCY_WINDOW_DAYS} days.
        </div>
      ) : (
        <div ref={containerRef} className="relative space-y-2">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-44 overflow-visible"
            role="img"
            aria-label="Daily British Proficiency average score line chart (last 30 days)"
          >
            {/* Grid lines & Y labels */}
            {[0, 50, 100].map((tick) => {
              const y = yForScore(tick);
              return (
                <g key={tick}>
                  <line
                    x1={padLeft}
                    x2={svgWidth - padRight}
                    y1={y}
                    y2={y}
                    stroke="var(--border-subtle)"
                    strokeWidth="1"
                    strokeDasharray={tick === 0 ? undefined : '3 4'}
                  />
                  <text
                    x={padLeft - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--ink-muted)"
                  >
                    {tick}
                  </text>
                </g>
              );
            })}

            {/* 7d avg dashed line */}
            {analytics.weekAvgScore !== null && (
              <line
                x1={padLeft}
                x2={svgWidth - padRight}
                y1={yForScore(analytics.weekAvgScore)}
                y2={yForScore(analytics.weekAvgScore)}
                stroke="var(--accent-warm)"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
            )}

            {/* 30d avg dotted line */}
            {analytics.monthAvgScore !== null && (
              <line
                x1={padLeft}
                x2={svgWidth - padRight}
                y1={yForScore(analytics.monthAvgScore)}
                y2={yForScore(analytics.monthAvgScore)}
                stroke="var(--rate-clean)"
                strokeWidth="1.5"
                strokeDasharray="2 3"
              />
            )}

            {/* Filled smooth line: average daily proficiency score */}
            {areaPath && <path d={areaPath} fill="var(--accent-soft)" opacity="0.7" />}
            {lineSegments.map((d, idx) => (
              <path
                key={`${chartPoints[idx].id}-${chartPoints[idx + 1].id}`}
                d={d}
                fill="none"
                stroke={getScoreColorVar(chartPoints[idx + 1].score)}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            {chartPoints.map((pt) => (
              <g
                key={pt.id}
                onMouseEnter={(event) => showTooltip(event, String(pt.score))}
                onMouseMove={(event) => showTooltip(event, String(pt.score))}
                onMouseLeave={hideTooltip}
              >
                <circle cx={pt.x} cy={pt.y} r="9" fill="transparent" />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r="3.2"
                  fill="var(--bg-surface)"
                  stroke={getScoreColorVar(pt.score)}
                  strokeWidth="2"
                />
              </g>
            ))}

            {/* X axis day labels */}
            {points.map((pt, idx) => {
              const showTick =
                idx === 0 || idx === points.length - 1 || idx % 5 === 0;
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
              <span
                className="w-3 h-0.5 rounded-full"
                style={{
                  background:
                    'linear-gradient(90deg, var(--rate-slipped), var(--rate-shaky), var(--rate-clean), var(--rate-excellent))',
                }}
              />
              Daily avg score
            </span>
            {analytics.weekAvgScore !== null && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 border-t-2 border-dashed border-[var(--accent-warm)]" />
                7d avg ({formatScore(analytics.weekAvgScore)})
              </span>
            )}
            {analytics.monthAvgScore !== null && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 border-t-2 border-dotted border-[var(--rate-clean)]" />
                30d avg ({formatScore(analytics.monthAvgScore)})
              </span>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
