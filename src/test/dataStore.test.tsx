import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthContext, type AuthContextValue } from '../core/auth/AuthProvider';
import { db, DEFAULT_USER_PROGRESS } from '../core/db/database';
import { createInitialSrs } from '../core/srs/scheduler';
import { DataStoreManager, SYNCED_UID_STORAGE_KEY } from '../core/storage/dataStoreManager';
import { stripUndefined } from '../core/storage/firestoreDataStore';
import {
  deserializeRecording,
  isEmptySnapshot,
  localDataStore,
  mergeSnapshots,
  serializeRecording,
} from '../core/storage/localDataStore';
import {
  LOOP_STORAGE_KEY,
  SESSION_MODE_STORAGE_KEY,
  setThemePreference,
  THEME_STORAGE_KEY,
} from '../core/storage/preferencesStore';
import {
  MAX_SYNC_BLOB_BYTES,
  SNAPSHOT_SCHEMA_VERSION,
  type DataStoreAdapter,
  type UserDataSnapshot,
} from '../core/storage/types';
import { toLocalDateKey } from '../core/streak/streakEngine';
import { AccountSyncModal } from '../features/account/AccountSyncModal';

function makeEmptySnapshot(overrides: Partial<UserDataSnapshot> = {}): UserDataSnapshot {
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    updatedAt: 1000,
    preferences: {
      theme: 'light',
      sessionMode: 'standard',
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
    userProgress: { ...DEFAULT_USER_PROGRESS },
    ...overrides,
  };
}

class InMemoryRemoteStore implements DataStoreAdapter {
  public snapshot: UserDataSnapshot | null;
  public writeCount = 0;
  private listeners = new Set<(snap: UserDataSnapshot) => void>();

  constructor(initial: UserDataSnapshot | null = null) {
    this.snapshot = initial;
  }

  async readSnapshot(): Promise<UserDataSnapshot | null> {
    return this.snapshot ? structuredClone(this.snapshot) : null;
  }

  async writeSnapshot(snapshot: UserDataSnapshot): Promise<void> {
    this.writeCount += 1;
    this.snapshot = structuredClone(snapshot);
  }

  subscribe(onRemoteChange: (snapshot: UserDataSnapshot) => void): () => void {
    this.listeners.add(onRemoteChange);
    return () => {
      this.listeners.delete(onRemoteChange);
    };
  }

  emitRemoteChange(snapshot: UserDataSnapshot): void {
    this.snapshot = structuredClone(snapshot);
    for (const listener of this.listeners) {
      listener(structuredClone(snapshot));
    }
  }
}

let activeManager: DataStoreManager | null = null;

beforeEach(async () => {
  cleanup();
  window.localStorage.removeItem(THEME_STORAGE_KEY);
  window.localStorage.removeItem(SESSION_MODE_STORAGE_KEY);
  window.localStorage.removeItem(LOOP_STORAGE_KEY);
  window.localStorage.removeItem(SYNCED_UID_STORAGE_KEY);
  await db.delete();
  await db.open();
});

afterEach(() => {
  activeManager?.dispose();
  activeManager = null;
});

describe('Storage Wrapper & Firebase Sync Architecture', () => {
  it('round-trips all 9 Dexie tables (including Blob audio) and all 3 preferences via LocalDataStore', async () => {
    const now = 1_700_000_000_000;
    const srs = createInitialSrs(now);

    await db.videoClips.put({
      id: 'custom-1',
      source: 'custom',
      videoUrl: 'https://youtu.be/abc',
      videoId: 'abc',
      startSec: 1,
      endSec: 5,
      speaker: 'Jane',
      transcript: 'water bottle',
      primaryFeat: 'glottal-t',
      srs,
      createdAt: now,
      updatedAt: now,
    });
    await db.clipSrs.put({ clipId: 'clip-a', srs, updatedAt: now });
    await db.hiddenClips.put({ clipId: 'clip-hidden', hiddenAt: now });
    await db.clipTextOverrides.put({
      clipId: 'clip-a',
      transcript: 'edited text',
      updatedAt: now,
    });
    await db.loggedSlips.put({
      id: 'slip-1',
      wordOrPhrase: 'butter',
      features: ['glottal-t'],
      createdAt: now,
      status: 'queued',
    });
    await db.recordings.put({
      id: 'rec-1',
      promptText: 'Read aloud',
      features: ['dark-l'],
      durationSec: 12,
      mimeType: 'audio/webm',
      blob: new Blob(['hello-audio'], { type: 'audio/webm' }),
      createdAt: now,
    });
    await db.ratingEvents.add({
      id: 1,
      clipId: 'clip-a',
      feature: 'dark-l',
      mode: 'drill',
      rating: 'clean',
      createdAt: now,
    });
    await db.dailyActivity.put({
      date: '2026-12-17',
      sessionsCompleted: 2,
      sprintsCompleted: 1,
      activeSeconds: 320,
    });
    await db.userProgress.put({
      id: 'singleton',
      sessionCounter: 4,
      streakCount: 3,
      lastActiveDate: '2026-12-17',
    });

    setThemePreference('dark', 'local');
    window.localStorage.setItem(SESSION_MODE_STORAGE_KEY, 'express');
    window.localStorage.setItem(LOOP_STORAGE_KEY, 'true');

    const snapshot = await localDataStore.readSnapshot();
    expect(snapshot.preferences).toEqual({
      theme: 'dark',
      sessionMode: 'express',
      clipLoopEnabled: true,
    });
    expect(snapshot.videoClips).toHaveLength(1);
    expect(snapshot.clipSrs).toHaveLength(1);
    expect(snapshot.hiddenClips).toHaveLength(1);
    expect(snapshot.clipTextOverrides).toHaveLength(1);
    expect(snapshot.loggedSlips).toHaveLength(1);
    expect(snapshot.recordings).toHaveLength(1);
    expect(snapshot.ratingEvents).toHaveLength(1);
    expect(snapshot.dailyActivity).toHaveLength(1);
    expect(snapshot.userProgress.sessionCounter).toBe(4);

    // Also verify Blob <-> base64 recording serialization directly (fake-indexeddb strips jsdom Blob prototypes)
    const serializedWithAudio = await serializeRecording({
      id: 'rec-blob',
      promptText: 'Read aloud',
      features: ['dark-l'],
      durationSec: 12,
      mimeType: 'audio/webm',
      blob: new Blob(['hello-audio'], { type: 'audio/webm' }),
      createdAt: now,
    });
    expect(serializedWithAudio.blobBase64).toBeTruthy();
    const deserializedWithAudio = deserializeRecording(serializedWithAudio);
    expect(deserializedWithAudio.blob).toBeInstanceOf(Blob);
    expect(deserializedWithAudio.blob.size).toBe(11);

    // Wipe local DB and prefs, then hydrate from snapshot (preserving blobBase64)
    await db.delete();
    await db.open();
    window.localStorage.clear();

    await localDataStore.writeSnapshot({
      ...snapshot,
      recordings: [serializedWithAudio],
    });

    expect(await db.videoClips.count()).toBe(1);
    expect(await db.clipSrs.count()).toBe(1);
    expect(await db.hiddenClips.count()).toBe(1);
    expect(await db.clipTextOverrides.count()).toBe(1);
    expect(await db.loggedSlips.count()).toBe(1);
    expect(await db.ratingEvents.count()).toBe(1);
    expect(await db.dailyActivity.count()).toBe(1);
    expect((await db.userProgress.get('singleton'))?.sessionCounter).toBe(4);

    const restoredRec = await db.recordings.get('rec-blob');
    expect(restoredRec).toBeDefined();

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(window.localStorage.getItem(SESSION_MODE_STORAGE_KEY)).toBe('express');
    expect(window.localStorage.getItem(LOOP_STORAGE_KEY)).toBe('true');
  });

  it('skips base64 encoding for oversized recordings > MAX_SYNC_BLOB_BYTES while preserving metadata', async () => {
    const bigBytes = new Uint8Array(MAX_SYNC_BLOB_BYTES + 100);
    const serialized = await serializeRecording({
      id: 'rec-huge',
      features: ['dark-l'],
      durationSec: 60,
      mimeType: 'audio/webm',
      blob: new Blob([bigBytes], { type: 'audio/webm' }),
      createdAt: Date.now(),
    });

    expect(serialized.id).toBe('rec-huge');
    expect(serialized.blobBase64).toBeUndefined();
  });

  it('merges local and remote snapshots deterministically across tables and preferences', () => {
    const today = toLocalDateKey();
    const local = makeEmptySnapshot({
      updatedAt: 5000,
      preferences: { theme: 'dark', sessionMode: 'express', clipLoopEnabled: true },
      loggedSlips: [
        {
          id: 'slip-shared',
          wordOrPhrase: 'water',
          features: ['glottal-t'],
          createdAt: 1000,
          status: 'queued',
        },
        {
          id: 'slip-local',
          wordOrPhrase: 'little',
          features: ['dark-l'],
          createdAt: 2000,
          status: 'queued',
        },
      ],
      ratingEvents: [
        { id: 1, feature: 'dark-l', mode: 'drill', rating: 'clean', createdAt: 1000 },
      ],
      dailyActivity: [
        { date: today, sessionsCompleted: 1, sprintsCompleted: 2, activeSeconds: 120 },
      ],
      userProgress: { id: 'singleton', sessionCounter: 3, streakCount: 1, lastActiveDate: today },
    });

    const remote = makeEmptySnapshot({
      updatedAt: 4000,
      preferences: { theme: 'light', sessionMode: 'standard', clipLoopEnabled: false },
      loggedSlips: [
        {
          id: 'slip-shared',
          wordOrPhrase: 'water',
          features: ['glottal-t'],
          createdAt: 1000,
          status: 'mastered',
        },
        {
          id: 'slip-remote',
          wordOrPhrase: 'car',
          features: ['linking-r'],
          createdAt: 1500,
          status: 'queued',
        },
      ],
      ratingEvents: [
        { id: 1, feature: 'dark-l', mode: 'drill', rating: 'clean', createdAt: 1000 },
        { id: 2, feature: 'glottal-t', mode: 'live', rating: 'shaky', createdAt: 2000 },
      ],
      dailyActivity: [
        { date: today, sessionsCompleted: 3, sprintsCompleted: 1, activeSeconds: 90 },
      ],
      userProgress: { id: 'singleton', sessionCounter: 5, streakCount: 2, lastActiveDate: today },
    });

    expect(isEmptySnapshot(makeEmptySnapshot())).toBe(true);
    expect(isEmptySnapshot(local)).toBe(false);

    const merged = mergeSnapshots(local, remote);
    expect(merged.loggedSlips).toHaveLength(3);
    expect(merged.loggedSlips.find((s) => s.id === 'slip-shared')?.status).toBe('mastered');
    expect(merged.ratingEvents).toHaveLength(2);
    expect(merged.dailyActivity).toEqual([
      { date: today, sessionsCompleted: 3, sprintsCompleted: 2, activeSeconds: 120 },
    ]);
    expect(merged.userProgress.sessionCounter).toBe(5);
    expect(merged.userProgress.streakCount).toBe(1);
    expect(merged.preferences).toEqual(local.preferences);
  });

  it('transfers local data to an empty cloud account automatically on attach', async () => {
    await db.loggedSlips.put({
      id: 'slip-local-only',
      wordOrPhrase: 'better',
      features: ['glottal-t'],
      createdAt: 1000,
      status: 'queued',
    });

    const remote = new InMemoryRemoteStore(null);
    activeManager = new DataStoreManager(localDataStore, 10);

    await activeManager.attachRemote(remote);

    expect(activeManager.getState().status).toBe('synced');
    expect(remote.writeCount).toBe(1);
    expect(remote.snapshot?.loggedSlips.map((s) => s.id)).toEqual(['slip-local-only']);
  });

  it('hydrates an empty local device from cloud data without echo-writing back to remote', async () => {
    const remoteData = makeEmptySnapshot({
      updatedAt: 9000,
      preferences: { theme: 'dark', sessionMode: 'express', clipLoopEnabled: true },
      loggedSlips: [
        {
          id: 'slip-from-cloud',
          wordOrPhrase: 'bath',
          features: ['trap-a'],
          createdAt: 1000,
          status: 'queued',
        },
      ],
      userProgress: { id: 'singleton', sessionCounter: 7, streakCount: 2, lastActiveDate: '2026-12-17' },
    });

    const remote = new InMemoryRemoteStore(remoteData);
    activeManager = new DataStoreManager(localDataStore, 10);

    await activeManager.attachRemote(remote);
    await new Promise((r) => setTimeout(r, 40));

    expect(activeManager.getState().status).toBe('synced');
    expect(remote.writeCount).toBe(0);
    expect((await db.loggedSlips.get('slip-from-cloud'))?.wordOrPhrase).toBe('bath');
    expect((await db.userProgress.get('singleton'))?.sessionCounter).toBe(7);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(window.localStorage.getItem(SESSION_MODE_STORAGE_KEY)).toBe('express');
    expect(window.localStorage.getItem(LOOP_STORAGE_KEY)).toBe('true');
  });

  it('detects conflicts when both local and cloud have data and supports merge / push-local / pull-cloud', async () => {
    await db.loggedSlips.put({
      id: 'local-slip',
      wordOrPhrase: 'bottle',
      features: ['glottal-t'],
      createdAt: 1000,
      status: 'queued',
    });

    const remoteInitial = makeEmptySnapshot({
      updatedAt: 2000,
      loggedSlips: [
        {
          id: 'cloud-slip',
          wordOrPhrase: 'world',
          features: ['dark-l'],
          createdAt: 1200,
          status: 'queued',
        },
      ],
    });

    const remote = new InMemoryRemoteStore(remoteInitial);
    activeManager = new DataStoreManager(localDataStore, 10);

    await activeManager.attachRemote(remote);
    expect(activeManager.getState().status).toBe('conflict');
    expect(activeManager.getState().pendingConflict).not.toBeNull();

    // Test merge resolution
    await activeManager.resolveConflict('merge');
    expect(activeManager.getState().status).toBe('synced');
    expect(await db.loggedSlips.count()).toBe(2);
    expect(remote.snapshot?.loggedSlips).toHaveLength(2);

    // Test push-local resolution
    await db.delete();
    await db.open();
    await db.loggedSlips.put({
      id: 'device-only-slip',
      wordOrPhrase: 'butter',
      features: ['glottal-t'],
      createdAt: 3000,
      status: 'queued',
    });
    const remote2 = new InMemoryRemoteStore(remoteInitial);
    await activeManager.attachRemote(remote2);
    expect(activeManager.getState().status).toBe('conflict');
    await activeManager.resolveConflict('push-local');
    expect(activeManager.getState().status).toBe('synced');
    expect(remote2.snapshot?.loggedSlips.map((s) => s.id)).toEqual(['device-only-slip']);

    // Test pull-cloud resolution
    const remote3 = new InMemoryRemoteStore(remoteInitial);
    await activeManager.attachRemote(remote3);
    expect(activeManager.getState().status).toBe('conflict');
    await activeManager.resolveConflict('pull-cloud');
    expect(activeManager.getState().status).toBe('synced');
    expect((await db.loggedSlips.toArray()).map((s) => s.id)).toEqual(['cloud-slip']);
  });

  it('automatically syncs Dexie mutations and preference writes via wrapper hooks, and applies remote updates', async () => {
    const remote = new InMemoryRemoteStore(null);
    activeManager = new DataStoreManager(localDataStore, 15);
    await activeManager.attachRemote(remote);
    const writesAfterAttach = remote.writeCount;

    // Mutate Dexie directly (just like existing screens/actions do)
    await db.loggedSlips.put({
      id: 'auto-synced-slip',
      wordOrPhrase: 'schedule',
      features: ['clusters'],
      createdAt: Date.now(),
      status: 'queued',
    });

    await new Promise((r) => setTimeout(r, 80));
    expect(remote.writeCount).toBeGreaterThan(writesAfterAttach);
    expect(remote.snapshot?.loggedSlips.some((s) => s.id === 'auto-synced-slip')).toBe(true);

    // Mutate a preference via preferencesStore
    const writesBeforePref = remote.writeCount;
    setThemePreference('dark', 'local');
    await new Promise((r) => setTimeout(r, 80));
    expect(remote.writeCount).toBeGreaterThan(writesBeforePref);
    expect(remote.snapshot?.preferences.theme).toBe('dark');

    // Emit a remote update from another device; should update local without echo-writing back
    const writesBeforeRemoteEmit = remote.writeCount;
    remote.emitRemoteChange(
      makeEmptySnapshot({
        updatedAt: Date.now() + 5000,
        preferences: { theme: 'light', sessionMode: 'express', clipLoopEnabled: false },
        loggedSlips: [
          {
            id: 'peer-device-slip',
            wordOrPhrase: 'garden',
            features: ['linking-r'],
            createdAt: Date.now(),
            status: 'queued',
          },
        ],
      }),
    );

    await new Promise((r) => setTimeout(r, 80));
    expect(remote.writeCount).toBe(writesBeforeRemoteEmit);
    expect(await db.loggedSlips.get('peer-device-slip')).toBeDefined();
    expect(window.localStorage.getItem(SESSION_MODE_STORAGE_KEY)).toBe('express');
  });

  it('stripUndefined removes undefined fields recursively for Firestore compatibility', () => {
    const cleaned = stripUndefined({
      id: 'clip-1',
      speaker: undefined,
      nested: { a: 1, b: undefined },
      list: [{ x: 1, y: undefined }],
    });
    expect(cleaned).toEqual({
      id: 'clip-1',
      nested: { a: 1 },
      list: [{ x: 1 }],
    });
    expect('speaker' in cleaned).toBe(false);
  });

  it('renders AccountSyncModal for signed-out, unconfigured, and conflict states', async () => {
    const user = userEvent.setup();
    const resolveConflict = vi.fn().mockResolvedValue(undefined);
    const signInWithGoogle = vi.fn().mockResolvedValue(undefined);

    const baseAuth: AuthContextValue = {
      user: null,
      loading: false,
      isConfigured: true,
      authError: null,
      syncState: {
        status: 'offline',
        lastSyncedAt: null,
        errorMessage: null,
        pendingConflict: null,
        isConnected: false,
      },
      signInWithGoogle,
      signOut: vi.fn().mockResolvedValue(undefined),
      syncNow: vi.fn().mockResolvedValue(undefined),
      resolveConflict,
      clearAuthError: vi.fn(),
    };

    const { rerender } = render(
      <AuthContext.Provider value={baseAuth}>
        <AccountSyncModal open={true} onClose={vi.fn()} />
      </AuthContext.Provider>,
    );

    const googleBtn = screen.getByRole('button', { name: /Continue with Google/i });
    await user.click(googleBtn);
    expect(signInWithGoogle).toHaveBeenCalledTimes(1);

    // Conflict state
    rerender(
      <AuthContext.Provider
        value={{
          ...baseAuth,
          user: {
            uid: 'u1',
            email: 'user@example.com',
            displayName: 'Test User',
            photoURL: null,
          },
          syncState: {
            status: 'conflict',
            lastSyncedAt: null,
            errorMessage: null,
            pendingConflict: {
              local: makeEmptySnapshot(),
              remote: makeEmptySnapshot({
                userProgress: { id: 'singleton', sessionCounter: 2, streakCount: 1 },
              }),
            },
            isConnected: true,
          },
        }}
      >
        <AccountSyncModal open={true} onClose={vi.fn()} />
      </AuthContext.Provider>,
    );

    expect(screen.getByText(/Data exists both locally and in the cloud/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Merge Local & Cloud/i }));
    expect(resolveConflict).toHaveBeenCalledWith('merge');
  });

  it('attaches without conflict when local and remote snapshots contain identical data', async () => {
    const now = 1_700_000_000_000;
    await db.loggedSlips.put({
      id: 'slip-same',
      wordOrPhrase: 'water',
      features: ['glottal-t'],
      createdAt: now,
      status: 'queued',
      count: 2,
    });
    await db.userProgress.put({
      id: 'singleton',
      sessionCounter: 4,
      streakCount: 1,
      lastActiveDate: '2026-12-18',
    });

    const remoteData = makeEmptySnapshot({
      updatedAt: now + 99999,
      loggedSlips: [
        {
          id: 'slip-same',
          wordOrPhrase: 'water',
          features: ['glottal-t'],
          createdAt: now,
          status: 'queued',
          count: 2,
        },
      ],
      userProgress: {
        id: 'singleton',
        sessionCounter: 4,
        streakCount: 1,
        lastActiveDate: '2026-12-18',
      },
    });

    const remote = new InMemoryRemoteStore(remoteData);
    activeManager = new DataStoreManager(localDataStore, 10);

    await activeManager.attachRemote(remote, 'uid-identical');

    expect(activeManager.getState().status).toBe('synced');
    expect(activeManager.getState().pendingConflict).toBeNull();
  });

  it('treats server as authoritative without conflict when re-attaching a known accountId', async () => {
    await db.loggedSlips.put({
      id: 'stale-local-slip',
      wordOrPhrase: 'stale',
      features: ['dark-l'],
      createdAt: 1000,
      status: 'queued',
    });

    const remoteData = makeEmptySnapshot({
      updatedAt: 5000,
      loggedSlips: [
        {
          id: 'server-slip',
          wordOrPhrase: 'authoritative',
          features: ['clusters'],
          createdAt: 2000,
          status: 'queued',
          count: 3,
        },
      ],
    });

    window.localStorage.setItem(SYNCED_UID_STORAGE_KEY, 'uid-returning');
    const remote = new InMemoryRemoteStore(remoteData);
    activeManager = new DataStoreManager(localDataStore, 10);

    await activeManager.attachRemote(remote, 'uid-returning');

    expect(activeManager.getState().status).toBe('synced');
    expect(activeManager.getState().pendingConflict).toBeNull();
    expect((await db.loggedSlips.toArray()).map((s) => s.id)).toEqual(['server-slip']);
  });
});
