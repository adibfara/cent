import { getAllClipsSnapshot } from '../clips/useClips';
import { db, DEFAULT_USER_PROGRESS } from './database';
import { applyRating } from '../srs/scheduler';
import {
  applyPracticeCompletion,
  computeStreakFromActivities,
  toLocalDateKey,
} from '../streak/streakEngine';
import type {
  AudioRecording,
  ClipAnalysisRecord,
  ClipBestScoreRecord,
  ClipReferenceMapRecord,
  FreeSpeechAnalysisRecord,
  LoggedSlip,
  Rating,
  VideoClip,
} from '../types/entities';
import type { FeatureTag } from '../types/taxonomy';

export const MAX_STORED_RECORDINGS = 20;

export function countQueuedSlips(slips: LoggedSlip[]): number {
  return slips.reduce((sum, s) => (s.status === 'queued' ? sum + (s.count ?? 1) : sum), 0);
}

export async function logSlipInDb(params: {
  wordOrPhrase: string;
  contextNote?: string;
  features?: FeatureTag[];
}): Promise<LoggedSlip> {
  const trimmed = params.wordOrPhrase.trim();
  const key = trimmed.toLowerCase();
  const incomingNote = params.contextNote?.trim();
  const incomingFeats = params.features ?? [];
  const now = Date.now();

  return db.transaction('rw', db.loggedSlips, async () => {
    const allSlips = await db.loggedSlips.toArray();
    const matches = allSlips
      .filter((s) => s.wordOrPhrase.trim().toLowerCase() === key)
      .sort((a, b) => b.createdAt - a.createdAt);

    if (matches.length > 0) {
      const primary = matches[0];
      const totalCount = matches.reduce((sum, s) => sum + (s.count ?? 1), 0) + 1;
      const mergedFeatures: FeatureTag[] = [];
      for (const f of [...primary.features, ...incomingFeats]) {
        if (!mergedFeatures.includes(f)) {
          mergedFeatures.push(f);
        }
        if (mergedFeatures.length >= 2) break;
      }

      const updated: LoggedSlip = {
        ...primary,
        wordOrPhrase: primary.wordOrPhrase.trim() || trimmed,
        contextNote: incomingNote || primary.contextNote || undefined,
        features: mergedFeatures,
        createdAt: now,
        updatedAt: now,
        status: 'queued',
        count: totalCount,
      };

      const duplicateIds = matches.slice(1).map((m) => m.id);
      if (duplicateIds.length > 0) {
        await db.loggedSlips.bulkDelete(duplicateIds);
      }
      await db.loggedSlips.put(updated);
      return updated;
    }

    const created: LoggedSlip = {
      id: `slip-${now}-${Math.random().toString(36).slice(2, 6)}`,
      wordOrPhrase: trimmed,
      contextNote: incomingNote || undefined,
      features: incomingFeats.slice(0, 2),
      createdAt: now,
      updatedAt: now,
      status: 'queued',
      count: 1,
    };
    await db.loggedSlips.put(created);
    return created;
  });
}

export async function recordClipRating(params: {
  clip: VideoClip;
  rating: Rating;
  fromSlip?: LoggedSlip;
  durationSec?: number;
}): Promise<void> {
  const { clip, rating, fromSlip, durationSec } = params;
  const now = Date.now();
  const nextSrs = applyRating(clip.srs, rating, now);
  const roundedDuration =
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
      ? Math.round(durationSec)
      : undefined;

  await db.transaction(
    'rw',
    [db.videoClips, db.clipSrs, db.ratingEvents, db.loggedSlips, db.dailyActivity],
    async () => {
      await db.clipSrs.put({
        clipId: clip.id,
        srs: nextSrs,
        updatedAt: now,
      });

      if (clip.source === 'custom') {
        await db.videoClips.update(clip.id, { srs: nextSrs, updatedAt: now });
      }

      // Strictly score ONLY primaryFeat so feature progress stays unambiguous
      await db.ratingEvents.add({
        clipId: clip.id,
        feature: clip.primaryFeat,
        mode: 'drill',
        rating,
        ...(roundedDuration && roundedDuration > 0 ? { durationSec: roundedDuration } : {}),
        createdAt: now,
      });

      if (roundedDuration && roundedDuration > 0) {
        const todayKey = toLocalDateKey(new Date(now));
        const existingActivity = (await db.dailyActivity.get(todayKey)) ?? {
          date: todayKey,
          sessionsCompleted: 0,
          sprintsCompleted: 0,
          activeSeconds: 0,
        };
        await db.dailyActivity.put({
          ...existingActivity,
          activeSeconds: existingActivity.activeSeconds + roundedDuration,
        });
      }

      if (fromSlip && rating === 'clean') {
        await db.loggedSlips.update(fromSlip.id, { status: 'mastered', updatedAt: now });
      }
    },
  );
}

export async function hideClip(clipId: string): Promise<void> {
  await db.hiddenClips.put({ clipId, hiddenAt: Date.now() });
}

export async function unhideClip(clipId: string): Promise<void> {
  await db.hiddenClips.delete(clipId);
}

export async function saveClipTranscriptOverride(
  clip: VideoClip,
  transcript: string,
): Promise<void> {
  const now = Date.now();
  await db.transaction(
    'rw',
    [db.clipTextOverrides, db.videoClips, db.clipReferenceMaps],
    async () => {
      await db.clipTextOverrides.put({
        clipId: clip.id,
        transcript,
        updatedAt: now,
      });
      if (clip.source === 'custom') {
        await db.videoClips.update(clip.id, {
          transcript: transcript || undefined,
          updatedAt: now,
        });
      }
      // Invalidate any cached Pass 1 Reference Delivery Maps when the clip's transcript changes
      await db.clipReferenceMaps.where('clipId').equals(clip.id).delete();
    },
  );
}

export async function recordLiveAuditRatings(
  ratings: Array<{ feature: FeatureTag; rating: Rating }>,
): Promise<void> {
  if (ratings.length === 0) return;
  const now = Date.now();
  await db.ratingEvents.bulkAdd(
    ratings.map((r) => ({
      feature: r.feature,
      mode: 'live',
      rating: r.rating,
      createdAt: now,
    })),
  );
}

export async function saveLiveRecording(recording: AudioRecording): Promise<void> {
  await db.transaction('rw', db.recordings, async () => {
    await db.recordings.put(recording);
    const ordered = await db.recordings.orderBy('createdAt').toArray();
    if (ordered.length > MAX_STORED_RECORDINGS) {
      const excess = ordered.slice(0, ordered.length - MAX_STORED_RECORDINGS);
      await db.recordings.bulkDelete(excess.map((r) => r.id));
    }
  });
}

export async function completePracticeInDb(
  kind: 'session' | 'sprint',
  activeSeconds = 0,
): Promise<{ sessionCounter: number; streakCount: number }> {
  const todayKey = toLocalDateKey();
  let sessionCounter = 0;
  let streakCount = 0;

  await db.transaction('rw', [db.userProgress, db.dailyActivity], async () => {
    const existing = (await db.dailyActivity.get(todayKey)) ?? {
      date: todayKey,
      sessionsCompleted: 0,
      sprintsCompleted: 0,
      activeSeconds: 0,
    };

    await db.dailyActivity.put({
      date: todayKey,
      sessionsCompleted: existing.sessionsCompleted + (kind === 'session' ? 1 : 0),
      sprintsCompleted: existing.sprintsCompleted + (kind === 'sprint' ? 1 : 0),
      activeSeconds: existing.activeSeconds + Math.max(0, Math.round(activeSeconds)),
    });

    const allActivities = await db.dailyActivity.toArray();
    const computedStreak = computeStreakFromActivities(allActivities, todayKey);

    const progress = (await db.userProgress.get('singleton')) ?? { ...DEFAULT_USER_PROGRESS };
    const updatedProgress = applyPracticeCompletion(progress, kind, todayKey);
    updatedProgress.streakCount = Math.max(1, computedStreak);
    sessionCounter = updatedProgress.sessionCounter;
    streakCount = updatedProgress.streakCount;
    await db.userProgress.put(updatedProgress);
  });

  return { sessionCounter, streakCount };
}

export async function findMatchingClipsForText(
  query: string,
  limit = 4,
): Promise<VideoClip[]> {
  const words = query
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .filter(
      (w) =>
        w.length >= 3 &&
        !['the', 'and', 'for', 'are', 'you', 'that', 'this', 'with', 'was', 'not'].includes(w),
    );

  if (words.length === 0) return [];

  const allClips = (await getAllClipsSnapshot()).filter((c) => !c.hidden);
  const matches: Array<{ score: number; clip: VideoClip }> = [];

  for (const clip of allClips) {
    if (!clip.transcript) continue;
    const lower = clip.transcript.toLowerCase();
    let score = 0;
    for (const w of words) {
      if (lower.includes(w)) score += 1;
    }
    if (score > 0) {
      matches.push({ score, clip });
    }
  }

  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, limit).map((m) => m.clip);
}

export async function saveClipAnalysis(
  record: ClipAnalysisRecord,
): Promise<ClipBestScoreRecord> {
  return db.transaction('rw', [db.clipAnalyses, db.clipBestScores], async () => {
    await db.clipAnalyses.put(record);
    const existing = await db.clipBestScores.get(record.clipId);
    const isNewBest = !existing || record.overallScore >= existing.bestScore;
    const nextBest: ClipBestScoreRecord = existing
      ? {
          clipId: record.clipId,
          bestScore: isNewBest ? record.overallScore : existing.bestScore,
          bestAnalysisId: isNewBest ? record.id : existing.bestAnalysisId,
          attemptsCount: existing.attemptsCount + 1,
          updatedAt: Math.max(existing.updatedAt, record.createdAt),
        }
      : {
          clipId: record.clipId,
          bestScore: record.overallScore,
          bestAnalysisId: record.id,
          attemptsCount: 1,
          updatedAt: record.createdAt,
        };
    await db.clipBestScores.put(nextBest);
    return nextBest;
  });
}

export async function getCachedClipReferenceMap(
  clipId: string,
  promptVersion: string,
): Promise<ClipReferenceMapRecord | undefined> {
  return db.clipReferenceMaps.get([clipId, promptVersion]);
}

export async function saveClipReferenceMap(record: ClipReferenceMapRecord): Promise<void> {
  await db.clipReferenceMaps.put(record);
}

export async function saveFreeSpeechAnalysis(
  record: FreeSpeechAnalysisRecord,
): Promise<void> {
  await db.freeSpeechAnalyses.put(record);
}

export function computeAverageBestScore(
  bestScores: ClipBestScoreRecord[],
  visibleClipIds?: Set<string>,
): { average: number | null; attemptedCount: number } {
  const filtered = visibleClipIds
    ? bestScores.filter((b) => visibleClipIds.has(b.clipId))
    : bestScores;

  if (filtered.length === 0) {
    return { average: null, attemptedCount: 0 };
  }

  const total = filtered.reduce((sum, item) => sum + item.bestScore, 0);
  return {
    average: Math.round(total / filtered.length),
    attemptedCount: filtered.length,
  };
}
