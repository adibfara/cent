import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../core/db/database';
import { computeAverageBestScore, saveFreeSpeechAnalysis } from '../core/db/actions';
import { isEmptySnapshot, localDataStore, mergeSnapshots } from '../core/storage/localDataStore';
import type { FreeSpeechAnalysisRecord } from '../core/types/entities';

function makeFreeSpeechRecord(
  overrides: Partial<FreeSpeechAnalysisRecord> = {},
): FreeSpeechAnalysisRecord {
  return {
    id: 'fsa-1',
    transcript: 'I walked through the park this morning.',
    modelId: 'gemini-helium',
    overallScore: 80,
    rubric: {
      vowels: 16,
      consonantsAndNonRhoticity: 16,
      stressAndWeakForms: 16,
      linkingAndRhythm: 16,
      intonation: 16,
    },
    verdict: 'Clear Modern RP overall.',
    tips: [],
    createdAt: 1000,
    ...overrides,
  };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('Free Speech storage and sync snapshots', () => {
  it('round-trips a separate Free Speech history without audio, clips, or average-score impact', async () => {
    const record = makeFreeSpeechRecord({ id: 'fsa-roundtrip', createdAt: 2000 });
    await saveFreeSpeechAnalysis(record);

    expect(await db.freeSpeechAnalyses.get(record.id)).toEqual(record);
    expect(await db.recordings.count()).toBe(0);
    expect(await db.clipAnalyses.count()).toBe(0);
    expect(await db.clipBestScores.count()).toBe(0);

    const snapshot = await localDataStore.readSnapshot();
    expect(snapshot.freeSpeechAnalyses).toEqual([record]);
    expect(snapshot.recordings).toEqual([]);
    expect(isEmptySnapshot(snapshot)).toBe(false);
    expect(computeAverageBestScore(snapshot.clipBestScores ?? []).average).toBeNull();

    await db.delete();
    await db.open();
    await localDataStore.writeSnapshot(snapshot);
    expect(await db.freeSpeechAnalyses.toArray()).toEqual([record]);
    expect(await db.recordings.count()).toBe(0);

    // A snapshot containing only Free Speech history must not be treated as empty.
    const onlyFreeSpeech = {
      ...snapshot,
      videoClips: [],
      clipSrs: [],
      hiddenClips: [],
      clipTextOverrides: [],
      loggedSlips: [],
      recordings: [],
      ratingEvents: [],
      dailyActivity: [],
      clipAnalyses: [],
      clipBestScores: [],
    };
    expect(isEmptySnapshot(onlyFreeSpeech)).toBe(false);
  });

  it('merges Free Speech attempts by id across devices without duplicates', () => {
    const local = {
      ...makeEmptySnapshot(),
      freeSpeechAnalyses: [
        makeFreeSpeechRecord({ id: 'shared', overallScore: 82, createdAt: 1000 }),
        makeFreeSpeechRecord({ id: 'local-only', overallScore: 74, createdAt: 3000 }),
      ],
    };
    const remote = {
      ...makeEmptySnapshot(),
      freeSpeechAnalyses: [
        makeFreeSpeechRecord({ id: 'shared', overallScore: 82, createdAt: 1000 }),
        makeFreeSpeechRecord({ id: 'remote-only', overallScore: 90, createdAt: 2000 }),
      ],
    };

    const merged = mergeSnapshots(local, remote);
    expect(merged.freeSpeechAnalyses?.map((a) => a.id)).toEqual([
      'shared',
      'remote-only',
      'local-only',
    ]);
    expect(merged.clipAnalyses).toEqual([]);
    expect(merged.clipBestScores).toEqual([]);
  });
});

function makeEmptySnapshot() {
  return {
    schemaVersion: 1,
    updatedAt: 1000,
    preferences: {
      theme: 'light' as const,
      sessionMode: 'standard' as const,
      clipLoopEnabled: false,
    },
    videoClips: [],
    clipSrs: [],
    hiddenClips: [],
    clipTextOverrides: [],
    loggedSlips: [],
    recordings: [],
    ratingEvents: [],
    dailyActivity: [],
    userProgress: { id: 'singleton' as const, sessionCounter: 0, streakCount: 0 },
    clipAnalyses: [],
    clipBestScores: [],
    freeSpeechAnalyses: [] as FreeSpeechAnalysisRecord[],
  };
}
