import { DEFAULT_USER_PROGRESS, db } from '../db/database';
import { addDaysToKey, getEffectiveStreak } from '../streak/streakEngine';

let bootPromise: Promise<void> | null = null;

export function resetBootPromiseForTests() {
  bootPromise = null;
}

export async function ensureDatabaseReady(): Promise<void> {
  if (!bootPromise) {
    bootPromise = runBootSequence().catch((err) => {
      bootPromise = null;
      throw err;
    });
  }
  return bootPromise;
}

async function runBootSequence(): Promise<void> {
  const existingProgress = await db.userProgress.get('singleton');
  if (!existingProgress) {
    await db.userProgress.put({ ...DEFAULT_USER_PROGRESS });
    return;
  }

  // Backfill missing dailyActivity entries if a user has an active streak from before heatmap sync
  const effectiveStreak = getEffectiveStreak(existingProgress);
  if (effectiveStreak > 0 && existingProgress.lastActiveDate) {
    const existingCount = await db.dailyActivity.count();
    if (existingCount === 0) {
      const toInsert = Array.from({ length: effectiveStreak }, (_, idx) => ({
        date: addDaysToKey(existingProgress.lastActiveDate!, -idx),
        sessionsCompleted: 1,
        sprintsCompleted: 0,
        activeSeconds: 0,
      }));
      await db.dailyActivity.bulkPut(toInsert);
    }
  }
}
