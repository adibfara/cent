import type { LoggedSlip, Rating, SrsState, VideoClip } from '../types/entities';
import { CORE_FEATURES, type FeatureTag } from '../types/taxonomy';

const DAY_MS = 24 * 60 * 60 * 1000;

export function createInitialSrs(now = Date.now()): SrsState {
  return {
    interval: 0,
    ease: 2.5,
    repetitions: 0,
    dueAt: now,
    history: [],
  };
}

export function applyRating(
  prev: SrsState,
  rating: Rating,
  now = Date.now(),
): SrsState {
  let interval = prev.interval;
  let ease = prev.ease;
  let repetitions = prev.repetitions;

  if (rating === 'clean') {
    repetitions += 1;
    if (repetitions === 1) interval = 1;
    else if (repetitions === 2) interval = 3;
    else interval = Math.max(4, Math.round(interval * ease));
    ease = Math.min(2.8, Number((ease + 0.1).toFixed(2)));
  } else if (rating === 'shaky') {
    repetitions = Math.max(1, repetitions);
    interval = Math.max(1, Math.round(interval * 0.5));
    ease = Math.max(1.3, Number((ease - 0.1).toFixed(2)));
  } else {
    repetitions = 0;
    interval = 0;
    ease = Math.max(1.3, Number((ease - 0.2).toFixed(2)));
  }

  const dueAt = interval === 0 ? now + 30 * 60 * 1000 : now + interval * DAY_MS;

  return {
    interval,
    ease,
    repetitions,
    dueAt,
    history: [...prev.history.slice(-29), { at: now, rating }],
  };
}

export interface ClipQueueItem {
  clip: VideoClip;
  fromSlip?: LoggedSlip;
}

export interface BuildClipQueueParams {
  clips: VideoClip[];
  slips: LoggedSlip[];
  limit: number;
  now?: number;
  filterFeat?: FeatureTag;
  filterSpeaker?: string;
  onlySlips?: boolean;
  clipId?: string;
  randomize?: boolean;
  /**
   * Daily Express/Standard card mix: up to 2 randomized slip-matching cards,
   * then fill remaining slots with random clips from the least-practiced features
   * (one clip per feature per round, based on practiced-video counts per primaryFeat).
   */
  dailyRoutine?: boolean;
  rng?: () => number;
}

function shuffle<T>(items: T[], rng: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function pickRandom<T>(items: T[], rng: () => number = Math.random): T | undefined {
  if (items.length === 0) return undefined;
  const idx = Math.min(items.length - 1, Math.max(0, Math.floor(rng() * items.length)));
  return items[idx];
}

function isPracticedClip(clip: VideoClip): boolean {
  return (clip.srs.history?.length ?? 0) > 0 || (clip.srs.repetitions ?? 0) > 0;
}

function slipMatchesClip(slip: LoggedSlip, clip: VideoClip): boolean {
  if (!clip.transcript) return false;
  const word = slip.wordOrPhrase.trim().toLowerCase();
  if (!word) return false;
  return clip.transcript.toLowerCase().includes(word);
}

function clipHasSecondaryFeat(clip: VideoClip, feat: FeatureTag): boolean {
  if ((clip.matches?.[feat]?.length ?? 0) > 0) return true;
  return clip.secondaryFeats?.includes(feat) ?? false;
}

export function buildClipQueue(params: BuildClipQueueParams): ClipQueueItem[] {
  const {
    clips,
    slips,
    limit,
    now = Date.now(),
    filterFeat,
    filterSpeaker,
    onlySlips = false,
    clipId,
    randomize = false,
    dailyRoutine = false,
    rng = Math.random,
  } = params;

  if (clipId) {
    const exact = clips.find((c) => c.id === clipId);
    return exact ? [{ clip: exact }] : [];
  }

  const visible = clips.filter((c) => !c.hidden);

  const matchesSpeaker = (clip: VideoClip): boolean => {
    if (filterSpeaker && clip.speaker !== filterSpeaker) return false;
    return true;
  };

  const primaryEligible = visible.filter((clip) => {
    if (!matchesSpeaker(clip)) return false;
    if (filterFeat && clip.primaryFeat !== filterFeat) return false;
    return true;
  });

  const queuedSlips = slips
    .filter((s) => s.status === 'queued')
    .sort((a, b) => (b.count ?? 1) - (a.count ?? 1) || b.createdAt - a.createdAt);

  const queue: ClipQueueItem[] = [];
  const usedIds = new Set<string>();

  const sortByDue = (a: VideoClip, b: VideoClip) => {
    const aDue = a.srs.dueAt <= now ? 1 : 0;
    const bDue = b.srs.dueAt <= now ? 1 : 0;
    if (aDue !== bDue) return bDue - aDue;
    return a.srs.dueAt - b.srs.dueAt;
  };

  const orderByDue = (items: VideoClip[]) =>
    randomize ? shuffle(items, rng) : items.sort(sortByDue);

  // Daily Express/Standard routine: 2 randomized slip cards + least-practiced areas.
  if (dailyRoutine) {
    const slipCardLimit = Math.min(2, limit);
    for (const slip of queuedSlips) {
      if (queue.length >= slipCardLimit) break;
      const matches = primaryEligible.filter(
        (c) => !usedIds.has(c.id) && slipMatchesClip(slip, c),
      );
      const match = pickRandom(matches, rng);
      if (match) {
        usedIds.add(match.id);
        queue.push({ clip: match, fromSlip: slip });
      }
    }

    const practicedCounts = new Map<FeatureTag, number>();
    for (const feat of CORE_FEATURES) {
      practicedCounts.set(
        feat,
        primaryEligible.filter((c) => c.primaryFeat === feat && isPracticedClip(c)).length,
      );
    }

    const featureOrder = CORE_FEATURES.map((feat, idx) => ({ feat, idx }))
      .filter(({ feat }) => primaryEligible.some((c) => c.primaryFeat === feat))
      .sort(
        (a, b) =>
          (practicedCounts.get(a.feat) ?? 0) - (practicedCounts.get(b.feat) ?? 0) ||
          a.idx - b.idx,
      )
      .map(({ feat }) => feat);

    // One random unused clip per least-practiced feature per round.
    while (queue.length < limit) {
      let addedInRound = false;
      for (const feat of featureOrder) {
        if (queue.length >= limit) break;
        const candidates = primaryEligible.filter(
          (c) => !usedIds.has(c.id) && c.primaryFeat === feat,
        );
        const pick = pickRandom(candidates, rng);
        if (!pick) continue;
        usedIds.add(pick.id);
        queue.push({ clip: pick });
        addedInRound = true;
      }
      if (!addedInRound) break;
    }

    return queue;
  }

  // 1. Prioritize clips whose transcript contains a queued slip word
  for (const slip of queuedSlips) {
    if (queue.length >= limit) break;
    const match = orderByDue(
      primaryEligible.filter((c) => !usedIds.has(c.id) && slipMatchesClip(slip, c)),
    )[0];

    if (match) {
      usedIds.add(match.id);
      queue.push({ clip: match, fromSlip: slip });
    }
  }

  // 2. For Slip Buster, also include clips matching queued slip features if needed
  if (onlySlips) {
    const slipFeats = new Set(queuedSlips.flatMap((s) => s.features));
    if (slipFeats.size > 0 && queue.length < limit) {
      const featMatches = orderByDue(
        primaryEligible.filter((c) => !usedIds.has(c.id) && slipFeats.has(c.primaryFeat)),
      );
      for (const clip of featMatches) {
        if (queue.length >= limit) break;
        usedIds.add(clip.id);
        const relatedSlip = queuedSlips.find((s) => s.features.includes(clip.primaryFeat));
        queue.push({ clip, fromSlip: relatedSlip });
      }
    }
    return queue;
  }

  // 3. Fill remaining slots from primaryEligible: due clips first, then earliest dueAt
  for (const clip of orderByDue(primaryEligible.filter((c) => !usedIds.has(c.id)))) {
    if (queue.length >= limit) break;
    usedIds.add(clip.id);
    queue.push({ clip });
  }

  // 4. Fallback for Focused Sprint when fewer than `limit` clips have primaryFeat === filterFeat:
  // include clips containing `filterFeat` in `matches` / `secondaryFeats`.
  if (filterFeat && queue.length < limit) {
    const fallbackMatches = orderByDue(
      visible.filter(
        (c) =>
          !usedIds.has(c.id) &&
          matchesSpeaker(c) &&
          clipHasSecondaryFeat(c, filterFeat),
      ),
    );

    for (const clip of fallbackMatches) {
      if (queue.length >= limit) break;
      usedIds.add(clip.id);
      queue.push({ clip });
    }
  }

  return queue;
}

export interface ResolveClipQueueByIdsParams {
  ids: string[];
  clips: VideoClip[];
  slips: LoggedSlip[];
}

/**
 * Rebuild a pinned session queue from clip IDs (e.g. a refresh-safe URL param).
 * Returns null when any ID cannot be resolved so callers can fall back to building a fresh queue.
 */
export function resolveClipQueueByIds({
  ids,
  clips,
  slips,
}: ResolveClipQueueByIdsParams): ClipQueueItem[] | null {
  if (ids.length === 0) return null;

  const clipById = new Map(clips.map((clip) => [clip.id, clip]));
  const queuedSlips = slips
    .filter((s) => s.status === 'queued')
    .sort((a, b) => (b.count ?? 1) - (a.count ?? 1) || b.createdAt - a.createdAt);

  const queue: ClipQueueItem[] = [];
  const seen = new Set<string>();

  for (const id of ids) {
    if (seen.has(id)) return null;
    const clip = clipById.get(id);
    if (!clip) return null;
    seen.add(id);
    const fromSlip = queuedSlips.find((slip) => slipMatchesClip(slip, clip));
    queue.push(fromSlip ? { clip, fromSlip } : { clip });
  }

  return queue;
}
