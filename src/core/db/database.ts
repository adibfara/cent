import Dexie, { type DBCore, type Table } from 'dexie';
import { createInitialSrs } from '../srs/scheduler';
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
  SrsState,
  VideoClip,
} from '../types/entities';
import type { DailyActivity, UserProgress } from '../types/progress';
import { getFeatures } from '../types/taxonomy';

export class AccentTrainerDB extends Dexie {
  videoClips!: Table<VideoClip, string>;
  clipSrs!: Table<ClipSrsRecord, string>;
  hiddenClips!: Table<HiddenClipRecord, string>;
  clipTextOverrides!: Table<ClipTextOverrideRecord, string>;
  loggedSlips!: Table<LoggedSlip, string>;
  recordings!: Table<AudioRecording, string>;
  ratingEvents!: Table<RatingEvent, number>;
  dailyActivity!: Table<DailyActivity, string>;
  userProgress!: Table<UserProgress, 'singleton'>;
  clipAnalyses!: Table<ClipAnalysisRecord, string>;
  clipBestScores!: Table<ClipBestScoreRecord, string>;
  freeSpeechAnalyses!: Table<FreeSpeechAnalysisRecord, string>;
  clipReferenceMaps!: Table<ClipReferenceMapRecord, [string, string]>;

  constructor(name = 'ModernRPAccentTrainerDB') {
    super(name);
    this.version(1).stores({
      practiceItems: 'id, *tags, createdAt',
      videoClips: 'id, speaker, isBookmarked, *tags, createdAt',
      localMedia: 'id, createdAt',
      loggedSlips: 'id, status, createdAt',
      recordings: 'id, kind, sessionNumber, createdAt, auditedAt',
      ratingEvents: '++id, feature, load, rating, source, createdAt',
      dailyActivity: 'date',
      userProgress: 'id',
    });

    this.version(2)
      .stores({
        practiceItems: null,
        localMedia: null,
        videoClips: 'id, speaker, primaryFeat, *secondaryFeats, createdAt',
        loggedSlips: 'id, status, createdAt',
        recordings: 'id, createdAt, auditedAt',
        ratingEvents: '++id, feature, mode, rating, createdAt',
        dailyActivity: 'date',
        userProgress: 'id',
      })
      .upgrade(async (tx) => {
        const now = Date.now();
        await tx
          .table('videoClips')
          .toCollection()
          .modify((clip: Record<string, unknown>) => {
            if (!clip.primaryFeat) {
              const tags = Array.isArray(clip.tags) ? (clip.tags as string[]) : [];
              const feats = getFeatures(tags);
              clip.primaryFeat = feats[0] ?? 'dark-l';
              clip.secondaryFeats = feats.slice(1);
            }
            if (!clip.listenFor && typeof clip.focusNote === 'string') {
              clip.listenFor = clip.focusNote;
            }
            if (!clip.srs) {
              clip.srs = createInitialSrs(now);
            }
            delete clip.tags;
            delete clip.focusNote;
            delete clip.localMediaId;
            delete clip.isBookmarked;
            delete clip.wordTimestamps;
          });

        await tx
          .table('userProgress')
          .toCollection()
          .modify((prog: Record<string, unknown>) => {
            prog.sessionCounter = typeof prog.sessionCounter === 'number' ? prog.sessionCounter : 0;
            prog.streakCount = typeof prog.streakCount === 'number' ? prog.streakCount : 0;
            delete prog.activePhase;
            delete prog.unlockedPhases;
            delete prog.manualPhaseOverrides;
            delete prog.streakFreezes;
            delete prog.lastFreezeCheckDate;
            delete prog.dailyTargetMinutes;
          });
      });

    this.version(3)
      .stores({
        videoClips: 'id, speaker, primaryFeat, *secondaryFeats, createdAt',
        clipSrs: 'clipId',
        hiddenClips: 'clipId',
        loggedSlips: 'id, status, createdAt',
        recordings: 'id, createdAt, auditedAt',
        ratingEvents: '++id, feature, mode, rating, createdAt',
        dailyActivity: 'date',
        userProgress: 'id',
      })
      .upgrade(async (tx) => {
        const now = Date.now();
        const existingClips = await tx.table('videoClips').toArray();
        const srsToPut: ClipSrsRecord[] = [];
        const seedIdsToDelete: string[] = [];

        for (const raw of existingClips as Array<Record<string, unknown>>) {
          const id = String(raw.id ?? '');
          const srs = raw.srs as SrsState | undefined;
          if (srs && ((srs.history?.length ?? 0) > 0 || (srs.repetitions ?? 0) > 0)) {
            srsToPut.push({
              clipId: id,
              srs,
              updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
            });
          }
          if (id.startsWith('seed-clip-')) {
            seedIdsToDelete.push(id);
          }
        }

        if (srsToPut.length > 0) {
          await tx.table('clipSrs').bulkPut(srsToPut);
        }
        if (seedIdsToDelete.length > 0) {
          await tx.table('videoClips').bulkDelete(seedIdsToDelete);
        }

        await tx
          .table('videoClips')
          .toCollection()
          .modify((clip: Record<string, unknown>) => {
            clip.source = 'custom';
            delete clip.speechTab;
          });
      });

    this.version(4).stores({
      videoClips: 'id, speaker, primaryFeat, *secondaryFeats, createdAt',
      clipSrs: 'clipId',
      hiddenClips: 'clipId',
      clipTextOverrides: 'clipId',
      loggedSlips: 'id, status, createdAt',
      recordings: 'id, createdAt, auditedAt',
      ratingEvents: '++id, feature, mode, rating, createdAt',
      dailyActivity: 'date',
      userProgress: 'id',
    });

    this.version(5).stores({
      videoClips: 'id, speaker, primaryFeat, *secondaryFeats, createdAt',
      clipSrs: 'clipId',
      hiddenClips: 'clipId',
      clipTextOverrides: 'clipId',
      loggedSlips: 'id, status, createdAt',
      recordings: 'id, createdAt, auditedAt',
      ratingEvents: '++id, feature, mode, rating, createdAt',
      dailyActivity: 'date',
      userProgress: 'id',
      clipAnalyses: 'id, clipId, createdAt, [clipId+createdAt]',
      clipBestScores: 'clipId, bestScore, updatedAt',
    });

    this.version(6).stores({
      freeSpeechAnalyses: 'id, createdAt',
    });

    this.version(7).stores({
      clipReferenceMaps: '[clipId+promptVersion], clipId, updatedAt',
    });

    this.use({
      stack: 'dbcore',
      name: 'StorageSyncHook',
      create(downlevelDatabase: DBCore): DBCore {
        return {
          ...downlevelDatabase,
          table(tableName: string) {
            const downlevelTable = downlevelDatabase.table(tableName);
            return {
              ...downlevelTable,
              mutate(req) {
                const promise = downlevelTable.mutate(req);
                promise.then(
                  () => {
                    if (suppressDepth === 0) {
                      notifyDbMutation(tableName);
                    }
                  },
                  () => {
                    // Ignore failed mutations
                  },
                );
                return promise;
              },
            };
          },
        };
      },
    });
  }
}

export const ALL_DB_TABLE_NAMES = [
  'videoClips',
  'clipSrs',
  'hiddenClips',
  'clipTextOverrides',
  'loggedSlips',
  'recordings',
  'ratingEvents',
  'dailyActivity',
  'userProgress',
  'clipAnalyses',
  'clipBestScores',
  'freeSpeechAnalyses',
  'clipReferenceMaps',
] as const;

export type DbTableName = (typeof ALL_DB_TABLE_NAMES)[number];

type DbMutationListener = (tableName: string) => void;
const dbMutationListeners = new Set<DbMutationListener>();
let suppressDepth = 0;

function notifyDbMutation(tableName: string): void {
  for (const listener of dbMutationListeners) {
    try {
      listener(tableName);
    } catch {
      // Never let sync listeners break database writes
    }
  }
}

/** Subscribe to any committed mutation across Dexie tables. */
export function subscribeDbMutations(listener: DbMutationListener): () => void {
  dbMutationListeners.add(listener);
  return () => {
    dbMutationListeners.delete(listener);
  };
}

/** Execute a database operation without triggering remote sync mutation hooks. */
export async function runWithoutMutationNotifications<T>(fn: () => Promise<T>): Promise<T> {
  suppressDepth += 1;
  try {
    return await fn();
  } finally {
    suppressDepth -= 1;
  }
}

export const db = new AccentTrainerDB();

export const DEFAULT_USER_PROGRESS: UserProgress = {
  id: 'singleton',
  sessionCounter: 0,
  streakCount: 0,
};
