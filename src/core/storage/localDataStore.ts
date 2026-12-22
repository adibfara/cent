import { MAX_STORED_RECORDINGS } from '../db/actions';
import { db, DEFAULT_USER_PROGRESS, runWithoutMutationNotifications } from '../db/database';
import { computeStreakFromActivities, toLocalDateKey } from '../streak/streakEngine';
import { stripUndefined } from './firestoreDataStore';
import type {
  AudioRecording,
  ClipAnalysisRecord,
  ClipBestScoreRecord,
  ClipReferenceMapRecord,
  ClipSrsRecord,
  ClipTextOverrideRecord,
  FreeSpeechAnalysisRecord,
  HiddenClipRecord,
  LoggedSlip,
  RatingEvent,
  VideoClip,
} from '../types/entities';
import type { DailyActivity, UserProgress } from '../types/progress';
import { getPreferences, setPreferences } from './preferencesStore';
import {
  MAX_SYNC_BLOB_BYTES,
  SNAPSHOT_SCHEMA_VERSION,
  type DataStoreAdapter,
  type SerializedAudioRecording,
  type UserDataSnapshot,
} from './types';

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function blobToBase64(blob: Blob): Promise<string | undefined> {
  if (
    !blob ||
    typeof blob.size !== 'number' ||
    blob.size === 0 ||
    blob.size > MAX_SYNC_BLOB_BYTES
  ) {
    return undefined;
  }

  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    return uint8ArrayToBase64(new Uint8Array(buffer));
  }

  if (typeof FileReader === 'undefined' || typeof Blob === 'undefined' || !(blob instanceof Blob)) {
    return undefined;
  }

  // Fallback for environments where Blob.arrayBuffer may be missing
  return new Promise<string | undefined>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      } else {
        resolve(undefined);
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to encode audio blob'));
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(base64: string, mimeType = 'audio/webm'): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function serializeRecording(
  rec: AudioRecording,
): Promise<SerializedAudioRecording> {
  const { blob, ...rest } = rec;
  const blobBase64 = await blobToBase64(blob);
  return blobBase64 ? { ...rest, blobBase64 } : rest;
}

export function deserializeRecording(rec: SerializedAudioRecording): AudioRecording {
  const { blobBase64, ...rest } = rec;
  const mimeType = rest.mimeType || 'audio/webm';
  const blob = blobBase64 ? base64ToBlob(blobBase64, mimeType) : new Blob([], { type: mimeType });
  return { ...rest, mimeType, blob };
}

export class LocalDataStore implements DataStoreAdapter {
  async readSnapshot(): Promise<UserDataSnapshot> {
    const [
      videoClips,
      clipSrs,
      hiddenClips,
      clipTextOverrides,
      loggedSlips,
      recordingsRaw,
      ratingEvents,
      dailyActivity,
      userProgressRaw,
      clipAnalyses,
      clipBestScores,
      freeSpeechAnalyses,
      clipReferenceMaps,
    ] = await db.transaction(
      'r',
      [
        db.videoClips,
        db.clipSrs,
        db.hiddenClips,
        db.clipTextOverrides,
        db.loggedSlips,
        db.recordings,
        db.ratingEvents,
        db.dailyActivity,
        db.userProgress,
        db.clipAnalyses,
        db.clipBestScores,
        db.freeSpeechAnalyses,
        db.clipReferenceMaps,
      ],
      async () =>
        Promise.all([
          db.videoClips.toArray(),
          db.clipSrs.toArray(),
          db.hiddenClips.toArray(),
          db.clipTextOverrides.toArray(),
          db.loggedSlips.toArray(),
          db.recordings.toArray(),
          db.ratingEvents.toArray(),
          db.dailyActivity.toArray(),
          db.userProgress.get('singleton'),
          db.clipAnalyses.toArray(),
          db.clipBestScores.toArray(),
          db.freeSpeechAnalyses.toArray(),
          db.clipReferenceMaps.toArray(),
        ]),
    );

    const recordings = await Promise.all(recordingsRaw.map(serializeRecording));
    const preferences = getPreferences();

    return {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      updatedAt: Date.now(),
      preferences,
      videoClips,
      clipSrs,
      hiddenClips,
      clipTextOverrides,
      loggedSlips,
      recordings,
      ratingEvents,
      dailyActivity,
      userProgress: userProgressRaw ?? { ...DEFAULT_USER_PROGRESS },
      clipAnalyses,
      clipBestScores,
      freeSpeechAnalyses,
      clipReferenceMaps,
    };
  }

  async writeSnapshot(snapshot: UserDataSnapshot): Promise<void> {
    const recordings: AudioRecording[] = snapshot.recordings.map(deserializeRecording);

    await runWithoutMutationNotifications(async () => {
      await db.transaction(
        'rw',
        [
          db.videoClips,
          db.clipSrs,
          db.hiddenClips,
          db.clipTextOverrides,
          db.loggedSlips,
          db.recordings,
          db.ratingEvents,
          db.dailyActivity,
          db.userProgress,
          db.clipAnalyses,
          db.clipBestScores,
          db.freeSpeechAnalyses,
          db.clipReferenceMaps,
        ],
        async () => {
          await Promise.all([
            db.videoClips.clear(),
            db.clipSrs.clear(),
            db.hiddenClips.clear(),
            db.clipTextOverrides.clear(),
            db.loggedSlips.clear(),
            db.recordings.clear(),
            db.ratingEvents.clear(),
            db.dailyActivity.clear(),
            db.userProgress.clear(),
            db.clipAnalyses.clear(),
            db.clipBestScores.clear(),
            db.freeSpeechAnalyses.clear(),
            db.clipReferenceMaps.clear(),
          ]);

          if (snapshot.videoClips.length > 0) {
            await db.videoClips.bulkPut(snapshot.videoClips);
          }
          if (snapshot.clipSrs.length > 0) {
            await db.clipSrs.bulkPut(snapshot.clipSrs);
          }
          if (snapshot.hiddenClips.length > 0) {
            await db.hiddenClips.bulkPut(snapshot.hiddenClips);
          }
          if (snapshot.clipTextOverrides.length > 0) {
            await db.clipTextOverrides.bulkPut(snapshot.clipTextOverrides);
          }
          if (snapshot.loggedSlips.length > 0) {
            await db.loggedSlips.bulkPut(snapshot.loggedSlips);
          }
          if (recordings.length > 0) {
            await db.recordings.bulkPut(recordings);
          }
          if (snapshot.ratingEvents.length > 0) {
            await db.ratingEvents.bulkPut(snapshot.ratingEvents);
          }
          if (snapshot.dailyActivity.length > 0) {
            await db.dailyActivity.bulkPut(snapshot.dailyActivity);
          }
          await db.userProgress.put(snapshot.userProgress ?? { ...DEFAULT_USER_PROGRESS });
          const analyses = snapshot.clipAnalyses ?? [];
          if (analyses.length > 0) {
            await db.clipAnalyses.bulkPut(analyses);
          }
          const bestScores = snapshot.clipBestScores ?? [];
          if (bestScores.length > 0) {
            await db.clipBestScores.bulkPut(bestScores);
          }
          const freeSpeech = snapshot.freeSpeechAnalyses ?? [];
          if (freeSpeech.length > 0) {
            await db.freeSpeechAnalyses.bulkPut(freeSpeech);
          }
          const referenceMaps = snapshot.clipReferenceMaps ?? [];
          if (referenceMaps.length > 0) {
            await db.clipReferenceMaps.bulkPut(referenceMaps);
          }
        },
      );

      setPreferences(snapshot.preferences, { source: 'remote' });
    });
  }
}

export const localDataStore = new LocalDataStore();

export function isEmptySnapshot(snapshot: UserDataSnapshot | null): boolean {
  if (!snapshot) return true;
  const hasRecords =
    snapshot.videoClips.length > 0 ||
    snapshot.clipSrs.length > 0 ||
    snapshot.hiddenClips.length > 0 ||
    snapshot.clipTextOverrides.length > 0 ||
    snapshot.loggedSlips.length > 0 ||
    snapshot.recordings.length > 0 ||
    snapshot.ratingEvents.length > 0 ||
    snapshot.dailyActivity.length > 0 ||
    (snapshot.clipAnalyses?.length ?? 0) > 0 ||
    (snapshot.clipBestScores?.length ?? 0) > 0 ||
    (snapshot.freeSpeechAnalyses?.length ?? 0) > 0 ||
    (snapshot.clipReferenceMaps?.length ?? 0) > 0;

  if (hasRecords) return false;

  const prog = snapshot.userProgress;
  const hasProgress =
    (prog?.sessionCounter ?? 0) > 0 ||
    (prog?.streakCount ?? 0) > 0 ||
    Boolean(prog?.lastActiveDate);

  if (hasProgress) return false;

  const prefs = snapshot.preferences;
  const hasCustomPrefs =
    prefs.theme !== 'light' ||
    prefs.sessionMode !== 'standard' ||
    prefs.clipLoopEnabled !== false;

  return !hasCustomPrefs;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const val = (value as Record<string, unknown>)[key];
      if (val !== undefined) {
        out[key] = canonicalizeValue(val);
      }
    }
    return out;
  }
  return value;
}

function normalizeSnapshotForComparison(snapshot: UserDataSnapshot): string {
  const cleaned = stripUndefined(snapshot);
  const sortByStr = <T>(arr: T[], keyFn: (x: T) => string) =>
    [...arr].sort((x, y) => keyFn(x).localeCompare(keyFn(y)));

  const normalized = {
    schemaVersion: cleaned.schemaVersion,
    preferences: cleaned.preferences,
    videoClips: sortByStr(cleaned.videoClips, (c) => c.id),
    clipSrs: sortByStr(cleaned.clipSrs, (r) => r.clipId),
    hiddenClips: sortByStr(cleaned.hiddenClips, (r) => r.clipId),
    clipTextOverrides: sortByStr(cleaned.clipTextOverrides, (r) => r.clipId),
    loggedSlips: sortByStr(cleaned.loggedSlips, (s) => s.id),
    recordings: sortByStr(cleaned.recordings, (r) => r.id),
    ratingEvents: sortByStr(
      cleaned.ratingEvents.map(({ id: _id, ...rest }) => rest),
      (ev) =>
        `${ev.createdAt}|${ev.feature}|${ev.mode}|${ev.rating}|${ev.clipId ?? ''}|${ev.durationSec ?? ''}`,
    ),
    dailyActivity: sortByStr(cleaned.dailyActivity, (d) => d.date),
    userProgress: cleaned.userProgress,
    clipAnalyses: sortByStr(cleaned.clipAnalyses ?? [], (a) => a.id),
    clipBestScores: sortByStr(cleaned.clipBestScores ?? [], (b) => b.clipId),
    freeSpeechAnalyses: sortByStr(cleaned.freeSpeechAnalyses ?? [], (a) => a.id),
    clipReferenceMaps: sortByStr(
      cleaned.clipReferenceMaps ?? [],
      (m) => `${m.clipId}::${m.promptVersion}`,
    ),
  };

  return JSON.stringify(canonicalizeValue(normalized));
}

export function areSnapshotsEqual(a: UserDataSnapshot, b: UserDataSnapshot): boolean {
  return normalizeSnapshotForComparison(a) === normalizeSnapshotForComparison(b);
}

function mergeByKey<T>(
  localItems: T[],
  remoteItems: T[],
  getKey: (item: T) => string,
  pickPreferred: (a: T, b: T) => T,
): T[] {
  const map = new Map<string, T>();
  for (const item of remoteItems) {
    map.set(getKey(item), item);
  }
  for (const item of localItems) {
    const key = getKey(item);
    const existing = map.get(key);
    map.set(key, existing ? pickPreferred(item, existing) : item);
  }
  return Array.from(map.values());
}

export function mergeSnapshots(
  local: UserDataSnapshot,
  remote: UserDataSnapshot,
): UserDataSnapshot {
  const videoClips = mergeByKey<VideoClip>(
    local.videoClips,
    remote.videoClips,
    (c) => c.id,
    (a, b) => (a.updatedAt >= b.updatedAt ? a : b),
  );

  const clipSrs = mergeByKey<ClipSrsRecord>(
    local.clipSrs,
    remote.clipSrs,
    (r) => r.clipId,
    (a, b) => {
      if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
      return (a.srs?.history?.length ?? 0) >= (b.srs?.history?.length ?? 0) ? a : b;
    },
  );

  const hiddenClips = mergeByKey<HiddenClipRecord>(
    local.hiddenClips,
    remote.hiddenClips,
    (r) => r.clipId,
    (a, b) => (a.hiddenAt >= b.hiddenAt ? a : b),
  );

  const clipTextOverrides = mergeByKey<ClipTextOverrideRecord>(
    local.clipTextOverrides,
    remote.clipTextOverrides,
    (r) => r.clipId,
    (a, b) => (a.updatedAt >= b.updatedAt ? a : b),
  );

  const loggedSlips = mergeByKey<LoggedSlip>(
    local.loggedSlips,
    remote.loggedSlips,
    (s) => s.id,
    (a, b) => {
      const mergedCount = Math.max(a.count ?? 1, b.count ?? 1);
      if (a.status !== b.status) {
        const chosen = a.status === 'mastered' ? a : b;
        return { ...chosen, count: mergedCount };
      }
      const chosen = (a.updatedAt ?? a.createdAt) >= (b.updatedAt ?? b.createdAt) ? a : b;
      return { ...chosen, count: mergedCount };
    },
  );

  const recordings = mergeByKey<SerializedAudioRecording>(
    local.recordings,
    remote.recordings,
    (r) => r.id,
    (a, b) => {
      const scoreA = (a.auditedAt ? 2 : 0) + (a.blobBase64 ? 1 : 0);
      const scoreB = (b.auditedAt ? 2 : 0) + (b.blobBase64 ? 1 : 0);
      if (scoreA !== scoreB) return scoreA > scoreB ? a : b;
      return (a.auditedAt ?? a.createdAt) >= (b.auditedAt ?? b.createdAt) ? a : b;
    },
  )
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-MAX_STORED_RECORDINGS);

  const ratingEventsMap = new Map<string, RatingEvent>();
  for (const ev of [...remote.ratingEvents, ...local.ratingEvents]) {
    const key = `${ev.createdAt}|${ev.feature}|${ev.mode}|${ev.rating}|${ev.clipId ?? ''}`;
    if (!ratingEventsMap.has(key)) {
      ratingEventsMap.set(key, ev);
    }
  }
  const ratingEvents = Array.from(ratingEventsMap.values())
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((ev, index) => ({ ...ev, id: index + 1 }));

  const dailyActivity = mergeByKey<DailyActivity>(
    local.dailyActivity,
    remote.dailyActivity,
    (d) => d.date,
    (a, b) => ({
      date: a.date,
      sessionsCompleted: Math.max(a.sessionsCompleted, b.sessionsCompleted),
      sprintsCompleted: Math.max(a.sprintsCompleted, b.sprintsCompleted),
      activeSeconds: Math.max(a.activeSeconds, b.activeSeconds),
    }),
  ).sort((a, b) => a.date.localeCompare(b.date));

  const lastActiveDate =
    [local.userProgress.lastActiveDate, remote.userProgress.lastActiveDate]
      .filter((d): d is string => Boolean(d))
      .sort()
      .pop();

  const computedStreak = computeStreakFromActivities(dailyActivity, toLocalDateKey());
  const userProgress: UserProgress = {
    id: 'singleton',
    sessionCounter: Math.max(
      local.userProgress.sessionCounter,
      remote.userProgress.sessionCounter,
    ),
    streakCount:
      dailyActivity.length > 0
        ? computedStreak
        : Math.max(local.userProgress.streakCount, remote.userProgress.streakCount),
    ...(lastActiveDate ? { lastActiveDate } : {}),
  };

  const preferences =
    local.updatedAt >= remote.updatedAt ? local.preferences : remote.preferences;

  const clipAnalyses = mergeByKey<ClipAnalysisRecord>(
    local.clipAnalyses ?? [],
    remote.clipAnalyses ?? [],
    (a) => a.id,
    (a, b) => (a.createdAt >= b.createdAt ? a : b),
  ).sort((a, b) => a.createdAt - b.createdAt);

  const clipBestScores = mergeByKey<ClipBestScoreRecord>(
    local.clipBestScores ?? [],
    remote.clipBestScores ?? [],
    (b) => b.clipId,
    (a, b) => {
      const winner =
        a.bestScore !== b.bestScore
          ? a.bestScore > b.bestScore
            ? a
            : b
          : a.updatedAt >= b.updatedAt
            ? a
            : b;
      return {
        clipId: a.clipId,
        bestScore: winner.bestScore,
        bestAnalysisId: winner.bestAnalysisId,
        attemptsCount: Math.max(a.attemptsCount, b.attemptsCount),
        updatedAt: Math.max(a.updatedAt, b.updatedAt),
      };
    },
  );

  // Ensure any newly merged analyses are accurately reflected in best scores
  const analysisCounts = new Map<string, { count: number; best: ClipAnalysisRecord }>();
  for (const a of clipAnalyses) {
    const entry = analysisCounts.get(a.clipId);
    if (!entry) {
      analysisCounts.set(a.clipId, { count: 1, best: a });
    } else {
      entry.count += 1;
      if (
        a.overallScore > entry.best.overallScore ||
        (a.overallScore === entry.best.overallScore && a.createdAt >= entry.best.createdAt)
      ) {
        entry.best = a;
      }
    }
  }
  const bestMap = new Map(clipBestScores.map((b) => [b.clipId, b]));
  for (const [clipId, info] of analysisCounts.entries()) {
    const existing = bestMap.get(clipId);
    if (!existing) {
      bestMap.set(clipId, {
        clipId,
        bestScore: info.best.overallScore,
        bestAnalysisId: info.best.id,
        attemptsCount: info.count,
        updatedAt: info.best.createdAt,
      });
    } else {
      const isAnalysisBetter = info.best.overallScore > existing.bestScore;
      bestMap.set(clipId, {
        clipId,
        bestScore: isAnalysisBetter ? info.best.overallScore : existing.bestScore,
        bestAnalysisId: isAnalysisBetter ? info.best.id : existing.bestAnalysisId,
        attemptsCount: Math.max(existing.attemptsCount, info.count),
        updatedAt: Math.max(existing.updatedAt, info.best.createdAt),
      });
    }
  }

  const freeSpeechAnalyses = mergeByKey<FreeSpeechAnalysisRecord>(
    local.freeSpeechAnalyses ?? [],
    remote.freeSpeechAnalyses ?? [],
    (a) => a.id,
    (a, b) => (a.createdAt >= b.createdAt ? a : b),
  ).sort((a, b) => a.createdAt - b.createdAt);

  const clipReferenceMaps = mergeByKey<ClipReferenceMapRecord>(
    local.clipReferenceMaps ?? [],
    remote.clipReferenceMaps ?? [],
    (m) => `${m.clipId}::${m.promptVersion}`,
    (a, b) => (a.updatedAt >= b.updatedAt ? a : b),
  ).sort((a, b) =>
    `${a.clipId}::${a.promptVersion}`.localeCompare(`${b.clipId}::${b.promptVersion}`),
  );

  return {
    schemaVersion: Math.max(local.schemaVersion, remote.schemaVersion, SNAPSHOT_SCHEMA_VERSION),
    updatedAt: Date.now(),
    preferences,
    videoClips,
    clipSrs,
    hiddenClips,
    clipTextOverrides,
    loggedSlips,
    recordings,
    ratingEvents,
    dailyActivity,
    userProgress,
    clipAnalyses,
    clipBestScores: Array.from(bestMap.values()),
    freeSpeechAnalyses,
    clipReferenceMaps,
  };
}
