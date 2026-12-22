import { describe, expect, it } from 'vitest';
import { buildSmoothLinePath, buildSmoothSegments } from '../shared/chart/smoothPath';

function parseCubicPath(d: string) {
  const numbers = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const start = { x: numbers[0], y: numbers[1] };
  const segments = [];
  for (let i = 2; i + 5 < numbers.length; i += 6) {
    segments.push({
      cp1: { x: numbers[i], y: numbers[i + 1] },
      cp2: { x: numbers[i + 2], y: numbers[i + 3] },
      end: { x: numbers[i + 4], y: numbers[i + 5] },
    });
  }
  return { start, segments };
}

describe('smoothPath with unevenly spaced x values', () => {
  it('keeps control point x values ordered instead of looping after a gap', () => {
    const points = [
      { x: 0, y: 80 },
      { x: 400, y: 60 },
      { x: 430, y: 70 },
      { x: 460, y: 65 },
    ];
    const path = buildSmoothLinePath(points, { minY: 0, maxY: 100 });
    const { start, segments } = parseCubicPath(path);

    let prevX = start.x;
    let prevY = 0;
    for (const segment of segments) {
      expect(segment.cp1.x).toBeGreaterThan(prevX);
      expect(segment.cp2.x).toBeGreaterThanOrEqual(segment.cp1.x);
      expect(segment.end.x).toBeGreaterThan(segment.cp2.x);
      expect(segment.cp1.y).toBeGreaterThanOrEqual(0);
      expect(segment.cp1.y).toBeLessThanOrEqual(100);
      expect(segment.cp2.y).toBeGreaterThanOrEqual(0);
      expect(segment.cp2.y).toBeLessThanOrEqual(100);
      prevX = segment.end.x;
      prevY = segment.end.y;
    }
    expect(prevY).toBeGreaterThanOrEqual(0);
    expect(segments).toHaveLength(points.length - 1);
  });

  it('emits one smooth cubic segment per pair of points', () => {
    const points = [
      { x: 0, y: 80 },
      { x: 400, y: 60 },
      { x: 430, y: 70 },
    ];
    const segments = buildSmoothSegments(points, { minY: 0, maxY: 100 });
    expect(segments).toHaveLength(2);
    for (const segment of segments) {
      expect(segment).toMatch(/^M [\d.-]+ [\d.-]+ C /);
    }
  });
});
