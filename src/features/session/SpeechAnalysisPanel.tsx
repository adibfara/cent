import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Mic,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { getAiConfig, hasAiApiKey } from '../../core/ai/aiConfig';
import {
  analyzeRecordingWithGemini,
  GeminiAnalysisError,
} from '../../core/ai/geminiSpeechAnalyzer';
import { CLIP_RUBRIC_WEIGHTS, normalizeClipRubric } from '../../core/ai/speechRubric';
import { saveClipAnalysis } from '../../core/db/actions';
import { db } from '../../core/db/database';
import type { DictionaryIndex } from '../../core/dictionary/dictionaryService';
import type { ClipAnalysisRecord, ClipRubricScores, VideoClip } from '../../core/types/entities';
import type { RecordedTake } from '../../shared/audio/useAudioRecorder';
import {
  playReadySound,
  playSuccessSound,
  SUCCESS_SOUND_MIN_SCORE,
} from '../../shared/audio/playReadySound';
import { Button } from '../../shared/ui/Button';
import { AiSettingsModal } from '../ai/AiSettingsModal';
import {
  getScorePillClasses,
  ScoreDelta,
  ScoreTrendSparkline,
} from '../speech-analysis/ScoreTrendChart';

export {
  getScoreBadgeClasses,
  getScoreColorVar,
  ScoreTrendSparkline,
} from '../speech-analysis/ScoreTrendChart';

interface SpeechAnalysisPanelProps {
  clip: VideoClip;
  lastTake: RecordedTake | null;
  isRecording: boolean;
  elapsedSec: number;
  dictIndex?: DictionaryIndex | null;
  onStartRecording: () => void;
  onStopRecording: () => void;
  /** Wrap the record + analyze row inside the unified recorder strip card. */
  embedded?: boolean;
  /** Optional content rendered above the record + analyze row inside the unified recorder strip. */
  recorderHeader?: ReactNode;
}

const RUBRIC_ITEMS: ReadonlyArray<{
  key: keyof ClipRubricScores;
  label: string;
  fullLabel: string;
  weight: number;
}> = [
  { key: 'vowels', label: 'Vowels', fullLabel: 'Vowels', weight: CLIP_RUBRIC_WEIGHTS.vowels },
  {
    key: 'consonantsAndNonRhoticity',
    label: 'Cons.',
    fullLabel: 'Consonants & non-rhoticity',
    weight: CLIP_RUBRIC_WEIGHTS.consonantsAndNonRhoticity,
  },
  {
    key: 'rhythmStressLinking',
    label: 'Rhythm',
    fullLabel: 'Rhythm, stress & linking',
    weight: CLIP_RUBRIC_WEIGHTS.rhythmStressLinking,
  },
  {
    key: 'intonation',
    label: 'Tone',
    fullLabel: 'Intonation',
    weight: CLIP_RUBRIC_WEIGHTS.intonation,
  },
];

function formatAnalysisTimestamp(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function useSpeechAnalysis({
  clip,
  lastTake,
  isRecording,
}: {
  clip: VideoClip;
  lastTake: RecordedTake | null;
  isRecording: boolean;
}) {
  const queryData =
    useLiveQuery(
      async () => {
        const [list, best] = await Promise.all([
          db.clipAnalyses.where('clipId').equals(clip.id).toArray(),
          db.clipBestScores.get(clip.id),
        ]);
        return {
          analyses: list.sort((a, b) => b.createdAt - a.createdAt),
          bestRecord: best ?? null,
        };
      },
      [clip.id],
      { analyses: [] as ClipAnalysisRecord[], bestRecord: null },
    ) ?? { analyses: [], bestRecord: null };

  const analyses = queryData.analyses;
  const bestRecord = queryData.bestRecord;

  const [historyIndex, setHistoryIndex] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [analyzedTakeUrl, setAnalyzedTakeUrl] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsReason, setSettingsReason] = useState<string | null>(null);
  const [pendingAnalyzeAfterSave, setPendingAnalyzeAfterSave] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const cancelInFlight = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setAnalyzing(false);
  }, []);

  // Reset state and cancel requests when clip changes
  useEffect(() => {
    cancelInFlight();
    setHistoryIndex(0);
    setErrorMessage(null);
    setAnalyzedTakeUrl(null);
    setPendingAnalyzeAfterSave(false);
    setSettingsReason(null);
  }, [clip.id, cancelInFlight]);

  // Cancel in-flight request if user starts a new recording
  useEffect(() => {
    if (isRecording) {
      cancelInFlight();
      setErrorMessage(null);
    }
  }, [isRecording, cancelInFlight]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Keep historyIndex in bounds
  useEffect(() => {
    if (analyses.length === 0) {
      if (historyIndex !== 0) setHistoryIndex(0);
    } else if (historyIndex >= analyses.length) {
      setHistoryIndex(analyses.length - 1);
    }
  }, [analyses.length, historyIndex]);

  const runAnalysis = useCallback(async () => {
    if (!lastTake || isRecording) return;

    const config = getAiConfig();
    if (!config.apiKey) {
      setSettingsReason('Enter your Gemini API key to analyze recordings.');
      setPendingAnalyzeAfterSave(true);
      setSettingsOpen(true);
      return;
    }

    cancelInFlight();
    const controller = new AbortController();
    abortRef.current = controller;
    setAnalyzing(true);
    setErrorMessage(null);

    try {
      const result = await analyzeRecordingWithGemini({
        clip,
        audioBlob: lastTake.blob,
        audioMimeType: lastTake.mimeType,
        apiKey: config.apiKey,
        modelId: config.modelId,
        evaluationModelId: config.evaluationModelId,
        signal: controller.signal,
      });

      if (abortRef.current !== controller) return;

      await saveClipAnalysis(result);
      if (abortRef.current !== controller) return;
      setAnalyzedTakeUrl(lastTake.url);
      setHistoryIndex(0);
      if (result.overallScore >= SUCCESS_SOUND_MIN_SCORE) {
        playSuccessSound();
      } else {
        playReadySound();
      }
    } catch (err) {
      if (abortRef.current !== controller) return;
      if (err instanceof GeminiAnalysisError && err.code === 'ABORTED') {
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Failed to analyze recording. Please retry.';
      setErrorMessage(message);

      if (err instanceof GeminiAnalysisError && err.shouldPromptApiKey) {
        setSettingsReason(message);
        setPendingAnalyzeAfterSave(true);
        setSettingsOpen(true);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setAnalyzing(false);
      }
    }
  }, [lastTake, isRecording, clip, cancelInFlight]);

  const handleSettingsSaved = () => {
    const shouldRetry = pendingAnalyzeAfterSave && hasAiApiKey() && Boolean(lastTake) && !isRecording;
    setPendingAnalyzeAfterSave(false);
    setSettingsReason(null);
    if (shouldRetry) {
      void runAnalysis();
    }
  };

  const openSettings = (reason: string | null) => {
    setSettingsReason(reason);
    setPendingAnalyzeAfterSave(true);
    setSettingsOpen(true);
  };

  const closeSettings = () => {
    setSettingsOpen(false);
    setPendingAnalyzeAfterSave(false);
    setSettingsReason(null);
  };

  const canAnalyze = Boolean(lastTake) && !isRecording && !analyzing;
  const alreadyAnalyzedThisTake = Boolean(lastTake && analyzedTakeUrl === lastTake.url);
  const current = analyses[historyIndex] ?? null;
  const previous = analyses[historyIndex + 1] ?? null;
  const currentRubric = current ? normalizeClipRubric(current.rubric) : null;
  const previousRubric = previous ? normalizeClipRubric(previous.rubric) : null;
  const overallDelta = current && previous ? current.overallScore - previous.overallScore : null;
  const bestScore =
    bestRecord !== null
      ? Math.max(bestRecord.bestScore, ...analyses.map((a) => a.overallScore))
      : null;
  const hasNewer = historyIndex > 0;
  const hasOlder = historyIndex < analyses.length - 1;
  const hasResults = Boolean(current || (errorMessage && !analyzing));

  return {
    analyses,
    current,
    currentRubric,
    previousRubric,
    overallDelta,
    bestScore,
    historyIndex,
    setHistoryIndex,
    hasNewer,
    hasOlder,
    analyzing,
    errorMessage,
    canAnalyze,
    alreadyAnalyzedThisTake,
    hasResults,
    runAnalysis,
    cancelInFlight,
    settingsOpen,
    settingsReason,
    openSettings,
    closeSettings,
    handleSettingsSaved,
  };
}

export type SpeechAnalysisState = ReturnType<typeof useSpeechAnalysis>;

export function SpeechAnalysisRecorder({
  analysis,
  lastTake,
  isRecording,
  elapsedSec,
  onStartRecording,
  onStopRecording,
  embedded = false,
  recorderHeader,
}: {
  analysis: SpeechAnalysisState;
  lastTake: RecordedTake | null;
  isRecording: boolean;
  elapsedSec: number;
  onStartRecording: () => void;
  onStopRecording: () => void;
  embedded?: boolean;
  recorderHeader?: ReactNode;
}) {
  const { analyzing, canAnalyze, alreadyAnalyzedThisTake, cancelInFlight, runAnalysis } = analysis;

  const analyzeButton = analyzing ? (
    <button
      type="button"
      aria-label="Cancel analysis"
      title="Cancel analysis"
      onClick={cancelInFlight}
      className="w-9 h-9 shrink-0 inline-flex items-center justify-center rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
    >
      <X className="w-3.5 h-3.5" />
    </button>
  ) : (
    <button
      type="button"
      disabled={!canAnalyze}
      aria-label={alreadyAnalyzedThisTake ? 'Re-analyze Take' : 'AI Analyze'}
      title={alreadyAnalyzedThisTake ? 'Re-analyze Take' : 'AI Analyze'}
      onClick={() => void runAnalysis()}
      className={`w-9 h-9 shrink-0 inline-flex items-center justify-center rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed${
        alreadyAnalyzedThisTake ? ' opacity-55' : ''
      }`}
    >
      <Sparkles className="w-3.5 h-3.5" />
    </button>
  );

  const recordAndAnalyzeRow = (
    <div className="flex w-full items-stretch gap-1.5">
      {!isRecording ? (
        <button
          type="button"
          aria-label="Record"
          title="Record"
          onClick={onStartRecording}
          className="flex-1 h-9 rounded-[9px] bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 hover:bg-[var(--accent-primary-hover)] transition-colors cursor-pointer"
        >
          <Mic className="w-[15px] h-[15px]" />
          <span>{lastTake ? 'Re-record' : 'Record'}</span>
        </button>
      ) : (
        <button
          type="button"
          aria-label="Stop recording"
          title="Stop recording"
          onClick={onStopRecording}
          className="flex-1 h-9 rounded-[9px] bg-[var(--accent-warm)] text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
        >
          <Square className="w-[13px] h-[13px]" />
          <span>Stop ({elapsedSec}s)</span>
        </button>
      )}

      {analyzeButton}
    </div>
  );

  if (embedded) {
    return (
      <div className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 flex flex-col gap-2.5">
        {recorderHeader}
        {recordAndAnalyzeRow}
      </div>
    );
  }

  return recordAndAnalyzeRow;
}

export function SpeechAnalysisResults({
  analysis,
  lastTake,
  isRecording,
  flushTopOnMobile = false,
}: {
  analysis: SpeechAnalysisState;
  lastTake: RecordedTake | null;
  isRecording: boolean;
  flushTopOnMobile?: boolean;
}) {
  const {
    analyses,
    current,
    currentRubric,
    previousRubric,
    overallDelta,
    bestScore,
    historyIndex,
    setHistoryIndex,
    hasNewer,
    hasOlder,
    analyzing,
    errorMessage,
    runAnalysis,
    openSettings,
  } = analysis;

  const showError = Boolean(errorMessage && !analyzing);

  return (
    <>
      {/* Inline error state */}
      {showError && (
        <div
          role="alert"
          className="rounded-[10px] border border-[var(--grade-slipped-border)] bg-[var(--grade-slipped-bg)] px-3 py-2 space-y-1.5"
        >
          <div className="flex items-start gap-2 text-xs text-[var(--rate-slipped)]">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="leading-snug">{errorMessage}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {lastTake && !isRecording && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void runAnalysis()}
                className="px-2 py-1 text-[11px]"
              >
                <RotateCcw className="w-3 h-3" /> Retry
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openSettings(errorMessage)}
              className="px-2 py-1 text-[11px]"
            >
              <Settings2 className="w-3 h-3" /> API Key &amp; Model
            </Button>
          </div>
        </div>
      )}

      {/* Verdict & persistent history pager */}
      {current && (
        <div
          aria-label="AI Speech Analysis"
          className={`border-t border-[var(--border-subtle)] pt-[14px] ${
            flushTopOnMobile && !showError ? 'max-lg:border-t-0 max-lg:pt-0' : ''
          } flex flex-col gap-3`}
        >
          {/* Header: Score + Best + Date + Left/Right History Pager */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-[10px] min-w-0">
              <span
                className={`inline-flex items-baseline rounded-[8px] px-[9px] py-[3px] tabular-nums leading-none ${getScorePillClasses(current.overallScore)}`}
              >
                <span className="text-[17px] font-bold tracking-[-0.02em]">
                  {current.overallScore}
                </span>
                <span className="text-[11.5px] font-medium opacity-[0.78] ml-px">/100</span>
              </span>

              <div className="min-w-0 flex flex-col leading-tight">
                {(overallDelta !== null || (bestScore !== null && analyses.length > 1)) && (
                  <div className="flex items-center gap-[7px] text-[11px] font-semibold tabular-nums">
                    {overallDelta !== null && <ScoreDelta delta={overallDelta} />}
                    {bestScore !== null && analyses.length > 1 && (
                      <span className="text-[var(--ink-muted)] font-medium">Best {bestScore}</span>
                    )}
                  </div>
                )}
                <span className="text-[11px] text-[var(--ink-muted)] truncate">
                  {formatAnalysisTimestamp(current.createdAt)}
                </span>
              </div>
            </div>

            {analyses.length > 1 && (
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-[7px] py-[3px] text-[11.5px] font-medium tabular-nums text-[var(--ink-secondary)] shrink-0">
                  <button
                    type="button"
                    aria-label="Older analysis"
                    disabled={!hasOlder}
                    onClick={() => setHistoryIndex((i) => Math.min(analyses.length - 1, i + 1))}
                    className="inline-flex items-center justify-center p-0.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span>
                    {analyses.length - historyIndex} / {analyses.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Newer analysis"
                    disabled={!hasNewer}
                    onClick={() => setHistoryIndex((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center justify-center p-0.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Tiny attempt score trend graph */}
          <ScoreTrendSparkline analyses={analyses} activeId={current.id} />

          {/* Short Verdict */}
          <p className="text-[13px] font-medium text-[var(--ink-primary)] leading-[1.5]">
            {current.verdict}
          </p>

          {/* Optional concrete phonetic win */}
          {current.nailed && (
            <div className="flex items-center gap-[7px] rounded-[8px] bg-[var(--nailed-bg)] text-[var(--nailed-text)] px-[11px] py-2 text-[12.5px] leading-[1.4]">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>
                <span className="font-semibold">Nailed:</span> {current.nailed}
              </span>
            </div>
          )}

          {/* Compact 4-axis weighted rubric strip (0–5 per criterion) */}
          {currentRubric && (
            <div className="grid grid-cols-4 gap-[10px] py-0.5">
              {RUBRIC_ITEMS.map(({ key, label, fullLabel, weight }) => {
                const val = currentRubric[key];
                const delta = previousRubric ? val - previousRubric[key] : null;
                const pct = Math.max(0, Math.min(100, (val / 5) * 100));
                return (
                  <div
                    key={key}
                    title={`${fullLabel} (${weight}%)`}
                    className="flex flex-col gap-[3px] min-w-0"
                  >
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="text-[11px] font-medium text-[var(--ink-muted)]">
                        {label}
                      </span>
                      {delta !== null && <ScoreDelta delta={delta} />}
                    </div>
                    <div className="flex items-baseline gap-1 min-w-0">
                      <span className="text-[12.5px] font-semibold text-[var(--ink-primary)] tabular-nums">
                        {val}/5
                      </span>
                      <span className="text-[10px] font-normal text-[var(--ink-muted)]">
                        {weight}%
                      </span>
                    </div>
                    <div className="h-[3px] w-full rounded-full bg-[var(--border-subtle)] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          val < 5 ? 'bg-[var(--accent-strong)]' : 'bg-[var(--accent-primary)]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Concise word-level tips (major before minor, all confidence levels) */}
          {current.tips.length > 0 && (
            <ul className="flex flex-col border-t border-[var(--border-subtle)]">
              {current.tips.map((tip, idx) => (
                <li
                  key={`${tip.word}-${idx}`}
                  className="py-[10px] border-b border-[var(--border-subtle)] last:border-b-0 last:pb-0.5 text-[12px] leading-[1.5] text-[var(--ink-secondary)]"
                >
                  <div className="flex items-baseline flex-wrap gap-1.5 mb-0.5">
                    {tip.severity === 'major' && (
                      <span className="inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.05em] leading-[1.2] bg-[var(--sev-major-bg)] text-[var(--sev-major-text)]">
                        Major
                      </span>
                    )}
                    {tip.severity === 'minor' && (
                      <span className="inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.05em] leading-[1.2] bg-[var(--sev-minor-bg)] text-[var(--sev-minor-text)]">
                        Minor
                      </span>
                    )}
                    <strong className="text-[var(--ink-primary)] font-semibold text-[12.5px]">
                      {tip.word}
                    </strong>
                    {tip.speakerDid || tip.youDid ? (
                      <span>
                        —{' '}
                        {tip.speakerDid && <span>Video: {tip.speakerDid}</span>}
                        {tip.speakerDid && tip.youDid && <span> · </span>}
                        {tip.youDid && <span>You: {tip.youDid}</span>}
                      </span>
                    ) : null}
                  </div>
                  {tip.fix && (
                    <div className="mt-[3px] text-[var(--ink-secondary)]">
                      <strong className="font-medium text-[var(--ink-primary)]">Fix:</strong>{' '}
                      {tip.fix}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

export function SpeechAnalysisPanel({
  clip,
  lastTake,
  isRecording,
  elapsedSec,
  onStartRecording,
  onStopRecording,
  embedded = false,
  recorderHeader,
}: SpeechAnalysisPanelProps) {
  const analysis = useSpeechAnalysis({ clip, lastTake, isRecording });

  return (
    <>
      <SpeechAnalysisRecorder
        analysis={analysis}
        lastTake={lastTake}
        isRecording={isRecording}
        elapsedSec={elapsedSec}
        onStartRecording={onStartRecording}
        onStopRecording={onStopRecording}
        embedded={embedded}
        recorderHeader={recorderHeader}
      />

      <SpeechAnalysisResults
        analysis={analysis}
        lastTake={lastTake}
        isRecording={isRecording}
      />

      <AiSettingsModal
        open={analysis.settingsOpen}
        onClose={analysis.closeSettings}
        onSaved={analysis.handleSettingsSaved}
        reason={analysis.settingsReason}
      />
    </>
  );
}
