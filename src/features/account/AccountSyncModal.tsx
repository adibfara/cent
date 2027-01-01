import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  GitMerge,
  Laptop,
  LogOut,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../core/auth/AuthProvider';
import type { UserDataSnapshot } from '../../core/storage/types';
import { AiSettingsForm } from '../ai/AiSettingsForm';
import { Button } from '../../shared/ui/Button';
import { Modal } from '../../shared/ui/Modal';

interface AccountSyncModalProps {
  open: boolean;
  onClose: () => void;
}

function formatSnapshotSummary(snap: UserDataSnapshot): string {
  const parts: string[] = [];
  parts.push(`${snap.userProgress.sessionCounter} session${snap.userProgress.sessionCounter === 1 ? '' : 's'}`);
  if (snap.videoClips.length > 0) {
    parts.push(`${snap.videoClips.length} custom clip${snap.videoClips.length === 1 ? '' : 's'}`);
  }
  if (snap.loggedSlips.length > 0) {
    parts.push(`${snap.loggedSlips.length} slip${snap.loggedSlips.length === 1 ? '' : 's'}`);
  }
  if (snap.recordings.length > 0) {
    parts.push(`${snap.recordings.length} recording${snap.recordings.length === 1 ? '' : 's'}`);
  }
  if (snap.ratingEvents.length > 0) {
    parts.push(`${snap.ratingEvents.length} rating${snap.ratingEvents.length === 1 ? '' : 's'}`);
  }
  return parts.join(' · ');
}

function formatTimestamp(ts: number | null): string {
  if (!ts) return 'Not synced yet';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function AccountSyncModal({ open, onClose }: AccountSyncModalProps) {
  const {
    user,
    loading,
    isConfigured,
    authError,
    syncState,
    signInWithGoogle,
    signOut,
    syncNow,
    resolveConflict,
  } = useAuth();

  const isBusy = syncState.status === 'connecting' || syncState.status === 'syncing';
  const conflict = syncState.status === 'conflict' ? syncState.pendingConflict : null;
  const activeError = authError ?? syncState.errorMessage;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cloud Sync & Account"
      subtitle="Optional Google backup for all progress, clips, slips, recordings, and settings"
    >
      <div className="space-y-4">
        {activeError && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--rate-slipped)]/30 bg-[var(--rate-slipped-soft)] px-3.5 py-2.5 text-xs text-[var(--rate-slipped)]"
          >
            {activeError}
          </div>
        )}

        {conflict && (
          <div className="rounded-xl border border-[var(--accent-warm)]/40 bg-[var(--accent-warm-soft)] p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-[var(--accent-warm)] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                  Data exists both locally and in the cloud
                </h3>
                <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                  Choose how to combine your data before continuing sync.
                </p>
              </div>
            </div>

            <div className="space-y-1.5 text-xs bg-[var(--bg-surface)] rounded-lg p-3 border border-[var(--border-subtle)]">
              <div>
                <span className="font-semibold text-[var(--ink-primary)]">This device: </span>
                <span className="text-[var(--ink-secondary)]">
                  {formatSnapshotSummary(conflict.local)}
                </span>
              </div>
              <div>
                <span className="font-semibold text-[var(--ink-primary)]">Cloud account: </span>
                <span className="text-[var(--ink-secondary)]">
                  {formatSnapshotSummary(conflict.remote)}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Button
                variant="primary"
                size="md"
                disabled={isBusy}
                onClick={() => void resolveConflict('merge')}
                className="w-full"
              >
                <GitMerge className="w-4 h-4" />
                Merge Local &amp; Cloud (Recommended)
              </Button>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void resolveConflict('push-local')}
                >
                  <Laptop className="w-3.5 h-3.5" />
                  Use This Device&apos;s Data
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void resolveConflict('pull-cloud')}
                >
                  <Cloud className="w-3.5 h-3.5" />
                  Use Cloud Data
                </Button>
              </div>
            </div>
          </div>
        )}

        {user ? (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName ?? 'User avatar'}
                  className="w-10 h-10 rounded-full object-cover shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] font-bold text-sm flex items-center justify-center shrink-0">
                  {(user.displayName ?? user.email ?? 'U').slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[var(--ink-primary)] truncate">
                  {user.displayName ?? 'Google Account'}
                </div>
                {user.email && (
                  <div className="text-xs text-[var(--ink-muted)] truncate">{user.email}</div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                {syncState.status === 'synced' ? (
                  <CheckCircle2 className="w-4 h-4 text-[var(--rate-clean)]" />
                ) : syncState.status === 'error' ? (
                  <CloudOff className="w-4 h-4 text-[var(--rate-slipped)]" />
                ) : (
                  <RefreshCw
                    className={`w-4 h-4 text-[var(--accent-primary)] ${
                      isBusy ? 'animate-spin' : ''
                    }`}
                  />
                )}
                <span className="font-medium text-[var(--ink-primary)]">
                  {syncState.status === 'synced'
                    ? 'Synced with Firebase'
                    : syncState.status === 'syncing'
                      ? 'Syncing changes...'
                      : syncState.status === 'connecting'
                        ? 'Connecting...'
                        : syncState.status === 'conflict'
                          ? 'Needs conflict resolution'
                          : syncState.status === 'error'
                            ? 'Sync error'
                            : 'Offline'}
                </span>
              </div>
              <span className="text-[var(--ink-muted)]">
                {formatTimestamp(syncState.lastSyncedAt)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                variant="secondary"
                size="sm"
                disabled={isBusy || Boolean(conflict)}
                onClick={() => void syncNow()}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                Sync Now
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void signOut()}
                className="text-[var(--ink-secondary)]"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink-primary)]">
                <Cloud className="w-4 h-4 text-[var(--accent-primary)]" />
                <span>Local-first, optional cloud backup</span>
              </div>
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                Your practice history, SRS intervals, custom clips, logged slips, recordings, and
                preferences stay saved locally in your browser. Sign in with Google anytime to
                transfer and sync everything to Firebase.
              </p>
            </div>

            {isConfigured ? (
              <Button
                variant="primary"
                size="md"
                disabled={loading}
                onClick={() => void signInWithGoogle()}
                className="w-full"
              >
                <Cloud className="w-4 h-4" />
                Continue with Google
              </Button>
            ) : (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-1.5 text-xs">
                <div className="font-semibold text-[var(--ink-primary)]">
                  Firebase not configured in this environment
                </div>
                <p className="text-[var(--ink-secondary)]">
                  Add your Firebase web app keys (<code className="font-mono">VITE_FIREBASE_*</code>)
                  to <code className="font-mono">.env.local</code> to enable Google Sign-In and
                  Firestore sync.
                </p>
              </div>
            )}
          </div>
        )}

        <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
            <div>
              <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                Speech Analysis &amp; Models
              </h3>
              <p className="text-[11px] text-[var(--ink-muted)]">
                Choose local Modern RP scoring or configure Gemini API models
              </p>
            </div>
          </div>
          <AiSettingsForm compact />
        </div>
      </div>
    </Modal>
  );
}
