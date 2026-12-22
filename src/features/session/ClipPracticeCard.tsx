import { useCallback, useEffect, useRef, useState } from 'react';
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
  Mic,
  Square,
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
import { FEATURE_META } from '../../core/types/taxonomy';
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
import { TagChip } from '../../shared/ui/Primitives';

interface ClipPracticeCardProps {
  clip: VideoClip;
  fromSlip?: LoggedSlip;
  onRate: (rating: Rating) => void;
  onUpdateTranscript?: (clip: VideoClip, transcript: string) => Promise<void> | void;
  /** Session mode renders rating pills in the page header instead of the card. */
  showRatings?: boolean;
}

const SPEED_OPTIONS = [0.75, 0.85, 1.0] as const;

type ClipTabMode = 'video' | 'plain' | 'full' | 'rhythm';

const TAB_MODES: ReadonlyArray<{ id: ClipTabMode; label: string }> = [
  { id: 'video', label: 'Video' },
  { id: 'plain', label: 'Plain' },
  { id: 'full', label: 'Cues' },
  { id: 'rhythm', label: 'Rhythm' },
];

const TRANSPORT_BTN =
  'w-[34px] h-[32px] rounded-[8px] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed';

function TranscriptLegend({ compactSwatches = true }: { compactSwatches?: boolean }) {
  return (
    <div className="flex items-center gap-[14px] flex-wrap">
      <span className="inline-flex items-center gap-1.5">
        <span
          className="inline-block w-3 h-0 border-b-2 border-dotted border-[var(--accent-feature)]"
          aria-hidden="true"
        />
        Speaker feature
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span
          className="inline-block w-3 h-0 border-b-2 border-[var(--accent-strong)]"
          aria-hidden="true"
        />
        Strong form
      </span>
      {compactSwatches && (
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block w-[7px] h-[7px] rounded-full bg-[var(--ink-weak)] opacity-70"
            aria-hidden="true"
          />
          Weak form
        </span>
      )}
    </div>
  );
}

export function ClipPracticeCard({
  clip,
  fromSlip,
  onRate,
  onUpdateTranscript,
  showRatings = true,
}: ClipPracticeCardProps) {
  const trimmedTranscript = clip.transcript?.trim() ?? '';
  const hasTranscript = Boolean(trimmedTranscript);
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

  const activeFeat = clip.primaryFeat;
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

  const videoAnalyzeButton = mappingVideo ? (
    <button
      type="button"
      aria-label="Cancel video analysis"
      title="Cancel video analysis"
      onClick={cancelVideoMap}
      className="w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-[6px] text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
    >
      <Loader2 className="w-3.5 h-3.5 animate-spin" />
    </button>
  ) : (
    <button
      type="button"
      aria-label="Analyze video delivery"
      title={
        cachedReferenceMap
          ? 'Re-analyze how the speaker delivers this clip'
          : 'Analyze how the speaker delivers this clip'
      }
      onClick={() => void runVideoMap()}
      className="w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-[6px] text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
    >
      <Sparkles className="w-3.5 h-3.5" />
    </button>
  );

  const renderTranscriptBody = () => {
    if (isEditingText) {
      return (
        <div className="space-y-2">
          <textarea
            aria-label="Edit clip transcript"
            rows={3}
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            placeholder="Type corrected sentence..."
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-2 text-sm text-[var(--ink-primary)]"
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
      );
    }

    if (!hasTranscript) {
      return (
        <div className="rounded-[10px] bg-[var(--accent-soft)] px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--accent-primary)]">
          No transcript yet — shadow directly by ear.
        </div>
      );
    }

    if (tabMode === 'video') {
      if (cachedReferenceMap) {
        return (
          <VideoDeliveryMapView
            referenceMap={cachedReferenceMap}
            fallbackTranscript={clip.transcript ?? ''}
            onWordClick={(word) => setLookupWord(word)}
            errorMessage={!mappingVideo ? videoMapError : null}
          />
        );
      }

      return (
        <div className="transcript-hero">
          <SpeechTabText
            text={clip.transcript ?? ''}
            matches={clip.matches}
            activeFeat={activeFeat}
            mode="plain"
            dictIndex={dictIndex}
            onWordClick={(word) => setLookupWord(word)}
            className="transcript-text"
          />
          <div className="transcript-legend-bar">
            <p className="text-[11.5px] text-[var(--ink-muted)]">
              Click any word for IPA &amp; examples
            </p>
            <div className="flex items-center gap-3 flex-wrap">
              <TranscriptLegend />
            </div>
          </div>
          {videoMapError && !mappingVideo && (
            <p
              role="alert"
              className="mt-2 text-[11px] text-[var(--rate-slipped)] leading-snug"
            >
              {videoMapError}
            </p>
          )}
        </div>
      );
    }

    return (
      <div className="transcript-hero">
        <SpeechTabText
          text={clip.transcript ?? ''}
          matches={clip.matches}
          activeFeat={activeFeat}
          mode={tabMode}
          dictIndex={dictIndex}
          onWordClick={(word) => setLookupWord(word)}
          className="transcript-text"
        />
        <div className="transcript-legend-bar">
          <p className="text-[11.5px] text-[var(--ink-muted)]">
            Click any word for IPA &amp; examples
          </p>
          <TranscriptLegend />
        </div>
      </div>
    );
  };

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl shadow-[var(--shadow-md)] overflow-hidden">
      <div className="grid grid-cols-1 lg:grid-cols-[42%_58%] items-stretch">
        {/* LEFT COLUMN: source meta, video, transport, recorder, evaluation */}
        <div className="p-[18px] sm:px-6 sm:pt-[22px] sm:pb-6 lg:border-r border-[var(--border-subtle)] max-lg:border-b flex flex-col gap-[15px] min-w-0">
          {fromSlip && (
            <div className="flex items-center gap-[7px] text-[12.5px] text-[var(--ink-secondary)] min-w-0 overflow-hidden">
              <TagChip
                className="shrink-0"
                label={`Slip: ${fromSlip.wordOrPhrase}${(fromSlip.count ?? 1) > 1 ? ` (${fromSlip.count}×)` : ''}`}
                tone="warm"
              />
            </div>
          )}

          <UnifiedClipPlayer
            ref={playerRef}
            videoUrl={clip.videoUrl}
            startSec={clip.startSec}
            endSec={clip.endSec}
            paddingSec={0.2}
            loop={loop}
            playbackRate={speed}
            onPlayingChange={setPlaying}
          />

          {/* Quiet transport bar */}
          <div className="flex items-center justify-between gap-2.5 flex-wrap">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={playing ? 'Pause' : 'Play Clip'}
                title={playing ? 'Pause' : 'Play Clip'}
                onClick={() => {
                  if (playing) playerRef.current?.pause();
                  else playerRef.current?.playRange();
                }}
                className={`${TRANSPORT_BTN} ${
                  playing
                    ? 'text-[var(--accent-primary)] bg-[var(--accent-soft)] border border-transparent'
                    : 'text-[var(--ink-secondary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {playing ? (
                  <Pause className="w-[14px] h-[14px]" />
                ) : (
                  <Play className="w-[14px] h-[14px]" />
                )}
              </button>

              <button
                type="button"
                aria-label={`Loop: ${loop ? 'On' : 'Off'}`}
                title={`Loop: ${loop ? 'On' : 'Off'}`}
                aria-pressed={loop}
                onClick={() => setLoop((v) => !v)}
                className={`${TRANSPORT_BTN} ${
                  loop
                    ? 'text-[var(--accent-primary)] bg-[var(--accent-soft)] border border-transparent'
                    : 'text-[var(--ink-secondary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Repeat className="w-[15px] h-[15px]" />
              </button>

              <CopyClipButton
                videoUrl={clip.videoUrl}
                startSec={clip.startSec}
                endSec={clip.endSec}
              />
            </div>

            <div
              className="inline-flex items-center gap-[2px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-[2px]"
              role="group"
              aria-label="Playback speed"
            >
              {SPEED_OPTIONS.map((rate) => {
                const active = speed === rate;
                return (
                  <button
                    key={rate}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSpeed(rate)}
                    className={`px-2 py-1 rounded-[6px] text-[12px] font-medium tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-active-pill)] text-[var(--ink-primary)] shadow-[var(--shadow-sm)]'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {rate.toFixed(2).replace(/\.00$/, '.0')}x
                  </button>
                );
              })}
            </div>
          </div>

          {/* Unified recorder strip */}
          <div className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 flex flex-col gap-2.5">
            {recorder.error && (
              <p className="text-[11px] text-[var(--rate-slipped)]">{recorder.error}</p>
            )}

            <RecordingPlayback
              take={recorder.lastTake}
              onClear={recorder.clearTake}
            />

            {!recorder.isRecording ? (
              <button
                type="button"
                aria-label="Record"
                title="Record"
                onClick={() => void recorder.startRecording()}
                className="w-full h-9 rounded-[9px] bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 hover:bg-[var(--accent-primary-hover)] transition-colors cursor-pointer"
              >
                <Mic className="w-[15px] h-[15px]" />
                <span>{recorder.lastTake ? 'Re-record' : 'Record'}</span>
              </button>
            ) : (
              <button
                type="button"
                aria-label="Stop recording"
                title="Stop recording"
                onClick={() => void recorder.stopRecording()}
                className="w-full h-9 rounded-[9px] bg-[var(--accent-warm)] text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
              >
                <Square className="w-[13px] h-[13px]" />
                <span>Stop ({recorder.elapsedSec}s)</span>
              </button>
            )}
          </div>

          {/* Evaluation & AI feedback */}
          <SpeechAnalysisPanel
            clip={clip}
            lastTake={recorder.lastTake}
            isRecording={recorder.isRecording}
            elapsedSec={recorder.elapsedSec}
            dictIndex={dictIndex}
            onStartRecording={() => void recorder.startRecording()}
            onStopRecording={() => void recorder.stopRecording()}
            embedded
          />
        </div>

        {/* RIGHT COLUMN: hero transcript + linguistics + tip + lens */}
        <div className="p-[18px] sm:px-[30px] sm:pt-[22px] sm:pb-[26px] flex flex-col gap-5 min-w-0">
          {/* Transcript header: lens left, tabs + actions right on one line */}
          <div className="flex flex-nowrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 min-w-0 text-[12px] font-medium text-[var(--accent-primary)] bg-[var(--accent-soft)] px-2.5 py-1 rounded-full leading-tight whitespace-nowrap">
              <span
                className="w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)] shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">
                Single-Feature Lens · {activeMeta?.label ?? activeFeat}
              </span>
            </span>

            <div className="flex flex-nowrap items-center gap-2 shrink-0">
              {hasTranscript && !isEditingText && (
                <div
                  role="group"
                  aria-label="Speech Tab display mode"
                  className="inline-flex items-center gap-[2px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-[2px]"
                >
                  {TAB_MODES.map((m) => {
                    const active = tabMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setTabMode(m.id)}
                        className={`px-2.5 py-1 rounded-[6px] text-[12px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--bg-active-pill)] text-[var(--ink-primary)] shadow-[var(--shadow-sm)]'
                            : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="inline-flex items-center gap-[2px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-[2px]">
                {videoAnalyzeButton}
                {hasTranscript && !isEditingText && <SpeechTabGuideButton inGroup />}
                {!isEditingText && (
                  <button
                    type="button"
                    aria-label={hasTranscript ? 'Edit text' : 'Add text'}
                    title={hasTranscript ? 'Edit text' : 'Add text'}
                    onClick={() => {
                      setDraftText(clip.transcript ?? '');
                      setIsEditingText(true);
                    }}
                    className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                  >
                    <Pencil className="w-[13px] h-[13px]" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {renderTranscriptBody()}

          {/* Tip callout sits after the transcript + linguistic sections */}
          <div className="rounded-[10px] bg-[var(--accent-soft)] px-[15px] py-3 text-[13px] leading-[1.55] text-[var(--ink-secondary)]">
            <span className="font-semibold text-[var(--accent-primary)] mr-1">Tip:</span>
            {activeMeta?.tip ?? activeMeta?.shortHint}
          </div>

          {showRatings && (
            <div className="grid grid-cols-3 gap-2.5 pt-1">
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
          )}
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
    </div>
  );
}
