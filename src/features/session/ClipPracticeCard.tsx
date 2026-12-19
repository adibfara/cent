import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  Play,
  Pause,
  Repeat,
  Mic,
  Square,
  Pencil,
  Check,
  X,
} from 'lucide-react';
import type { LoggedSlip, Rating, VideoClip } from '../../core/types/entities';
import {
  loadDictionary,
  type DictionaryIndex,
} from '../../core/dictionary/dictionaryService';
import type { SpeechTabMode } from '../../core/notation/speechTab';
import {
  CORE_FEATURES,
  FEATURE_META,
  type FeatureTag,
} from '../../core/types/taxonomy';
import { WordQuickPopover } from '../dictionary/WordQuickPopover';
import { useAudioRecorder } from '../../shared/audio/useAudioRecorder';
import {
  UnifiedClipPlayer,
  type UnifiedClipPlayerHandle,
} from '../../shared/media/UnifiedClipPlayer';
import { useLoopPreference } from '../../shared/media/useLoopPreference';
import { SpeechTabText } from '../../shared/notation/SpeechTabText';
import { SpeechTabGuideButton } from '../../shared/notation/SpeechTabGuideButton';
import { SpeechAnalysisPanel } from './SpeechAnalysisPanel';
import { Button } from '../../shared/ui/Button';
import { Card } from '../../shared/ui/Card';
import { FeatureChip, TagChip } from '../../shared/ui/Primitives';

interface ClipPracticeCardProps {
  clip: VideoClip;
  fromSlip?: LoggedSlip;
  onRate: (rating: Rating) => void;
  onUpdateTranscript?: (clip: VideoClip, transcript: string) => Promise<void> | void;
}

const SPEED_OPTIONS = [0.75, 0.85, 1.0] as const;

const TAB_MODES: ReadonlyArray<{ id: SpeechTabMode; label: string }> = [
  { id: 'rhythm', label: 'Rhythm' },
  { id: 'full', label: 'Full Cues' },
  { id: 'plain', label: 'Plain Lens' },
];

export function ClipPracticeCard({
  clip,
  fromSlip,
  onRate,
  onUpdateTranscript,
}: ClipPracticeCardProps) {
  const hasTranscript = Boolean(clip.transcript?.trim());
  const [revealed, setRevealed] = useState(!hasTranscript);
  const [activeFeat, setActiveFeat] = useState<FeatureTag>(clip.primaryFeat);
  const [tabMode, setTabMode] = useState<SpeechTabMode>('rhythm');
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useLoopPreference();
  const [speed, setSpeed] = useState<number>(1.0);
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const [dictIndex, setDictIndex] = useState<DictionaryIndex | null>(null);
  const [isEditingText, setIsEditingText] = useState(false);
  const [draftText, setDraftText] = useState(clip.transcript ?? '');
  const [savingText, setSavingText] = useState(false);

  const playerRef = useRef<UnifiedClipPlayerHandle | null>(null);
  const recorder = useAudioRecorder();

  // Reset card state when moving to a new clip
  useEffect(() => {
    const txPresent = Boolean(clip.transcript?.trim());
    setRevealed(!txPresent);
    setActiveFeat(clip.primaryFeat);
    setPlaying(false);
    setSpeed(1.0);
    setLookupWord(null);
    setIsEditingText(false);
    setDraftText(clip.transcript ?? '');
    recorder.clearTake();
  }, [clip.id, clip.primaryFeat]);

  useEffect(() => {
    if (!isEditingText) {
      setDraftText(clip.transcript ?? '');
    }
  }, [clip.transcript, isEditingText]);

  // Lazy-load UK dictionary for deterministic stress & weak-form overlay
  useEffect(() => {
    let cancelled = false;
    loadDictionary()
      .then((index) => {
        if (!cancelled) setDictIndex(index);
      })
      .catch(() => {
        if (!cancelled) setDictIndex(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Spacebar reveals during Blind Attempt
  useEffect(() => {
    if (revealed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      const tag = (document.activeElement?.tagName ?? '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') {
        return;
      }
      e.preventDefault();
      setRevealed(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [revealed]);

  const secondaryMatchFeats = useMemo(() => {
    const out: FeatureTag[] = [];
    const matches = clip.matches ?? {};
    const validSet = new Set<string>(CORE_FEATURES);
    for (const [feat, tokens] of Object.entries(matches)) {
      if (
        feat !== clip.primaryFeat &&
        validSet.has(feat) &&
        Array.isArray(tokens) &&
        tokens.length > 0
      ) {
        out.push(feat as FeatureTag);
      }
    }
    return out;
  }, [clip.matches, clip.primaryFeat]);

  const activeMeta = FEATURE_META[activeFeat];

  const handleSaveText = async () => {
    const trimmed = draftText.trim();
    if (!onUpdateTranscript) {
      setIsEditingText(false);
      return;
    }
    setSavingText(true);
    try {
      await onUpdateTranscript(clip, trimmed);
      setIsEditingText(false);
    } finally {
      setSavingText(false);
    }
  };

  return (
    <Card elevated className="p-4 sm:p-5 space-y-3">
      {/* Compact context strip (never spoils feature before reveal) */}
      {(clip.speaker || clip.chapter || fromSlip) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {clip.speaker && (
            <span className="font-semibold text-[var(--ink-secondary)]">
              {clip.speaker}
            </span>
          )}
          {clip.chapter && (
            <span className="text-[var(--ink-muted)] hidden sm:inline">
              · {clip.chapter}
            </span>
          )}
          {fromSlip && (
            <TagChip
              label={`Slip: ${fromSlip.wordOrPhrase}${(fromSlip.count ?? 1) > 1 ? ` (${fromSlip.count}×)` : ''}`}
              tone="warm"
            />
          )}
        </div>
      )}

      {/* STEP 1: BLIND ATTEMPT */}
      {!revealed ? (
        <div className="min-h-[52vh] flex flex-col justify-center max-w-2xl mx-auto space-y-5 py-4">
          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-primary)]">
              Step 1 · Blind Attempt
            </span>
            <p className="text-xs sm:text-sm text-[var(--ink-muted)]">
              Say this sentence aloud using your target accent instinct before listening.
            </p>
          </div>

          <p className="text-2xl sm:text-[1.75rem] font-medium leading-relaxed text-[var(--ink-primary)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6">
            {clip.transcript}
          </p>

          <Button
            variant="primary"
            size="lg"
            onClick={() => setRevealed(true)}
            className="w-full py-3.5 text-base"
          >
            <Eye className="w-4 h-4" />
            Reveal Audio & Cues (Space)
          </Button>
        </div>
      ) : (
        /* STEP 2: 2-COLUMN SINGLE-SCREEN REVEAL & COMPARE */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* LEFT COLUMN: Compact Player + Playback Controls + Record & Replay */}
          <div className="lg:col-span-5 flex flex-col gap-2.5">
            <UnifiedClipPlayer
              ref={playerRef}
              videoUrl={clip.videoUrl}
              startSec={clip.startSec}
              endSec={clip.endSec}
              paddingSec={0.2}
              loop={loop}
              playbackRate={speed}
              maxHeightClass="max-h-[235px]"
              onPlayingChange={setPlaying}
            />

            {/* Player Controls: Play/Pause, Loop, Speed (0.75x / 0.85x / 1.0x) */}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    if (playing) playerRef.current?.pause();
                    else playerRef.current?.playRange();
                  }}
                >
                  {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {playing ? 'Pause' : 'Play Clip'}
                </Button>

                <Button
                  variant={loop ? 'warm' : 'secondary'}
                  size="sm"
                  aria-pressed={loop}
                  onClick={() => setLoop((v) => !v)}
                >
                  <Repeat className="w-3.5 h-3.5" />
                  Loop: {loop ? 'On' : 'Off'}
                </Button>
              </div>

              <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
                {SPEED_OPTIONS.map((rate) => (
                  <Button
                    key={rate}
                    size="sm"
                    variant={speed === rate ? 'primary' : 'ghost'}
                    onClick={() => setSpeed(rate)}
                    className="px-2"
                  >
                    {rate.toFixed(2).replace(/\.00$/, '.0')}x
                  </Button>
                ))}
              </div>
            </div>

            {/* Sequential Record & Replay directly underneath */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                  {recorder.isRecording
                    ? `Recording (${recorder.elapsedSec}s)...`
                    : 'Compare (Clip → You → Replay)'}
                </span>
                {!recorder.lastTake &&
                  (!recorder.isRecording ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label="Record"
                      title="Record"
                      onClick={() => recorder.startRecording()}
                    >
                      <Mic className="w-4 h-4" />
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="warm"
                      aria-label="Stop recording"
                      title="Stop recording"
                      onClick={() => recorder.stopRecording()}
                    >
                      <Square className="w-3.5 h-3.5" />
                    </Button>
                  ))}
              </div>

              {recorder.error && (
                <p className="text-xs text-[var(--rate-slipped)]">{recorder.error}</p>
              )}

              {recorder.lastTake && (
                <div className="flex flex-wrap items-center gap-2">
                  <audio src={recorder.lastTake.url} controls className="flex-1 h-8 min-w-[160px]" />
                  {!recorder.isRecording ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label="Record"
                      title="Record"
                      onClick={() => recorder.startRecording()}
                    >
                      <Mic className="w-4 h-4" />
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="warm"
                      aria-label="Stop recording"
                      title="Stop recording"
                      onClick={() => recorder.stopRecording()}
                    >
                      <Square className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* AI Speech Comparison directly beneath recording area */}
            <SpeechAnalysisPanel
              clip={clip}
              lastTake={recorder.lastTake}
              isRecording={recorder.isRecording}
              dictIndex={dictIndex}
            />
          </div>

          {/* RIGHT COLUMN: Speech Tab + Tip + Lens + Bottom-Anchored Rating Buttons */}
          <div className="lg:col-span-7 flex flex-col justify-between gap-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 sm:p-4 flex-1 flex flex-col justify-between gap-3">
              {/* Speech Tab Header: Lens Title + 3-Mode Toggle + Inline Edit Text */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  Single-Feature Lens · {activeMeta?.label ?? activeFeat}
                </span>

                <div className="flex flex-wrap items-center gap-1.5">
                  {hasTranscript && !isEditingText && (
                    <>
                      <div
                        role="group"
                        aria-label="Speech Tab display mode"
                        className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5"
                      >
                        {TAB_MODES.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            aria-pressed={tabMode === m.id}
                            onClick={() => setTabMode(m.id)}
                            className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                              tabMode === m.id
                                ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-sm)]'
                                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                      <SpeechTabGuideButton />
                    </>
                  )}

                  {!isEditingText && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftText(clip.transcript ?? '');
                        setIsEditingText(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      {hasTranscript ? 'Edit text' : 'Add text'}
                    </button>
                  )}
                </div>
              </div>

              {/* Speech Tab Body or Inline Editor */}
              {isEditingText ? (
                <div className="space-y-2">
                  <textarea
                    aria-label="Edit clip transcript"
                    rows={3}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    placeholder="Type corrected sentence..."
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--ink-primary)]"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={savingText}
                      onClick={() => {
                        setDraftText(clip.transcript ?? '');
                        setIsEditingText(false);
                      }}
                    >
                      <X className="w-3.5 h-3.5" /> Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={savingText}
                      onClick={handleSaveText}
                    >
                      <Check className="w-3.5 h-3.5" /> Save text
                    </Button>
                  </div>
                </div>
              ) : hasTranscript ? (
                <div className="space-y-1.5 my-auto py-1">
                  <SpeechTabText
                    text={clip.transcript ?? ''}
                    matches={clip.matches}
                    activeFeat={activeFeat}
                    mode={tabMode}
                    dictIndex={dictIndex}
                    onWordClick={(word) => setLookupWord(word)}
                  />
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    Click any word for IPA &amp; examples
                  </p>
                </div>
              ) : (
                <div className="rounded-xl bg-[var(--accent-soft)] px-3 py-2.5 text-xs font-medium text-[var(--accent-primary)] my-auto">
                  No transcript yet — shadow directly by ear.
                </div>
              )}

              {/* Tip, Note & Lens Switcher */}
              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
                <p className="text-xs text-[var(--ink-secondary)] leading-snug">
                  <strong className="text-[var(--accent-primary)]">Tip:</strong>{' '}
                  {activeMeta?.tip ?? activeMeta?.shortHint}
                </p>

                {clip.listenFor && (
                  <p className="text-xs text-[var(--ink-muted)] leading-snug">
                    <strong>Note:</strong> {clip.listenFor}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-[var(--ink-muted)] mr-0.5">
                    Lens:
                  </span>
                  <FeatureChip
                    feature={clip.primaryFeat}
                    active={activeFeat === clip.primaryFeat}
                    onClick={() => setActiveFeat(clip.primaryFeat)}
                  />
                  {secondaryMatchFeats.map((feat) => {
                    const isActive = activeFeat === feat;
                    return (
                      <TagChip
                        key={feat}
                        label={FEATURE_META[feat]?.label ?? feat}
                        active={isActive}
                        tone="default"
                        onClick={() =>
                          setActiveFeat((cur) =>
                            cur === feat ? clip.primaryFeat : feat,
                          )
                        }
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            {/* STEP 3: RATE & SCHEDULE — anchored at bottom */}
            <div className="grid grid-cols-3 gap-2.5">
              <Button variant="clean" size="lg" onClick={() => onRate('clean')}>
                Clean
              </Button>
              <Button variant="shaky" size="lg" onClick={() => onRate('shaky')}>
                Shaky
              </Button>
              <Button variant="slipped" size="lg" onClick={() => onRate('slipped')}>
                Slipped
              </Button>
            </div>
          </div>
        </div>
      )}

      <WordQuickPopover word={lookupWord} onClose={() => setLookupWord(null)} />
    </Card>
  );
}
