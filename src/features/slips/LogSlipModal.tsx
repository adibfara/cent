import React, { useEffect, useState } from 'react';
import { CheckCircle2, Play, Sparkles } from 'lucide-react';
import { findMatchingClipsForText, logSlipInDb } from '../../core/db/actions';
import type { VideoClip } from '../../core/types/entities';
import { CORE_FEATURES, FEATURE_META, type FeatureTag } from '../../core/types/taxonomy';
import { Button } from '../../shared/ui/Button';
import { Modal } from '../../shared/ui/Modal';
import { TagChip } from '../../shared/ui/Primitives';
import { UnifiedClipPlayer } from '../../shared/media/UnifiedClipPlayer';

interface LogSlipModalProps {
  open: boolean;
  onClose: () => void;
  defaultWord?: string;
  defaultFeatures?: FeatureTag[];
  onSlipCreated?: (slipId: string) => void;
}

export function LogSlipModal({
  open,
  onClose,
  defaultWord = '',
  defaultFeatures = [],
  onSlipCreated,
}: LogSlipModalProps) {
  const [word, setWord] = useState(defaultWord);
  const [contextNote, setContextNote] = useState('');
  const [selectedFeatures, setSelectedFeatures] = useState<FeatureTag[]>(defaultFeatures);
  const [savedSlipWord, setSavedSlipWord] = useState<string | null>(null);
  const [savedSlipCount, setSavedSlipCount] = useState<number>(1);
  const [matchingClips, setMatchingClips] = useState<VideoClip[]>([]);
  const [playingClipId, setPlayingClipId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setWord(defaultWord);
      setContextNote('');
      setSelectedFeatures(defaultFeatures);
      setSavedSlipWord(null);
      setSavedSlipCount(1);
      setMatchingClips([]);
      setPlayingClipId(null);
    }
  }, [open, defaultWord, defaultFeatures]);

  const toggleFeat = (f: FeatureTag) => {
    setSelectedFeatures((prev) => {
      if (prev.includes(f)) return prev.filter((x) => x !== f);
      if (prev.length >= 2) return [prev[1], f];
      return [...prev, f];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = word.trim();
    if (!trimmed) return;

    const saved = await logSlipInDb({
      wordOrPhrase: trimmed,
      contextNote: contextNote.trim() || undefined,
      features: selectedFeatures,
    });

    onSlipCreated?.(saved.id);
    const clips = await findMatchingClipsForText(trimmed, 3);
    setMatchingClips(clips);
    setSavedSlipCount(saved.count ?? 1);
    setSavedSlipWord(saved.wordOrPhrase);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={savedSlipWord ? 'Slip Queued for Drill' : 'Log a Slip'}
      subtitle={
        savedSlipWord
          ? 'Prioritized in your next practice queue and Slip Buster.'
          : 'Catch a mispronounced word in seconds.'
      }
    >
      {!savedSlipWord ? (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="slip-word-input"
              className="block text-xs font-semibold text-[var(--ink-secondary)] mb-1"
            >
              Word or short phrase
            </label>
            <input
              id="slip-word-input"
              type="text"
              autoFocus
              required
              value={word}
              onChange={(e) => setWord(e.target.value)}
              placeholder="e.g. world, actually, quite good"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)]"
            />
          </div>

          <div>
            <span className="block text-xs font-semibold text-[var(--ink-secondary)] mb-1.5">
              Optional feature tags (up to 2)
            </span>
            <div className="flex flex-wrap gap-1.5">
              {CORE_FEATURES.map((f) => (
                <TagChip
                  key={f}
                  label={FEATURE_META[f].label}
                  active={selectedFeatures.includes(f)}
                  onClick={() => toggleFeat(f)}
                />
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="slip-note-input"
              className="block text-xs font-semibold text-[var(--ink-secondary)] mb-1"
            >
              Context note (optional)
            </label>
            <input
              id="slip-note-input"
              type="text"
              value={contextNote}
              onChange={(e) => setContextNote(e.target.value)}
              placeholder="e.g. bright /l/ when speaking quickly"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm text-[var(--ink-primary)]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="warm">
              Queue Slip
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-xl bg-[var(--rate-clean-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--rate-clean)]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              <strong>{savedSlipWord}</strong>
              {savedSlipCount > 1 ? ` logged (${savedSlipCount}×) and` : ''} added to the front of your next queue.
            </span>
          </div>

          {matchingClips.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-secondary)] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                Matching clips in your library
              </p>
              {matchingClips.map((clip) => (
                <div
                  key={clip.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ink-primary)]">
                      {clip.speaker || 'Untitled speaker'} ({clip.startSec.toFixed(1)}s–{clip.endSec.toFixed(1)}s)
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setPlayingClipId((cur) => (cur === clip.id ? null : clip.id))
                      }
                    >
                      <Play className="w-3.5 h-3.5" />
                      {playingClipId === clip.id ? 'Hide' : 'Play'}
                    </Button>
                  </div>
                  <p className="text-xs text-[var(--ink-secondary)]">“{clip.transcript}”</p>
                  {playingClipId === clip.id && (
                    <UnifiedClipPlayer
                      videoUrl={clip.videoUrl}
                      startSec={clip.startSec}
                      endSec={clip.endSec}
                      paddingSec={0.2}
                      loop={false}
                      showReplayButton
                      compact
                    />
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--ink-muted)]">
              No transcribed clips in your library contain “{savedSlipWord}” yet.
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setSavedSlipWord(null);
                setWord('');
                setContextNote('');
                setSelectedFeatures([]);
              }}
            >
              Log Another
            </Button>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
