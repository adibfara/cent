import type { DailyActivity, UserProgress } from '../types/progress';

export function toLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalDateKey(dt);
}

export function diffDays(fromKey: string, toKey: string): number {
  const [y1, m1, d1] = fromKey.split('-').map(Number);
  const [y2, m2, d2] = toKey.split('-').map(Number);
  const a = Date.UTC(y1, m1 - 1, d1);
  const b = Date.UTC(y2, m2 - 1, d2);
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

export function getEffectiveStreak(
  progress: UserProgress,
  todayKey: string = toLocalDateKey(),
): number {
  if (!progress.lastActiveDate || progress.streakCount <= 0) return 0;
  const gap = diffDays(progress.lastActiveDate, todayKey);
  if (gap > 1) return 0;
  return progress.streakCount;
}

export function isDailyActivityActive(act: DailyActivity | undefined): boolean {
  if (!act) return false;
  return act.sessionsCompleted + act.sprintsCompleted > 0 || act.activeSeconds > 0;
}

export function computeStreakFromActivities(
  activities: DailyActivity[],
  todayKey: string = toLocalDateKey(),
): number {
  const activeDates = new Set<string>();
  for (const act of activities) {
    if (isDailyActivityActive(act)) {
      activeDates.add(act.date);
    }
  }

  let cursor: string;
  if (activeDates.has(todayKey)) {
    cursor = todayKey;
  } else {
    const yesterdayKey = addDaysToKey(todayKey, -1);
    if (activeDates.has(yesterdayKey)) {
      cursor = yesterdayKey;
    } else {
      return 0;
    }
  }

  let streak = 0;
  while (activeDates.has(cursor)) {
    streak += 1;
    cursor = addDaysToKey(cursor, -1);
  }
  return streak;
}

export function applyPracticeCompletion(
  progress: UserProgress,
  kind: 'session' | 'sprint',
  todayKey: string = toLocalDateKey(),
): UserProgress {
  let nextStreak = 1;
  if (progress.lastActiveDate === todayKey) {
    nextStreak = Math.max(1, progress.streakCount);
  } else if (progress.lastActiveDate && diffDays(progress.lastActiveDate, todayKey) === 1) {
    nextStreak = Math.max(1, progress.streakCount + 1);
  }

  return {
    ...progress,
    sessionCounter: kind === 'session' ? progress.sessionCounter + 1 : progress.sessionCounter,
    streakCount: nextStreak,
    lastActiveDate: todayKey,
  };
}
