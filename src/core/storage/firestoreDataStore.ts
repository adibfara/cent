import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { DEFAULT_USER_PROGRESS } from '../db/database';
import type {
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
import { getFirebaseDb } from './firebaseConfig';
import {
  SNAPSHOT_SCHEMA_VERSION,
  type DataStoreAdapter,
  type SerializedAudioRecording,
  type UserDataSnapshot,
  type UserPreferences,
} from './types';

const SYNCED_TABLE_DOCS = [
  'videoClips',
  'clipSrs',
  'hiddenClips',
  'clipTextOverrides',
  'loggedSlips',
  'ratingEvents',
  'dailyActivity',
  'clipAnalyses',
  'clipBestScores',
  'freeSpeechAnalyses',
  'clipReferenceMaps',
] as const;

type SyncedTableDocName = (typeof SYNCED_TABLE_DOCS)[number];

interface FirestoreRootDoc {
  schemaVersion: number;
  updatedAt: number;
  lastDeviceId?: string;
  preferences?: UserPreferences;
  userProgress?: UserProgress;
}

interface FirestoreTableDoc<T = unknown> {
  items?: T[];
  updatedAt?: number;
}

/** Recursively strips `undefined` object properties because Firestore rejects `undefined` values. */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        cleaned[key] = stripUndefined(val);
      }
    }
    return cleaned as T;
  }
  return value;
}

function createDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const DEFAULT_PREFS: UserPreferences = {
  theme: 'light',
  sessionMode: 'standard',
  clipLoopEnabled: false,
};

export class FirestoreDataStore implements DataStoreAdapter {
  private readonly uid: string;
  private readonly firestore: Firestore;
  private readonly deviceId: string;
  private lastKnownUpdatedAt = 0;

  constructor(uid: string, firestore?: Firestore, deviceId = createDeviceId()) {
    const resolved = firestore ?? getFirebaseDb();
    if (!resolved) {
      throw new Error('Firebase Firestore is not configured.');
    }
    this.uid = uid;
    this.firestore = resolved;
    this.deviceId = deviceId;
  }

  private userDocRef() {
    return doc(this.firestore, 'users', this.uid);
  }

  private tablesCollectionRef() {
    return collection(this.firestore, 'users', this.uid, 'tables');
  }

  private recordingsCollectionRef() {
    return collection(this.firestore, 'users', this.uid, 'recordings');
  }

  async readSnapshot(): Promise<UserDataSnapshot | null> {
    const [rootSnap, tablesSnap, recordingsSnap] = await Promise.all([
      getDoc(this.userDocRef()),
      getDocs(this.tablesCollectionRef()),
      getDocs(this.recordingsCollectionRef()),
    ]);

    if (!rootSnap.exists() && tablesSnap.empty && recordingsSnap.empty) {
      return null;
    }

    const rootData = (rootSnap.exists() ? rootSnap.data() : {}) as Partial<FirestoreRootDoc>;
    const tableMap = new Map<SyncedTableDocName, unknown[]>();
    for (const d of tablesSnap.docs) {
      const data = d.data() as FirestoreTableDoc;
      tableMap.set(d.id as SyncedTableDocName, Array.isArray(data.items) ? data.items : []);
    }

    const recordings: SerializedAudioRecording[] = recordingsSnap.docs.map(
      (d) => d.data() as SerializedAudioRecording,
    );

    const updatedAt = typeof rootData.updatedAt === 'number' ? rootData.updatedAt : Date.now();
    this.lastKnownUpdatedAt = Math.max(this.lastKnownUpdatedAt, updatedAt);

    return {
      schemaVersion: rootData.schemaVersion ?? SNAPSHOT_SCHEMA_VERSION,
      updatedAt,
      preferences: {
        ...DEFAULT_PREFS,
        ...(rootData.preferences ?? {}),
      },
      videoClips: (tableMap.get('videoClips') ?? []) as VideoClip[],
      clipSrs: (tableMap.get('clipSrs') ?? []) as ClipSrsRecord[],
      hiddenClips: (tableMap.get('hiddenClips') ?? []) as HiddenClipRecord[],
      clipTextOverrides: (tableMap.get('clipTextOverrides') ?? []) as ClipTextOverrideRecord[],
      loggedSlips: (tableMap.get('loggedSlips') ?? []) as LoggedSlip[],
      recordings,
      ratingEvents: (tableMap.get('ratingEvents') ?? []) as RatingEvent[],
      dailyActivity: (tableMap.get('dailyActivity') ?? []) as DailyActivity[],
      userProgress: rootData.userProgress ?? { ...DEFAULT_USER_PROGRESS },
      clipAnalyses: (tableMap.get('clipAnalyses') ?? []) as ClipAnalysisRecord[],
      clipBestScores: (tableMap.get('clipBestScores') ?? []) as ClipBestScoreRecord[],
      freeSpeechAnalyses: (tableMap.get('freeSpeechAnalyses') ?? []) as FreeSpeechAnalysisRecord[],
      clipReferenceMaps: (tableMap.get('clipReferenceMaps') ?? []) as ClipReferenceMapRecord[],
    };
  }

  async writeSnapshot(snapshot: UserDataSnapshot): Promise<void> {
    const existingRecordingsSnap = await getDocs(this.recordingsCollectionRef());
    const nextRecordingIds = new Set(snapshot.recordings.map((r) => r.id));

    const batch = writeBatch(this.firestore);
    const updatedAt = snapshot.updatedAt || Date.now();
    this.lastKnownUpdatedAt = Math.max(this.lastKnownUpdatedAt, updatedAt);

    const rootPayload: FirestoreRootDoc = stripUndefined({
      schemaVersion: snapshot.schemaVersion,
      updatedAt,
      lastDeviceId: this.deviceId,
      preferences: snapshot.preferences,
      userProgress: snapshot.userProgress,
    });
    batch.set(this.userDocRef(), rootPayload);

    const tablePayloads: Record<SyncedTableDocName, unknown[]> = {
      videoClips: snapshot.videoClips,
      clipSrs: snapshot.clipSrs,
      hiddenClips: snapshot.hiddenClips,
      clipTextOverrides: snapshot.clipTextOverrides,
      loggedSlips: snapshot.loggedSlips,
      ratingEvents: snapshot.ratingEvents,
      dailyActivity: snapshot.dailyActivity,
      clipAnalyses: snapshot.clipAnalyses ?? [],
      clipBestScores: snapshot.clipBestScores ?? [],
      freeSpeechAnalyses: snapshot.freeSpeechAnalyses ?? [],
      clipReferenceMaps: snapshot.clipReferenceMaps ?? [],
    };

    for (const tableName of SYNCED_TABLE_DOCS) {
      const ref = doc(this.firestore, 'users', this.uid, 'tables', tableName);
      batch.set(
        ref,
        stripUndefined({
          items: tablePayloads[tableName],
          updatedAt,
        }),
      );
    }

    for (const rec of snapshot.recordings) {
      const recRef = doc(this.firestore, 'users', this.uid, 'recordings', rec.id);
      batch.set(recRef, stripUndefined(rec));
    }

    for (const existingDoc of existingRecordingsSnap.docs) {
      if (!nextRecordingIds.has(existingDoc.id)) {
        batch.delete(existingDoc.ref);
      }
    }

    await batch.commit();
  }

  subscribe(onRemoteChange: (snapshot: UserDataSnapshot) => void): () => void {
    return onSnapshot(this.userDocRef(), (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites) return;
      const data = snap.data() as Partial<FirestoreRootDoc>;
      if (data.lastDeviceId === this.deviceId) return;
      if (typeof data.updatedAt === 'number' && data.updatedAt <= this.lastKnownUpdatedAt) {
        return;
      }

      void this.readSnapshot()
        .then((fullSnapshot) => {
          if (fullSnapshot) {
            onRemoteChange(fullSnapshot);
          }
        })
        .catch(() => {
          // Ignore transient listener read errors; next sync will reconcile
        });
    });
  }
}
