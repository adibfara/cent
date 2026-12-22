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

  const n = points.length;
  const dx: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const width = points[i + 1].x - points[i].x;
    dx.push(width);
    slopes.push(width === 0 ? 0 : (points[i + 1].y - points[i].y) / width);
  }

  const sign = (value: number) => (value > 0 ? 1 : value < 0 ? -1 : 0);
  const tangents = new Array<number>(n).fill(0);

  if (n === 2) {
    tangents[0] = slopes[0];
    tangents[1] = slopes[0];
  } else {
    // Monotone cubic Hermite tangents (Fritsch-Carlson / PCHIP).
    // Handles unevenly spaced x values (e.g. skipped days) without loops
    // or overshooting the data range.
    tangents[0] =
      ((2 * dx[0] + dx[1]) * slopes[0] - dx[0] * slopes[1]) / (dx[0] + dx[1]);
    if (sign(tangents[0]) !== sign(slopes[0])) {
      tangents[0] = 0;
    } else if (sign(slopes[0]) !== sign(slopes[1]) && Math.abs(tangents[0]) > 3 * Math.abs(slopes[0])) {
      tangents[0] = 3 * slopes[0];
    }

    for (let i = 1; i < n - 1; i += 1) {
      const prev = slopes[i - 1];
      const next = slopes[i];
      if (prev === 0 || next === 0 || sign(prev) !== sign(next)) {
        tangents[i] = 0;
      } else {
        const w1 = 2 * dx[i] + dx[i - 1];
        const w2 = dx[i] + 2 * dx[i - 1];
        tangents[i] = (w1 + w2) / (w1 / prev + w2 / next);
      }
    }

    const last = n - 1;
    tangents[last] =
      ((2 * dx[last - 1] + dx[last - 2]) * slopes[last - 1] -
        dx[last - 1] * slopes[last - 2]) /
      (dx[last - 1] + dx[last - 2]);
    if (sign(tangents[last]) !== sign(slopes[last - 1])) {
      tangents[last] = 0;
    } else if (
      sign(slopes[last - 1]) !== sign(slopes[last - 2]) &&
      Math.abs(tangents[last]) > 3 * Math.abs(slopes[last - 1])
    ) {
      tangents[last] = 3 * slopes[last - 1];
    }
  }

  const curves: string[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const third = dx[i] / 3;
    const cp1x = p1.x + third;
    const cp1y = clamp(p1.y + third * tangents[i] * tension, minY, maxY);
    const cp2x = p2.x - third;
    const cp2y = clamp(p2.y - third * tangents[i + 1] * tension, minY, maxY);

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
