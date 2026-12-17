import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { db } from './core/db/database';
import { ensureDatabaseReady } from './core/seed/seedDatabase';
import type { FeatureTag } from './core/types/taxonomy';
import { ClipperScreen } from './features/clipper/ClipperScreen';
import { DictionaryScreen } from './features/dictionary/DictionaryScreen';
import { HomeScreen } from './features/home/HomeScreen';
import { LibraryScreen } from './features/library/LibraryScreen';
import { SessionRunnerScreen } from './features/session/SessionRunnerScreen';
import { LogSlipModal } from './features/slips/LogSlipModal';
import { AppShell } from './layout/AppShell';
import { ThemeProvider } from './theme/ThemeProvider';

export function AppContent() {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [slipModalOpen, setSlipModalOpen] = useState(false);
  const [slipDefaults, setSlipDefaults] = useState<{
    word: string;
    features: FeatureTag[];
  }>({ word: '', features: [] });

  useEffect(() => {
    ensureDatabaseReady()
      .then(() => setReady(true))
      .catch((err) => {
        setBootError(err instanceof Error ? err.message : 'Failed to initialize local storage.');
      });
  }, []);

  const queuedSlipsCount =
    useLiveQuery(() => db.loggedSlips.where('status').equals('queued').count(), [], 0) ?? 0;

  const openSlipModal = (word = '', features: FeatureTag[] = []) => {
    setSlipDefaults({ word, features });
    setSlipModalOpen(true);
  };

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
        <div className="max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-2">
          <h1 className="text-base font-bold">Storage Initialization Error</h1>
          <p className="text-xs text-[var(--ink-secondary)]">{bootError}</p>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--ink-secondary)] text-sm">
        Loading SSB Studio...
      </div>
    );
  }

  return (
    <AppShell
      queuedSlipsCount={queuedSlipsCount}
      onOpenLogSlip={() => openSlipModal()}
    >
      <Routes>
        <Route path="/" element={<HomeScreen />} />
        <Route path="/dictionary" element={<DictionaryScreen />} />
        <Route
          path="/session"
          element={
            <SessionRunnerScreen
              onFlagSlipWithWord={(word, features = []) => openSlipModal(word, features)}
            />
          }
        />
        <Route path="/clipper" element={<ClipperScreen />} />
        <Route path="/library" element={<LibraryScreen />} />
      </Routes>

      <LogSlipModal
        open={slipModalOpen}
        onClose={() => setSlipModalOpen(false)}
        defaultWord={slipDefaults.word}
        defaultFeatures={slipDefaults.features}
      />
    </AppShell>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <HashRouter>
        <AppContent />
      </HashRouter>
    </ThemeProvider>
  );
}

export default App;
