import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { dataStoreManager } from '../storage/dataStoreManager';
import {
  getFirebaseAuth,
  getGoogleProvider,
  isFirebaseConfigured,
} from '../storage/firebaseConfig';
import { FirestoreDataStore } from '../storage/firestoreDataStore';
import type { ConflictResolutionStrategy, SyncState } from '../storage/types';

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface AuthContextValue {
  user: AuthUserSummary | null;
  loading: boolean;
  isConfigured: boolean;
  authError: string | null;
  syncState: SyncState;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<void>;
  resolveConflict: (strategy: ConflictResolutionStrategy) => Promise<void>;
  clearAuthError: () => void;
}

const DEFAULT_SYNC_STATE: SyncState = dataStoreManager.getState();

export const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: false,
  isConfigured: false,
  authError: null,
  syncState: DEFAULT_SYNC_STATE,
  signInWithGoogle: async () => {},
  signOut: async () => {},
  syncNow: async () => {},
  resolveConflict: async () => {},
  clearAuthError: () => {},
});

function toUserSummary(user: User): AuthUserSummary {
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    photoURL: user.photoURL,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const isConfigured = isFirebaseConfigured();
  const [user, setUser] = useState<AuthUserSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(isConfigured);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<SyncState>(() => dataStoreManager.getState());

  useEffect(() => {
    return dataStoreManager.subscribeState(setSyncState);
  }, []);

  useEffect(() => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }

    const auth = getFirebaseAuth();
    if (!auth) {
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(
      auth,
      (firebaseUser) => {
        if (firebaseUser) {
          setUser(toUserSummary(firebaseUser));
          try {
            const remoteStore = new FirestoreDataStore(firebaseUser.uid);
            void dataStoreManager.attachRemote(remoteStore, firebaseUser.uid);
          } catch (err) {
            setAuthError(
              err instanceof Error ? err.message : 'Unable to initialize cloud database.',
            );
          }
        } else {
          setUser(null);
          dataStoreManager.detachRemote();
        }
        setLoading(false);
      },
      (err) => {
        setAuthError(err.message || 'Authentication listener failed.');
        setLoading(false);
      },
    );

    return () => {
      unsubscribe();
    };
  }, [isConfigured]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    if (!isConfigured) {
      setAuthError('Firebase is not configured. Add VITE_FIREBASE_* keys to enable Google Sign-In.');
      return;
    }

    const auth = getFirebaseAuth();
    if (!auth) {
      setAuthError('Firebase Auth could not be initialized.');
      return;
    }

    try {
      await signInWithPopup(auth, getGoogleProvider());
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  }, [isConfigured]);

  const signOut = useCallback(async () => {
    setAuthError(null);
    const auth = getFirebaseAuth();
    dataStoreManager.clearSyncedAccountId();
    dataStoreManager.detachRemote();
    setUser(null);
    if (auth) {
      try {
        await firebaseSignOut(auth);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Sign-out failed.');
      }
    }
  }, []);

  const syncNow = useCallback(async () => {
    await dataStoreManager.syncNow();
  }, []);

  const resolveConflict = useCallback(async (strategy: ConflictResolutionStrategy) => {
    await dataStoreManager.resolveConflict(strategy);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isConfigured,
        authError,
        syncState,
        signInWithGoogle,
        signOut,
        syncNow,
        resolveConflict,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
