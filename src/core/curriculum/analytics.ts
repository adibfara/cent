import type { RatingEvent } from '../types/entities';
import { CORE_FEATURES, type FeatureTag, type PracticeMode } from '../types/taxonomy';

export type MasteryStatus = 'untested' | 'red' | 'amber' | 'green';

export interface FeatureProgressRow {
  feature: FeatureTag;
  drillTotal: number;
  drillCleanRate: number;
  drillStatus: MasteryStatus;
  liveTotal: number;
  liveCleanRate: number;
  liveStatus: MasteryStatus;
}

function summarizeEvents(events: RatingEvent[]): {
  total: number;
  cleanRate: number;
  status: MasteryStatus;
} {
  const total = events.length;
  if (total === 0) {
    return { total: 0, cleanRate: 0, status: 'untested' };
  }
  const cleanCount = events.filter((e) => e.rating === 'clean').length;
  const cleanRate = Math.round((cleanCount / total) * 100);
  let status: MasteryStatus = 'red';
  if (cleanRate >= 80) status = 'green';
  else if (cleanRate >= 60) status = 'amber';
  return { total, cleanRate, status };
}

export function computeFeatureProgress(
  events: RatingEvent[],
  windowSize = 12,
): FeatureProgressRow[] {
  const buckets = new Map<string, RatingEvent[]>();
  const sorted = [...events].sort((a, b) => b.createdAt - a.createdAt);

  for (const ev of sorted) {
    const mode: PracticeMode = ev.mode === 'live' ? 'live' : 'drill';
    const key = `${ev.feature}::${mode}`;
    const list = buckets.get(key) ?? [];
    if (list.length < windowSize) {
      list.push(ev);
      buckets.set(key, list);
    }
  }

  return CORE_FEATURES.map((feature) => {
    const drill = summarizeEvents(buckets.get(`${feature}::drill`) ?? []);
    const live = summarizeEvents(buckets.get(`${feature}::live`) ?? []);
    return {
      feature,
      drillTotal: drill.total,
      drillCleanRate: drill.cleanRate,
      drillStatus: drill.status,
      liveTotal: live.total,
      liveCleanRate: live.cleanRate,
      liveStatus: live.status,
    };
  });
}
