import { addDaysToKey, toLocalDateKey } from '../streak/streakEngine';
import type { RatingEvent } from '../types/entities';
import type { DailyActivity } from '../types/progress';

export interface PeriodDelta {
  direction: 'up' | 'down' | 'flat';
  percent: number;
  label: string;
}

export interface DurationBarPoint {
  id: string;
  label: string;
  seconds: number;
  tooltip: string;
}

export interface DurationPeriodSummary {
  todaySec: number;
  yesterdaySec: number;
  todayDelta: PeriodDelta;
  weekAvgSec: number;
  prevWeekAvgSec: number;
  weekDelta: PeriodDelta;
  monthAvgSec: number;
  prevMonthAvgSec: number;
  monthDelta: PeriodDelta;
}

export interface DurationAnalyticsResult {
  daily: DurationPeriodSummary & { series: DurationBarPoint[] };
  card: DurationPeriodSummary & { series: DurationBarPoint[] };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
}

export function computeDelta(current: number, previous: number): PeriodDelta {
  if (previous <= 0 && current <= 0) {
    return { direction: 'flat', percent: 0, label: '— 0%' };
  }
  if (previous <= 0 && current > 0) {
    return { direction: 'up', percent: 100, label: '▲ +100%' };
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct > 0) {
    return { direction: 'up', percent: pct, label: `▲ +${pct}%` };
  }
  if (pct < 0) {
    return { direction: 'down', percent: pct, label: `▼ -${Math.abs(pct)}%` };
  }
  return { direction: 'flat', percent: 0, label: '— 0%' };
}

export function computeDurationAnalytics(
  activities: DailyActivity[],
  ratingEvents: RatingEvent[],
  todayKey: string = toLocalDateKey(),
): DurationAnalyticsResult {
  const activityMap = new Map<string, number>();
  for (const act of activities) {
    activityMap.set(act.date, Math.max(0, Math.round(act.activeSeconds || 0)));
  }

  const sumDailyRange = (startOffset: number, endOffset: number): number => {
    let total = 0;
    for (let offset = startOffset; offset <= endOffset; offset += 1) {
      total += activityMap.get(addDaysToKey(todayKey, offset)) ?? 0;
    }
    return total;
  };

  const dailySeries: DurationBarPoint[] = Array.from({ length: 14 }, (_, idx) => {
    const date = addDaysToKey(todayKey, idx - 13);
    const seconds = activityMap.get(date) ?? 0;
    return {
      id: date,
      label: date.slice(5),
      seconds,
      tooltip: `${date}: ${formatDuration(seconds)}`,
    };
  });

  const todaySec = activityMap.get(todayKey) ?? 0;
  const yesterdaySec = activityMap.get(addDaysToKey(todayKey, -1)) ?? 0;
  const weekAvgSec = Math.round(sumDailyRange(-6, 0) / 7);
  const prevWeekAvgSec = Math.round(sumDailyRange(-13, -7) / 7);
  const monthAvgSec = Math.round(sumDailyRange(-29, 0) / 30);
  const prevMonthAvgSec = Math.round(sumDailyRange(-59, -30) / 30);

  const timedCards = ratingEvents
    .filter(
      (e) =>
        e.mode === 'drill' &&
        typeof e.durationSec === 'number' &&
        Number.isFinite(e.durationSec) &&
        e.durationSec > 0,
    )
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((e, idx) => {
      const seconds = Math.max(1, Math.round(e.durationSec!));
      const dateKey = toLocalDateKey(new Date(e.createdAt));
      return {
        id: `${e.id ?? e.createdAt}-${idx}`,
        label: `#${idx + 1}`,
        seconds,
        dateKey,
        tooltip: `Card #${idx + 1} (${dateKey}): ${formatDuration(seconds)}`,
      };
    });

  const avgCardRange = (startOffset: number, endOffset: number): number => {
    const startKey = addDaysToKey(todayKey, startOffset);
    const endKey = addDaysToKey(todayKey, endOffset);
    const matching = timedCards.filter((c) => c.dateKey >= startKey && c.dateKey <= endKey);
    if (matching.length === 0) return 0;
    const sum = matching.reduce((acc, c) => acc + c.seconds, 0);
    return Math.round(sum / matching.length);
  };

  const todayCardAvg = avgCardRange(0, 0);
  const yesterdayCardAvg = avgCardRange(-1, -1);
  const weekCardAvg = avgCardRange(-6, 0);
  const prevWeekCardAvg = avgCardRange(-13, -7);
  const monthCardAvg = avgCardRange(-29, 0);
  const prevMonthCardAvg = avgCardRange(-59, -30);

  return {
    daily: {
      todaySec,
      yesterdaySec,
      todayDelta: computeDelta(todaySec, yesterdaySec),
      weekAvgSec,
      prevWeekAvgSec,
      weekDelta: computeDelta(weekAvgSec, prevWeekAvgSec),
      monthAvgSec,
      prevMonthAvgSec,
      monthDelta: computeDelta(monthAvgSec, prevMonthAvgSec),
      series: dailySeries,
    },
    card: {
      todaySec: todayCardAvg,
      yesterdaySec: yesterdayCardAvg,
      todayDelta: computeDelta(todayCardAvg, yesterdayCardAvg),
      weekAvgSec: weekCardAvg,
      prevWeekAvgSec: prevWeekCardAvg,
      weekDelta: computeDelta(weekCardAvg, prevWeekCardAvg),
      monthAvgSec: monthCardAvg,
      prevMonthAvgSec: prevMonthCardAvg,
      monthDelta: computeDelta(monthCardAvg, prevMonthCardAvg),
      series: timedCards.slice(-20).map(({ id, label, seconds, tooltip }) => ({
        id,
        label,
        seconds,
        tooltip,
      })),
    },
  };
}
