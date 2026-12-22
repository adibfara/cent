export interface ChartPoint {
  x: number;
  y: number;
}

interface SmoothPathOptions {
  minY?: number;
  maxY?: number;
  tension?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildSmoothCurves(
  points: ChartPoint[],
  options: SmoothPathOptions = {},
): string[] {
  if (points.length < 2) return [];

  const fmt = (n: number) => n.toFixed(2);
  const minY = options.minY ?? -Infinity;
  const maxY = options.maxY ?? Infinity;
  const tension = options.tension ?? 1;

  const curves: string[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;

    const cp1x = p1.x + ((p2.x - p0.x) / 6) * tension;
    const cp1y = clamp(p1.y + ((p2.y - p0.y) / 6) * tension, minY, maxY);
    const cp2x = p2.x - ((p3.x - p1.x) / 6) * tension;
    const cp2y = clamp(p2.y - ((p3.y - p1.y) / 6) * tension, minY, maxY);

    curves.push(
      `C ${fmt(cp1x)} ${fmt(cp1y)}, ${fmt(cp2x)} ${fmt(cp2y)}, ${fmt(p2.x)} ${fmt(p2.y)}`,
    );
  }
  return curves;
}

/**
 * Builds a smooth cubic-bezier SVG path through the given points using
 * Catmull-Rom style control points.
 */
export function buildSmoothLinePath(
  points: ChartPoint[],
  options: SmoothPathOptions = {},
): string {
  if (points.length === 0) return '';

  const fmt = (n: number) => `${n.toFixed(2)}`;
  if (points.length === 1) {
    return `M ${fmt(points[0].x)} ${fmt(points[0].y)}`;
  }

  const curves = buildSmoothCurves(points, options);
  return `M ${fmt(points[0].x)} ${fmt(points[0].y)} ${curves.join(' ')}`;
}

/**
 * Builds one smooth cubic-bezier path per segment, useful when each segment
 * needs its own color. Segment i connects points[i] to points[i + 1].
 */
export function buildSmoothSegments(
  points: ChartPoint[],
  options: SmoothPathOptions = {},
): string[] {
  if (points.length < 2) return [];

  const fmt = (n: number) => n.toFixed(2);
  const curves = buildSmoothCurves(points, options);
  return curves.map(
    (curve, idx) =>
      `M ${fmt(points[idx].x)} ${fmt(points[idx].y)} ${curve}`,
  );
}

/**
 * Closes a smooth line path down to a baseline so it can be used as a filled
 * area. Single-point series still produce a valid (zero-width) area path.
 */
export function buildSmoothAreaPath(
  points: ChartPoint[],
  baselineY: number,
  options: SmoothPathOptions = {},
): string {
  if (points.length === 0) return '';

  const fmt = (n: number) => n.toFixed(2);
  if (points.length === 1) {
    const p = points[0];
    return `M ${fmt(p.x)} ${fmt(baselineY)} L ${fmt(p.x)} ${fmt(p.y)} L ${fmt(p.x)} ${fmt(baselineY)} Z`;
  }

  const line = buildSmoothLinePath(points, options);
  const first = points[0];
  const last = points[points.length - 1];
  return `${line} L ${fmt(last.x)} ${fmt(baselineY)} L ${fmt(first.x)} ${fmt(baselineY)} Z`;
}
