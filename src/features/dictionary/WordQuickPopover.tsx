import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, BookOpen } from 'lucide-react';
import { logSlipInDb } from '../../core/db/actions';
import { db } from '../../core/db/database';
import { getCorpusWordCount } from '../../core/dictionary/corpusIndex';
import {
  loadDictionary,
  lookupWord,
  normalizeWordKey,
  type DictionaryEntry,
} from '../../core/dictionary/dictionaryService';
import { analyzeWordForModernSsb } from '../../core/dictionary/ssbAnalyzer';
import { Button } from '../../shared/ui/Button';
import { Modal } from '../../shared/ui/Modal';
import { TagChip } from '../../shared/ui/Primitives';
import { DictionaryView } from './DictionaryScreen';

interface WordQuickPopoverProps {
  word: string | null;
  onClose: () => void;
}

export function WordQuickPopover({ word, onClose }: WordQuickPopoverProps) {
  const [loading, setLoading] = useState(false);
  const [entry, setEntry] = useState<DictionaryEntry | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fullDictionaryOpen, setFullDictionaryOpen] = useState(false);

  const normalized = word ? normalizeWordKey(word) : '';

  const queuedSlips =
    useLiveQuery(() => db.loggedSlips.where('status').equals('queued').toArray(), []) ?? [];

  const slipCount = useMemo(
    () =>
      normalized
        ? queuedSlips
            .filter((s) => normalizeWordKey(s.wordOrPhrase) === normalized)
            .reduce((sum, s) => sum + (s.count ?? 1), 0)
        : 0,
    [queuedSlips, normalized],
  );

  useEffect(() => {
    setFullDictionaryOpen(false);
    if (!word) {
      setEntry(null);
      setLoadError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    loadDictionary()
      .then((index) => {
        if (cancelled) return;
        setEntry(lookupWord(index, word));
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load dictionary.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [word]);

  const breakdown = useMemo(() => {
    if (!normalized) return null;
    return analyzeWordForModernSsb(normalized, entry?.variants ?? []);
  }, [normalized, entry]);

  const clipCount = useMemo(
    () => (normalized ? getCorpusWordCount(normalized) : 0),
    [normalized],
  );

  const handleQuickLogSlip = async () => {
    if (!normalized) return;
    await logSlipInDb({
      wordOrPhrase: normalized,
      features: (breakdown?.features.map((f) => f.feature) ?? []).slice(0, 2),
    });
  };

  return (
    <Modal
      open={Boolean(word)}
      onClose={onClose}
      maxWidth={fullDictionaryOpen ? 'max-w-3xl' : 'max-w-lg'}
      title={fullDictionaryOpen ? 'Word Dictionary' : normalized || word || 'Word Lookup'}
      subtitle={
        fullDictionaryOpen
          ? 'Closing returns directly to your active practice card.'
          : entry
            ? entry.variants.join(', ')
            : loading
              ? 'Loading UK dictionary...'
              : 'Quick Word Lookup'
      }
    >
      {fullDictionaryOpen ? (
        <div className="space-y-3">
          <div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setFullDictionaryOpen(false)}
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to quick summary
            </Button>
          </div>
          <DictionaryView
            initialWord={normalized || word || ''}
            inDialog
            onAfterNavigate={onClose}
          />
        </div>
      ) : (
        <div className="space-y-3.5">
          {loadError && (
            <p className="text-xs text-[var(--rate-slipped)]">{loadError}</p>
          )}

          {!loading && !entry && !loadError && (
            <p className="text-xs text-[var(--ink-muted)]">
              No exact UK IPA entry found for “{normalized}”.
            </p>
          )}

          {breakdown && breakdown.symbolNotes.length > 0 && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                Phonetic Symbols
              </p>
              {breakdown.symbolNotes.map((s) => (
                <p key={s.symbol} className="text-xs text-[var(--ink-secondary)]">
                  <strong className="mono-phonetic text-[var(--ink-primary)]">{s.symbol}</strong> — {s.note}
                </p>
              ))}
            </div>
          )}

          {breakdown?.weakFormNote && (
            <div className="rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent-primary)]">
              <strong>Weak form:</strong> {breakdown.weakFormNote}
            </div>
          )}

          {breakdown && breakdown.features.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap gap-1.5">
                {breakdown.features.map((f) => (
                  <TagChip key={f.feature} label={f.label} tone="accent" />
                ))}
              </div>
              <p className="text-xs text-[var(--ink-secondary)]">
                {breakdown.features[0].cue}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center gap-1.5">
              {slipCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--rate-clean-soft)] px-2.5 py-1.5 text-xs font-semibold text-[var(--rate-clean)]">
                  <CheckCircle2 className="w-3.5 h-3.5" /> In Slip Log ({slipCount}×)
                </span>
              )}
              <Button variant="warm" size="sm" onClick={handleQuickLogSlip}>
                <AlertCircle className="w-3.5 h-3.5" /> + Log Slip
              </Button>
            </div>

            <Button
              variant="primary"
              size="sm"
              onClick={() => setFullDictionaryOpen(true)}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Open in Dictionary{clipCount > 0 ? ` (${clipCount} ${clipCount === 1 ? 'clip' : 'clips'})` : ''}
              <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
