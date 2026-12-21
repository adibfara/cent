import { addDaysToKey, toLocalDateKey } from '../streak/streakEngine';
import type { ClipAnalysisRecord } from '../types/entities';
import { computeDelta, type PeriodDelta } from './durationAnalytics';

export const PROFICIENCY_WINDOW_DAYS = 30;

export interface ProficiencyDayPoint {
  id: string;
  dateKey: string;
  label: string;
  /** Rounded daily average score (0–100), or null when no cards were scored that day. */
  score: number | null;
  /** Number of distinct cards scored that day. */
  cardCount: number;
  /** Number of AI analyses recorded that day. */
  analysisCount: number;
  tooltip: string;
}

export interface ProficiencyPeriodSummary {
  todayScore: number | null;
  yesterdayScore: number | null;
  todayDelta: PeriodDelta;
  weekAvgScore: number | null;
  prevWeekAvgScore: number | null;
  weekDelta: PeriodDelta;
  monthAvgScore: number | null;
  prevMonthAvgScore: number | null;
  monthDelta: PeriodDelta;
  series: ProficiencyDayPoint[];
}

interface CardScoreAccumulator {
  total: number;
  count: number;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, value) => acc + value, 0);
  return sum / values.length;
}

function roundScore(value: number | null): number | null {
  return value === null ? null : Math.round(value);
}

/**
 * Computes the average daily British Proficiency score for the last 30 days.
 *
 * For each day, all AI analyses are grouped by practice card (clipId), so each
 * card's attempts that day are averaged first. The day's score is then the
 * average of those per-card daily scores.
 */
export function computeProficiencyAnalytics(
  analyses: ClipAnalysisRecord[],
  todayKey: string = toLocalDateKey(),
): ProficiencyPeriodSummary {
  // dateKey -> clipId -> accumulated score/count for that day.
  const cardScoresByDay = new Map<string, Map<string, CardScoreAccumulator>>();

  for (const analysis of analyses) {
    const rawScore = analysis.overallScore;
    if (typeof rawScore !== 'number' || !Number.isFinite(rawScore)) continue;
    const score = Math.max(0, Math.min(100, rawScore));
    const dateKey = toLocalDateKey(new Date(analysis.createdAt));

    let cards = cardScoresByDay.get(dateKey);
    if (!cards) {
      cards = new Map<string, CardScoreAccumulator>();
      cardScoresByDay.set(dateKey, cards);
    }

    const cardKey = analysis.clipId || analysis.id;
    const acc = cards.get(cardKey) ?? { total: 0, count: 0 };
    acc.total += score;
    acc.count += 1;
    cards.set(cardKey, acc);
  }

  const dayCache = new Map<string, ProficiencyDayPoint>();

  const getDay = (dateKey: string): ProficiencyDayPoint => {
    const cached = dayCache.get(dateKey);
    if (cached) return cached;

    const cards = cardScoresByDay.get(dateKey);
    let score: number | null = null;
    let cardCount = 0;
    let analysisCount = 0;

    if (cards && cards.size > 0) {
      const perCardAverages: number[] = [];
      for (const acc of cards.values()) {
        if (acc.count <= 0) continue;
        perCardAverages.push(acc.total / acc.count);
        analysisCount += acc.count;
      }
      cardCount = perCardAverages.length;
      score = roundScore(mean(perCardAverages));
    }

    const tooltip =
      score === null
        ? `${dateKey}: no AI-scored cards`
        : `${dateKey}: avg ${score}/100 across ${cardCount} card${cardCount === 1 ? '' : 's'} (${analysisCount} analysis${analysisCount === 1 ? '' : 'es'})`;

    const point: ProficiencyDayPoint = {
      id: dateKey,
      dateKey,
      label: dateKey.slice(5),
      score,
      cardCount,
      analysisCount,
      tooltip,
    };
    dayCache.set(dateKey, point);
    return point;
  };

  const series: ProficiencyDayPoint[] = Array.from(
    { length: PROFICIENCY_WINDOW_DAYS },
    (_, idx) => getDay(addDaysToKey(todayKey, idx - (PROFICIENCY_WINDOW_DAYS - 1))),
  );

  const periodDailyScores = (startOffset: number, endOffset: number): number[] => {
    const scores: number[] = [];
    for (let offset = startOffset; offset <= endOffset; offset += 1) {
      const day = getDay(addDaysToKey(todayKey, offset));
      if (day.score !== null) scores.push(day.score);
    }
    return scores;
  };

  const avgRange = (startOffset: number, endOffset: number): number | null =>
    roundScore(mean(periodDailyScores(startOffset, endOffset)));

  const todayScore = getDay(todayKey).score;
  const yesterdayScore = getDay(addDaysToKey(todayKey, -1)).score;
  const weekAvgScore = avgRange(-6, 0);
  const prevWeekAvgScore = avgRange(-13, -7);
  const monthAvgScore = avgRange(-(PROFICIENCY_WINDOW_DAYS - 1), 0);
  const prevMonthAvgScore = avgRange(-(PROFICIENCY_WINDOW_DAYS * 2 - 1), -PROFICIENCY_WINDOW_DAYS);

  return {
    todayScore,
    yesterdayScore,
    todayDelta: computeDelta(todayScore ?? 0, yesterdayScore ?? 0),
    weekAvgScore,
    prevWeekAvgScore,
    weekDelta: computeDelta(weekAvgScore ?? 0, prevWeekAvgScore ?? 0),
    monthAvgScore,
    prevMonthAvgScore,
    monthDelta: computeDelta(monthAvgScore ?? 0, prevMonthAvgScore ?? 0),
    series,
  };
}

export function formatScore(score: number | null): string {
  return score === null ? '—' : `${score}/100`;
}
