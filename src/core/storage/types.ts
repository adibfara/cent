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
import type { DailyActivity, SessionMode, UserProgress } from '../types/progress';

export type ThemePreference = 'light' | 'dark';

/** Raw audio blobs larger than 700 KB are skipped during cloud serialization to stay under Firestore's 1 MiB document limit. */
export const MAX_SYNC_BLOB_BYTES = 700_000;

export const SNAPSHOT_SCHEMA_VERSION = 1;

export interface UserPreferences {
  theme: ThemePreference;
  sessionMode: SessionMode;
  clipLoopEnabled: boolean;
}

export interface SerializedAudioRecording extends Omit<AudioRecording, 'blob'> {
  blobBase64?: string;
}

export interface UserDataSnapshot {
  schemaVersion: number;
  updatedAt: number;
  preferences: UserPreferences;
  videoClips: VideoClip[];
  clipSrs: ClipSrsRecord[];
  hiddenClips: HiddenClipRecord[];
  clipTextOverrides: ClipTextOverrideRecord[];
  loggedSlips: LoggedSlip[];
  recordings: SerializedAudioRecording[];
  ratingEvents: RatingEvent[];
  dailyActivity: DailyActivity[];
  userProgress: UserProgress;
  clipAnalyses?: ClipAnalysisRecord[];
  clipBestScores?: ClipBestScoreRecord[];
  freeSpeechAnalyses?: FreeSpeechAnalysisRecord[];
  clipReferenceMaps?: ClipReferenceMapRecord[];
}

export interface DataStoreAdapter {
  readSnapshot(): Promise<UserDataSnapshot | null>;
  writeSnapshot(snapshot: UserDataSnapshot): Promise<void>;
  subscribe?(onRemoteChange: (snapshot: UserDataSnapshot) => void): () => void;
}

export type SyncStatus =
  | 'offline'
  | 'connecting'
  | 'syncing'
  | 'synced'
  | 'conflict'
  | 'error';

export type ConflictResolutionStrategy = 'merge' | 'push-local' | 'pull-cloud';

export interface SyncConflict {
  local: UserDataSnapshot;
  remote: UserDataSnapshot;
}

export interface SyncState {
  status: SyncStatus;
  lastSyncedAt: number | null;
  errorMessage: string | null;
  pendingConflict: SyncConflict | null;
  isConnected: boolean;
}
