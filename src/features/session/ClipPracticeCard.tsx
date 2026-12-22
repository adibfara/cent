import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Play,
  Pause,
  Repeat,
  Pencil,
  Check,
  X,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { getAiConfig, hasAiApiKey } from '../../core/ai/aiConfig';
import {
  GeminiAnalysisError,
  getOrCreateReferenceDeliveryMap,
  isReferenceMapRefusal,
  REFERENCE_MAP_PROMPT_VERSION,
} from '../../core/ai/geminiSpeechAnalyzer';
import { db } from '../../core/db/database';
import type { LoggedSlip, Rating, VideoClip } from '../../core/types/entities';
import {
  loadDictionary,
  type DictionaryIndex,
} from '../../core/dictionary/dictionaryService';
import {
  CORE_FEATURES,
  FEATURE_META,
  type FeatureTag,
} from '../../core/types/taxonomy';
import { AiSettingsModal } from '../ai/AiSettingsModal';
import { WordQuickPopover } from '../dictionary/WordQuickPopover';
import { useAudioRecorder } from '../../shared/audio/useAudioRecorder';
import { RecordingPlayback } from '../../shared/audio/RecordingPlayback';
import { CopyClipButton } from '../../shared/media/CopyClipButton';
import {
  UnifiedClipPlayer,
  type UnifiedClipPlayerHandle,
} from '../../shared/media/UnifiedClipPlayer';
import { useLoopPreference } from '../../shared/media/useLoopPreference';
import { SpeechTabText } from '../../shared/notation/SpeechTabText';
import { SpeechTabGuideButton } from '../../shared/notation/SpeechTabGuideButton';
import { SpeechAnalysisPanel } from './SpeechAnalysisPanel';
import { VideoDeliveryMapView } from './VideoDeliveryMapView';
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

type ClipTabMode = 'video' | 'plain' | 'full';

const TAB_MODES: ReadonlyArray<{ id: ClipTabMode; label: string }> = [
  { id: 'video', label: 'Video' },
  { id: 'plain', label: 'Plain Lens' },
  { id: 'full', label: 'Full Cues' },
];

export function ClipPracticeCard({
  clip,
  fromSlip,
  onRate,
  onUpdateTranscript,
}: ClipPracticeCardProps) {
  const trimmedTranscript = clip.transcript?.trim() ?? '';
  const hasTranscript = Boolean(trimmedTranscript);
  const [activeFeat, setActiveFeat] = useState<FeatureTag>(clip.primaryFeat);
  const [tabMode, setTabMode] = useState<ClipTabMode>('video');
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useLoopPreference();
  const [speed, setSpeed] = useState<number>(1.0);
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const [dictIndex, setDictIndex] = useState<DictionaryIndex | null>(null);
  const [isEditingText, setIsEditingText] = useState(false);
  const [draftText, setDraftText] = useState(clip.transcript ?? '');
  const [savingText, setSavingText] = useState(false);
  const [mappingVideo, setMappingVideo] = useState(false);
  const [videoMapError, setVideoMapError] = useState<string | null>(null);
  const [videoSettingsOpen, setVideoSettingsOpen] = useState(false);
  const [videoSettingsReason, setVideoSettingsReason] = useState<string | null>(null);
  const [pendingVideoMapAfterSave, setPendingVideoMapAfterSave] = useState(false);

  const playerRef = useRef<UnifiedClipPlayerHandle | null>(null);
  const videoMapAbortRef = useRef<AbortController | null>(null);
  const recorder = useAudioRecorder();

  const cachedRefRecord = useLiveQuery(
    () => db.clipReferenceMaps.get([clip.id, REFERENCE_MAP_PROMPT_VERSION]),
    [clip.id],
  );

  const cachedReferenceMap =
    cachedRefRecord &&
    cachedRefRecord.referenceMap &&
    !isReferenceMapRefusal(cachedRefRecord.referenceMap) &&
    (!cachedRefRecord.transcript || cachedRefRecord.transcript === trimmedTranscript)
      ? cachedRefRecord.referenceMap
      : null;

  const cancelVideoMap = useCallback(() => {
    if (videoMapAbortRef.current) {
      videoMapAbortRef.current.abort();
      videoMapAbortRef.current = null;
    }
    setMappingVideo(false);
  }, []);

  // Reset card state when moving to a new clip
  useEffect(() => {
    cancelVideoMap();
    setActiveFeat(clip.primaryFeat);
    setTabMode('video');
    setPlaying(false);
    setSpeed(1.0);
    setLookupWord(null);
    setIsEditingText(false);
    setDraftText(clip.transcript ?? '');
    setVideoMapError(null);
    setPendingVideoMapAfterSave(false);
    setVideoSettingsReason(null);
    recorder.clearTake();
  }, [clip.id, clip.primaryFeat, cancelVideoMap]);

  useEffect(() => {
    return () => {
      videoMapAbortRef.current?.abort();
    };
  }, []);

  const runVideoMap = useCallback(async () => {
    const config = getAiConfig();
    if (!config.apiKey) {
      setVideoSettingsReason('Enter your Gemini API key to analyze video delivery.');
      setPendingVideoMapAfterSave(true);
      setVideoSettingsOpen(true);
      return;
    }

    cancelVideoMap();
    const controller = new AbortController();
    videoMapAbortRef.current = controller;
    setMappingVideo(true);
    setVideoMapError(null);

    try {
      await getOrCreateReferenceDeliveryMap({
        clip,
        apiKey: config.apiKey,
        modelId: config.modelId,
        forceRefresh: true,
        signal: controller.signal,
      });
    } catch (err) {
      if (videoMapAbortRef.current !== controller) return;
      if (err instanceof GeminiAnalysisError && err.code === 'ABORTED') {
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Failed to analyze video delivery. Please retry.';
      setVideoMapError(message);

      if (err instanceof GeminiAnalysisError && err.shouldPromptApiKey) {
        setVideoSettingsReason(message);
        setPendingVideoMapAfterSave(true);
        setVideoSettingsOpen(true);
      }
    } finally {
      if (videoMapAbortRef.current === controller) {
        videoMapAbortRef.current = null;
        setMappingVideo(false);
      }
    }
  }, [clip, cancelVideoMap]);

  const handleVideoSettingsSaved = () => {
    const shouldRetry = pendingVideoMapAfterSave && hasAiApiKey();
    setPendingVideoMapAfterSave(false);
    setVideoSettingsReason(null);
    if (shouldRetry) {
      void runVideoMap();
    }
  };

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
      {/* Compact context strip */}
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

      {/* 2-COLUMN SINGLE-SCREEN PRACTICE CARD */}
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
                  aria-label={playing ? 'Pause' : 'Play Clip'}
                  title={playing ? 'Pause' : 'Play Clip'}
                  className="px-2"
                  onClick={() => {
                    if (playing) playerRef.current?.pause();
                    else playerRef.current?.playRange();
                  }}
                >
                  {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </Button>

                <Button
                  variant={loop ? 'warm' : 'secondary'}
                  size="sm"
                  aria-label={`Loop: ${loop ? 'On' : 'Off'}`}
                  title={`Loop: ${loop ? 'On' : 'Off'}`}
                  aria-pressed={loop}
                  className="px-2"
                  onClick={() => setLoop((v) => !v)}
                >
                  <Repeat className="w-3.5 h-3.5" />
                </Button>

                <CopyClipButton
                  videoUrl={clip.videoUrl}
                  startSec={clip.startSec}
                  endSec={clip.endSec}
                />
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
                    : 'Recording'}
                </span>
              </div>

              {recorder.error && (
                <p className="text-xs text-[var(--rate-slipped)]">{recorder.error}</p>
              )}

              <RecordingPlayback take={recorder.lastTake} />
            </div>

            {/* Grouped Record + AI Analyze bar & verdict directly beneath recording area */}
            <SpeechAnalysisPanel
              clip={clip}
              lastTake={recorder.lastTake}
              isRecording={recorder.isRecording}
              elapsedSec={recorder.elapsedSec}
              dictIndex={dictIndex}
              onStartRecording={() => void recorder.startRecording()}
              onStopRecording={() => void recorder.stopRecording()}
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
                tabMode === 'video' ? (
                  (() => {
                    const videoAnalyzeButton = mappingVideo ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Cancel video analysis"
                        title="Cancel video analysis"
                        onClick={cancelVideoMap}
                        className="shrink-0 min-h-0 h-6 px-1.5 text-[var(--ink-muted)]"
                      >
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Analyze video delivery"
                        title={
                          cachedReferenceMap
                            ? 'Re-analyze how the speaker delivers this clip'
                            : 'Analyze how the speaker delivers this clip'
                        }
                        onClick={() => void runVideoMap()}
                        className="shrink-0 min-h-0 h-6 px-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                      </Button>
                    );

                    return cachedReferenceMap ? (
                      <div className="my-auto py-1">
                        <VideoDeliveryMapView
                          referenceMap={cachedReferenceMap}
                          fallbackTranscript={clip.transcript ?? ''}
                          onWordClick={(word) => setLookupWord(word)}
                          footerAction={videoAnalyzeButton}
                          errorMessage={!mappingVideo ? videoMapError : null}
                        />
                      </div>
                    ) : (
                      <div className="space-y-1.5 my-auto py-1">
                        <SpeechTabText
                          text={clip.transcript ?? ''}
                          matches={clip.matches}
                          activeFeat={activeFeat}
                          mode="plain"
                          dictIndex={dictIndex}
                          onWordClick={(word) => setLookupWord(word)}
                        />
                        {videoMapError && !mappingVideo && (
                          <p
                            role="alert"
                            className="text-[11px] text-[var(--rate-slipped)] leading-snug"
                          >
                            {videoMapError}
                          </p>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] text-[var(--ink-muted)]">
                            Click any word for IPA &amp; examples
                          </p>
                          {videoAnalyzeButton}
                        </div>
                      </div>
                    );
                  })()
                ) : (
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
                )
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

            {/* RATE & SCHEDULE — anchored at bottom */}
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

      <WordQuickPopover word={lookupWord} onClose={() => setLookupWord(null)} />

      <AiSettingsModal
        open={videoSettingsOpen}
        onClose={() => {
          setVideoSettingsOpen(false);
          setPendingVideoMapAfterSave(false);
          setVideoSettingsReason(null);
        }}
        onSaved={handleVideoSettingsSaved}
        reason={videoSettingsReason}
      />
    </Card>
  );
}
