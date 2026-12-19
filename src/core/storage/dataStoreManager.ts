import { subscribeDbMutations } from '../db/database';
import {
  areSnapshotsEqual,
  isEmptySnapshot,
  localDataStore,
  mergeSnapshots,
} from './localDataStore';
import { subscribePreferences } from './preferencesStore';
import type {
  ConflictResolutionStrategy,
  DataStoreAdapter,
  SyncState,
  UserDataSnapshot,
} from './types';

const DEFAULT_SYNC_DEBOUNCE_MS = 200;
export const SYNCED_UID_STORAGE_KEY = 'cent:synced-uid';

function getSyncedAccountId(): string | null {
  try {
    return typeof window !== 'undefined'
      ? window.localStorage.getItem(SYNCED_UID_STORAGE_KEY)
      : null;
  } catch {
    return null;
  }
}

function setSyncedAccountId(accountId: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SYNCED_UID_STORAGE_KEY, accountId);
    }
  } catch {
    // ignore storage errors
  }
}

function clearStoredSyncedAccountId(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(SYNCED_UID_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export type SyncStateListener = (state: SyncState) => void;

export class DataStoreManager {
  private readonly local: DataStoreAdapter;
  private readonly debounceMs: number;
  private remote: DataStoreAdapter | null = null;
  private remoteUnsubscribe: (() => void) | null = null;
  private dbUnsubscribe: (() => void) | null = null;
  private prefsUnsubscribe: (() => void) | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private syncInFlight: Promise<void> | null = null;
  private pendingPushAfterCurrent = false;
  private attachGeneration = 0;
  private activeAccountId: string | null = null;
  private pageHideHandler: (() => void) | null = null;
  private visibilityChangeHandler: (() => void) | null = null;

  private state: SyncState = {
    status: 'offline',
    lastSyncedAt: null,
    errorMessage: null,
    pendingConflict: null,
    isConnected: false,
  };

  private readonly stateListeners = new Set<SyncStateListener>();

  constructor(local: DataStoreAdapter = localDataStore, debounceMs = DEFAULT_SYNC_DEBOUNCE_MS) {
    this.local = local;
    this.debounceMs = debounceMs;
    this.startLocalObservers();
  }

  private startLocalObservers(): void {
    if (!this.dbUnsubscribe) {
      this.dbUnsubscribe = subscribeDbMutations(() => {
        this.schedulePush();
      });
    }
    if (!this.prefsUnsubscribe) {
      this.prefsUnsubscribe = subscribePreferences((event) => {
        if (event.source === 'local') {
          this.schedulePush();
        }
      });
    }
    if (typeof window !== 'undefined' && !this.pageHideHandler) {
      this.pageHideHandler = () => {
        this.flushPendingPush();
      };
      window.addEventListener('pagehide', this.pageHideHandler);
    }
    if (typeof document !== 'undefined' && !this.visibilityChangeHandler) {
      this.visibilityChangeHandler = () => {
        if (document.visibilityState === 'hidden') {
          this.flushPendingPush();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityChangeHandler);
    }
  }

  private flushPendingPush(): void {
    if (
      this.debounceTimer !== null &&
      this.remote &&
      this.state.status !== 'conflict' &&
      this.state.status !== 'connecting'
    ) {
      this.clearDebounce();
      void this.pushLocalToRemote();
    }
  }

  clearSyncedAccountId(): void {
    clearStoredSyncedAccountId();
  }

  getState(): SyncState {
    return this.state;
  }

  subscribeState(listener: SyncStateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private setState(partial: Partial<SyncState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.stateListeners) {
      try {
        listener(this.state);
      } catch {
        // ignore listener errors
      }
    }
  }

  private clearDebounce(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private schedulePush(): void {
    if (!this.remote) return;
    if (this.state.status === 'conflict' || this.state.status === 'connecting') return;

    this.clearDebounce();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.pushLocalToRemote();
    }, this.debounceMs);
  }

  async attachRemote(remote: DataStoreAdapter, accountId?: string): Promise<void> {
    this.detachRemote();
    this.startLocalObservers();

    const gen = ++this.attachGeneration;
    this.remote = remote;
    this.activeAccountId = accountId ?? null;
    const isReturningAccount = Boolean(accountId) && getSyncedAccountId() === accountId;

    this.setState({
      status: 'connecting',
      errorMessage: null,
      pendingConflict: null,
      isConnected: true,
    });

    try {
      const [localSnapshot, remoteSnapshot] = await Promise.all([
        this.local.readSnapshot(),
        remote.readSnapshot(),
      ]);

      if (gen !== this.attachGeneration || this.remote !== remote) return;

      const safeLocal = localSnapshot ?? {
        schemaVersion: 1,
        updatedAt: Date.now(),
        preferences: { theme: 'light', sessionMode: 'standard', clipLoopEnabled: false },
        videoClips: [],
        clipSrs: [],
        hiddenClips: [],
        clipTextOverrides: [],
        loggedSlips: [],
        recordings: [],
        ratingEvents: [],
        dailyActivity: [],
        userProgress: { id: 'singleton', sessionCounter: 0, streakCount: 0 },
        clipAnalyses: [],
        clipBestScores: [],
        freeSpeechAnalyses: [],
      };

      const localEmpty = isEmptySnapshot(safeLocal);
      const remoteEmpty = isEmptySnapshot(remoteSnapshot);

      if (remoteEmpty && !localEmpty) {
        this.setState({ status: 'syncing' });
        await remote.writeSnapshot({ ...safeLocal, updatedAt: Date.now() });
        if (gen !== this.attachGeneration) return;
        if (accountId) setSyncedAccountId(accountId);
        this.setState({
          status: 'synced',
          lastSyncedAt: Date.now(),
          errorMessage: null,
          pendingConflict: null,
        });
      } else if (!remoteEmpty && localEmpty && remoteSnapshot) {
        this.setState({ status: 'syncing' });
        await this.local.writeSnapshot(remoteSnapshot);
        if (gen !== this.attachGeneration) return;
        if (accountId) setSyncedAccountId(accountId);
        this.setState({
          status: 'synced',
          lastSyncedAt: Date.now(),
          errorMessage: null,
          pendingConflict: null,
        });
      } else if (!remoteEmpty && !localEmpty && remoteSnapshot) {
        if (isReturningAccount) {
          this.setState({ status: 'syncing' });
          await this.local.writeSnapshot(remoteSnapshot);
          if (gen !== this.attachGeneration) return;
          this.setState({
            status: 'synced',
            lastSyncedAt: Date.now(),
            errorMessage: null,
            pendingConflict: null,
          });
        } else if (areSnapshotsEqual(safeLocal, remoteSnapshot)) {
          if (accountId) setSyncedAccountId(accountId);
          this.setState({
            status: 'synced',
            lastSyncedAt: Date.now(),
            errorMessage: null,
            pendingConflict: null,
          });
        } else {
          this.setState({
            status: 'conflict',
            pendingConflict: { local: safeLocal, remote: remoteSnapshot },
            errorMessage: null,
          });
          return;
        }
      } else {
        // Both local and remote are empty
        if (accountId) setSyncedAccountId(accountId);
        this.setState({
          status: 'synced',
          lastSyncedAt: Date.now(),
          errorMessage: null,
          pendingConflict: null,
        });
      }

      this.subscribeToRemote(remote, gen);
    } catch (err) {
      if (gen !== this.attachGeneration) return;
      this.setState({
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'Failed to connect cloud sync.',
      });
    }
  }

  private subscribeToRemote(remote: DataStoreAdapter, gen: number): void {
    if (!remote.subscribe || this.remoteUnsubscribe) return;
    this.remoteUnsubscribe = remote.subscribe((remoteSnapshot) => {
      if (gen !== this.attachGeneration || this.remote !== remote) return;
      if (this.state.status === 'conflict') return;
      void this.applyRemoteUpdate(remoteSnapshot, gen);
    });
  }

  private async applyRemoteUpdate(
    remoteSnapshot: UserDataSnapshot,
    gen: number,
  ): Promise<void> {
    if (gen !== this.attachGeneration) return;
    this.clearDebounce();
    this.setState({ status: 'syncing', errorMessage: null });
    try {
      await this.local.writeSnapshot(remoteSnapshot);
      if (gen !== this.attachGeneration) return;
      this.setState({
        status: 'synced',
        lastSyncedAt: Date.now(),
        errorMessage: null,
      });
    } catch (err) {
      if (gen !== this.attachGeneration) return;
      this.setState({
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'Failed to apply cloud update.',
      });
    }
  }

  async resolveConflict(strategy: ConflictResolutionStrategy): Promise<void> {
    const remote = this.remote;
    const conflict = this.state.pendingConflict;
    if (!remote || !conflict) return;

    const gen = this.attachGeneration;
    this.setState({ status: 'syncing', errorMessage: null });

    try {
      if (strategy === 'merge') {
        const merged = mergeSnapshots(conflict.local, conflict.remote);
        await this.local.writeSnapshot(merged);
        await remote.writeSnapshot(merged);
      } else if (strategy === 'push-local') {
        await remote.writeSnapshot({ ...conflict.local, updatedAt: Date.now() });
      } else {
        await this.local.writeSnapshot(conflict.remote);
      }

      if (gen !== this.attachGeneration) return;
      if (this.activeAccountId) {
        setSyncedAccountId(this.activeAccountId);
      }
      this.setState({
        status: 'synced',
        lastSyncedAt: Date.now(),
        pendingConflict: null,
        errorMessage: null,
      });
      this.subscribeToRemote(remote, gen);
    } catch (err) {
      if (gen !== this.attachGeneration) return;
      this.setState({
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'Failed to resolve sync conflict.',
      });
    }
  }

  async pushLocalToRemote(): Promise<void> {
    const remote = this.remote;
    if (!remote || this.state.status === 'conflict') return;

    if (this.syncInFlight) {
      this.pendingPushAfterCurrent = true;
      await this.syncInFlight;
      return;
    }

    const gen = this.attachGeneration;
    const run = async () => {
      this.setState({ status: 'syncing', errorMessage: null });
      try {
        const snapshot = await this.local.readSnapshot();
        if (snapshot && gen === this.attachGeneration && this.remote === remote) {
          await remote.writeSnapshot({ ...snapshot, updatedAt: Date.now() });
          if (gen === this.attachGeneration) {
            this.setState({
              status: 'synced',
              lastSyncedAt: Date.now(),
              errorMessage: null,
            });
          }
        }
      } catch (err) {
        if (gen === this.attachGeneration) {
          this.setState({
            status: 'error',
            errorMessage: err instanceof Error ? err.message : 'Failed to sync changes to cloud.',
          });
        }
      }
    };

    this.syncInFlight = run();
    try {
      await this.syncInFlight;
    } finally {
      this.syncInFlight = null;
      if (this.pendingPushAfterCurrent) {
        this.pendingPushAfterCurrent = false;
        if (this.remote && gen === this.attachGeneration && this.getState().status !== 'conflict') {
          await this.pushLocalToRemote();
        }
      }
    }
  }

  async syncNow(): Promise<void> {
    this.clearDebounce();
    await this.pushLocalToRemote();
  }

  detachRemote(): void {
    this.attachGeneration += 1;
    this.clearDebounce();
    this.pendingPushAfterCurrent = false;
    if (this.remoteUnsubscribe) {
      this.remoteUnsubscribe();
      this.remoteUnsubscribe = null;
    }
    this.remote = null;
    this.activeAccountId = null;
    this.setState({
      status: 'offline',
      errorMessage: null,
      pendingConflict: null,
      isConnected: false,
    });
  }

  dispose(): void {
    this.detachRemote();
    if (this.dbUnsubscribe) {
      this.dbUnsubscribe();
      this.dbUnsubscribe = null;
    }
    if (this.prefsUnsubscribe) {
      this.prefsUnsubscribe();
      this.prefsUnsubscribe = null;
    }
    if (typeof window !== 'undefined' && this.pageHideHandler) {
      window.removeEventListener('pagehide', this.pageHideHandler);
      this.pageHideHandler = null;
    }
    if (typeof document !== 'undefined' && this.visibilityChangeHandler) {
      document.removeEventListener('visibilitychange', this.visibilityChangeHandler);
      this.visibilityChangeHandler = null;
    }
    this.stateListeners.clear();
  }
}

export const dataStoreManager = new DataStoreManager(localDataStore);
