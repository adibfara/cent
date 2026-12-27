import {
  buildSmoothAreaPath,
  buildSmoothSegments,
} from '../../shared/chart/smoothPath';
import {
  ChartHoverTooltip,
  useChartTooltip,
} from '../../shared/chart/ChartHoverTooltip';

interface ScoreAnalysisPoint {
  id: string;
  overallScore: number;
}

export function getScoreColorVar(score: number): string {
  if (score > 90) return 'var(--rate-excellent)';
  if (score >= 80) return 'var(--rate-clean)';
  if (score >= 60) return 'var(--rate-shaky)';
  return 'var(--rate-slipped)';
}

interface TrendPoint {
  x: number;
  y: number;
  attempt: number;
  score: number;
  id: string;
}

function buildTrendPoints(
  analyses: ScoreAnalysisPoint[],
  params: {
    plotLeft: number;
    plotWidth: number;
    mapScoreToY: (score: number) => number;
  },
): TrendPoint[] {
  // Chronological order (oldest -> newest)
  const ordered = [...analyses].reverse();
  return ordered.map((a, idx) => {
    const clampedScore = Math.max(0, Math.min(100, a.overallScore));
    const x =
      ordered.length === 1
        ? params.plotLeft + params.plotWidth / 2
        : params.plotLeft + (idx / (ordered.length - 1)) * params.plotWidth;
    return {
      x,
      y: params.mapScoreToY(clampedScore),
      attempt: idx + 1,
      score: a.overallScore,
      id: a.id,
    };
  });
}

function TrendEdges({
  points,
  strokeWidth,
  minY,
  maxY,
}: {
  points: TrendPoint[];
  strokeWidth: number;
  minY?: number;
  maxY?: number;
}) {
  const segments = buildSmoothSegments(points, { minY, maxY });

  return (
    <>
      {segments.map((d, idx) => {
        const previous = points[idx];
        const point = points[idx + 1];
        return (
          <path
            key={`${previous.id}-${point.id}`}
            d={d}
            fill="none"
            stroke={getScoreColorVar(point.score)}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        );
      })}
    </>
  );
}

export function getScoreBadgeClasses(score: number): string {
  if (score > 90) {
    return 'bg-[var(--rate-excellent-soft)] text-[var(--rate-excellent)] border-[var(--rate-excellent)]/25';
  }
  if (score >= 80) {
    return 'bg-[var(--rate-clean-soft)] text-[var(--rate-clean)] border-[var(--rate-clean)]/25';
  }
  if (score >= 60) {
    return 'bg-[var(--rate-shaky-soft)] text-[var(--rate-shaky)] border-[var(--rate-shaky)]/25';
  }
  return 'bg-[var(--rate-slipped-soft)] text-[var(--rate-slipped)] border-[var(--rate-slipped)]/25';
}

export function getScorePillClasses(score: number): string {
  if (score > 90) {
    return 'bg-[var(--rate-excellent-soft)] text-[var(--rate-excellent)]';
  }
  if (score >= 80) {
    return 'bg-[var(--rate-clean-soft)] text-[var(--rate-clean)]';
  }
  if (score >= 60) {
    return 'bg-[var(--rate-shaky-soft)] text-[var(--rate-shaky)]';
  }
  return 'bg-[var(--rate-slipped-soft)] text-[var(--rate-slipped)]';
}

export function ScoreDelta({ delta, className = '' }: { delta: number; className?: string }) {
  if (delta === 0) return null;
  const colorClass = delta > 0 ? 'text-[var(--rate-clean)]' : 'text-[var(--rate-slipped)]';
  const label = delta > 0 ? `+${delta}` : `${delta}`;
  return (
    <span className={`text-[10px] font-semibold tabular-nums leading-none ${colorClass} ${className}`}>
      {label}
    </span>
  );
}

export function ScoreTrendSparkline({
  analyses,
  activeId,
}: {
  analyses: ScoreAnalysisPoint[];
  activeId: string;
}) {
  const { containerRef, hover, showTooltip, hideTooltip } = useChartTooltip();

  if (analyses.length < 2) return null;

  const scores = analyses.map((a) => a.overallScore);
  const rawMin = Math.min(...scores);
  const rawMax = Math.max(...scores);
  const yMin = Math.max(0, rawMin - 10);
  const yMax = Math.min(100, rawMax + 20);
  const ySpan = Math.max(1, yMax - yMin);

  const height = 36;
  const padX = 3;
  const padY = 6;
  const plotW = 100 - padX * 2;
  const plotH = height - padY * 2;

  const coords = buildTrendPoints(analyses, {
    plotLeft: padX,
    plotWidth: plotW,
    mapScoreToY: (score) => padY + plotH - ((score - yMin) / ySpan) * plotH,
  });

  return (
    <div
      ref={containerRef}
      className="relative flex items-center gap-[10px] py-0.5"
      aria-label="Score trend across attempts"
    >
      <div className="flex flex-col justify-between h-9 text-[10px] font-medium leading-none text-[var(--ink-muted)] tabular-nums shrink-0">
        <span>{Math.round(yMax)}</span>
        <span>{Math.round(yMin)}</span>
      </div>

      <div className="relative flex-1 h-9">
        <svg
          viewBox={`0 0 100 ${height}`}
          preserveAspectRatio="none"
          className="w-full h-9 block overflow-visible"
          role="img"
          aria-label="Attempt scores over time"
        >
          {[padY, height - padY].map((y) => (
            <line
              key={y}
              x1="0"
              x2="100"
              y1={y}
              y2={y}
              stroke="var(--border-subtle)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {coords.slice(0, -1).map((p, idx) => {
            const next = coords[idx + 1];
            const d = `M ${p.x} ${p.y} L ${next.x} ${next.y}`;
            return (
              <path
                key={`${p.id}-${next.id}`}
                d={d}
                fill="none"
                stroke={getScoreColorVar(next.score)}
                strokeWidth="1.75"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>

        {coords.map((p) => {
          const isActive = p.id === activeId;
          const dotColor = getScoreColorVar(p.score);
          return (
            <span
              key={p.id}
              aria-hidden="true"
              title={`Take ${p.attempt}: ${p.score}`}
              onMouseEnter={(event) => showTooltip(event, String(p.score))}
              onMouseMove={(event) => showTooltip(event, String(p.score))}
              onMouseLeave={hideTooltip}
              className={`absolute block w-2 h-2 rounded-full border-[1.5px] border-[var(--bg-surface)] -translate-x-1/2 -translate-y-1/2 ${
                isActive ? 'ring-2 ring-[var(--accent-soft)]' : ''
              }`}
              style={{
                left: `${(p.x / 100) * 100}%`,
                top: `${(p.y / height) * 100}%`,
                backgroundColor: dotColor,
              }}
            />
          );
        })}
      </div>
      <ChartHoverTooltip hover={hover} />
    </div>
  );
}

export function ScoreTrendChart({
  analyses,
  activeId,
  onSelect,
  ariaLabel = 'Score history across attempts',
}: {
  analyses: ScoreAnalysisPoint[];
  activeId: string;
  onSelect?: (id: string) => void;
  ariaLabel?: string;
}) {
  const { containerRef, hover, showTooltip, hideTooltip } = useChartTooltip();

  if (analyses.length === 0) return null;

  const width = 640;
  const height = 184;
  const padLeft = 34;
  const padRight = 16;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const bottomY = padTop + plotH;

  const coords = buildTrendPoints(analyses, {
    plotLeft: padLeft,
    plotWidth: plotW,
    mapScoreToY: (score) => padTop + plotH - (score / 100) * plotH,
  });

  const areaPath =
    coords.length > 1
      ? buildSmoothAreaPath(coords, bottomY, { minY: padTop, maxY: bottomY })
      : null;

  return (
    <div
      ref={containerRef}
      className="relative w-full"
      role="group"
      aria-label={ariaLabel}
    >
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible">
        {[0, 50, 100].map((tick) => {
          const y = padTop + plotH - (tick / 100) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="var(--border-subtle)"
                strokeWidth="1"
                strokeDasharray={tick === 0 ? undefined : '3 4'}
              />
              <text
                x={padLeft - 7}
                y={y + 3}
                textAnchor="end"
                className="fill-[var(--ink-muted)] text-[10px] tabular-nums"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {areaPath && (
          <path d={areaPath} fill="var(--accent-soft)" opacity="0.7" />
        )}

        {coords.length > 1 && (
          <TrendEdges
            points={coords}
            strokeWidth={2.25}
            minY={padTop}
            maxY={bottomY}
          />
        )}

        {coords.map((p) => {
          const isActive = p.id === activeId;
          const dotColor = getScoreColorVar(p.score);
          const interactive = Boolean(onSelect);
          return (
            <g
              key={p.id}
              role={interactive ? 'button' : undefined}
              tabIndex={interactive ? 0 : undefined}
              aria-label={interactive ? `Attempt ${p.attempt}: ${p.score}/100` : undefined}
              className={interactive ? 'cursor-pointer outline-none' : undefined}
              onMouseEnter={(event) => showTooltip(event, String(p.score))}
              onMouseMove={(event) => showTooltip(event, String(p.score))}
              onMouseLeave={hideTooltip}
              onClick={
                interactive
                  ? () => {
                      hideTooltip();
                      onSelect?.(p.id);
                    }
                  : undefined
              }
              onKeyDown={
                interactive
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onSelect?.(p.id);
                      }
                    }
                  : undefined
              }
            >
              <circle cx={p.x} cy={p.y} r="13" fill="transparent" />
              {isActive && (
                <circle cx={p.x} cy={p.y} r="9" fill={dotColor} opacity="0.16" />
              )}
              <circle
                cx={p.x}
                cy={p.y}
                r={isActive ? 5.5 : 4}
                fill={isActive ? dotColor : 'var(--bg-surface)'}
                stroke={dotColor}
                strokeWidth={isActive ? 2.5 : 2}
              />
            </g>
          );
        })}

        <text
          x={padLeft}
          y={height - 5}
          textAnchor="start"
          className="fill-[var(--ink-muted)] text-[10px]"
        >
          Attempt 1
        </text>
        {coords.length > 1 && (
          <text
            x={width - padRight}
            y={height - 5}
            textAnchor="end"
            className="fill-[var(--ink-muted)] text-[10px]"
          >
            Attempt {coords.length}
          </text>
        )}
      </svg>
      <ChartHoverTooltip hover={hover} />
    </div>
  );
}
