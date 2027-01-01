import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Mic,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { getAiConfig, hasAiApiKey, subscribeAiConfig } from '../../core/ai/aiConfig';
import {
  analyzeRecordingWithGemini,
  GeminiAnalysisError,
} from '../../core/ai/geminiSpeechAnalyzer';
import {
  analyzeRecordingWithLocalApi,
  LocalAnalysisError,
} from '../../core/ai/localSpeechAnalyzer';
import { CLIP_RUBRIC_WEIGHTS, normalizeClipRubric } from '../../core/ai/speechRubric';
import { saveClipAnalysis } from '../../core/db/actions';
import { db } from '../../core/db/database';
import type { DictionaryIndex } from '../../core/dictionary/dictionaryService';
import type {
  ClipAnalysisRecord,
  ClipRubricScores,
  LocalHintItem,
  LocalSubscores,
  LocalWordScore,
  VideoClip,
} from '../../core/types/entities';
import { FEATURE_META, type FeatureTag } from '../../core/types/taxonomy';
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

const LOCAL_SUBSCORE_ITEMS: ReadonlyArray<{
  key: keyof LocalSubscores;
  label: string;
  fullLabel: string;
  weight: number;
}> = [
  { key: 'phonemeAccuracy', label: 'Phonemes', fullLabel: 'Phoneme accuracy', weight: 40 },
  { key: 'featureChecks', label: 'RP Features', fullLabel: 'Modern RP feature checks', weight: 30 },
  { key: 'prosodyRhythm', label: 'Prosody', fullLabel: 'Prosody & rhythm', weight: 20 },
  { key: 'completeness', label: 'Complete', fullLabel: 'Completeness', weight: 10 },
];

function getFeatureLabel(feature: string): string {
  return FEATURE_META[feature as FeatureTag]?.label ?? feature;
}

function getGatekeeperReasonLabel(reason: string | null): string {
  if (reason === 'silence_or_no_speech') return 'Silence detected';
  if (reason === 'wrong_line_or_unintelligible') return 'Wrong line spoken';
  if (reason === 'skipped_words') return 'Words skipped';
  return 'Score capped';
}

type ScoreTier = 'clean' | 'shaky' | 'slipped';

function getScoreTier(score: number): ScoreTier {
  if (score >= 80) return 'clean';
  if (score >= 60) return 'shaky';
  return 'slipped';
}

function getFeatureTier(feat: { passed: boolean; score: number }): ScoreTier {
  if (feat.passed && feat.score >= 80) return 'clean';
  if (feat.score >= 60) return 'shaky';
  return 'slipped';
}

function isFeatureImportant(feat: { passed: boolean; score: number }): boolean {
  return !feat.passed || feat.score < 80;
}

function isWordImportant(word: { score: number }): boolean {
  return word.score < 80;
}

function getTierDotClass(tier: ScoreTier): string {
  if (tier === 'clean') return 'bg-[var(--rate-clean)]';
  if (tier === 'shaky') return 'bg-[var(--rate-shaky)]';
  return 'bg-[var(--rate-slipped)]';
}

function getTierTextClass(tier: ScoreTier): string {
  if (tier === 'clean') return 'text-[var(--rate-clean)]';
  if (tier === 'shaky') return 'text-[var(--rate-shaky)]';
  return 'text-[var(--rate-slipped)]';
}

function getWordAlignmentReason(word: LocalWordScore, hints: LocalHintItem[]): string {
  const lowerWord = word.word.toLowerCase();
  const matchingHint = hints.find((h) => h.word.toLowerCase() === lowerWord);
  if (matchingHint) return matchingHint.message;

  const weakPhonemes = word.phonemes
    .filter((p) => !p.whitelisted && p.gopScore < 75)
    .sort((a, b) => a.gopScore - b.gopScore);
  if (weakPhonemes.length > 0) {
    const p = weakPhonemes[0];
    if (p.topAlternative) {
      return `/${p.phoneme}/ sounded closer to /${p.topAlternative}/ (${Math.round(p.gopScore)}/100)`;
    }
    return `Weak /${p.phoneme}/ (${Math.round(p.gopScore)}/100)`;
  }

  if (!word.decodedIpa) {
    return 'Word unclear or skipped in recording.';
  }
  if (word.score < 80) {
    return 'Slight phoneme drift from target Modern RP.';
  }
  if (word.phonemes.some((p) => p.whitelisted)) {
    return 'Matched target RP cleanly (glottal T accepted).';
  }
  return 'Matched target RP cleanly.';
}

const TIER_SORT_RANK: Record<ScoreTier, number> = {
  slipped: 0,
  shaky: 1,
  clean: 2,
};

function CollapsibleReveal({
  open,
  children,
}: {
  open: boolean;
  children: ReactNode;
}) {
  return (
    <div
      aria-hidden={!open}
      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
      }`}
    >
      <div className="overflow-hidden">
        <div
          className={`flex flex-col gap-1.5 transition-transform duration-200 ease-out ${
            open ? 'translate-y-0' : '-translate-y-1'
          }`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

function formatDebugValue(value: unknown, suffix = ''): string {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    const rounded = Number.isInteger(value) ? String(value) : value.toFixed(2);
    return `${rounded}${suffix}`;
  }
  return `${String(value)}${suffix}`;
}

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
  const [useLocalScorer, setUseLocalScorer] = useState(() => getAiConfig().useLocalScorer);

  useEffect(() => subscribeAiConfig((c) => setUseLocalScorer(c.useLocalScorer)), []);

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
    if (!config.useLocalScorer && !config.apiKey) {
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
      const result = config.useLocalScorer
        ? await analyzeRecordingWithLocalApi({
            clip,
            audioBlob: lastTake.blob,
            audioMimeType: lastTake.mimeType,
            baseUrl: config.localScorerUrl,
            signal: controller.signal,
          })
        : await analyzeRecordingWithGemini({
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
      if (err instanceof LocalAnalysisError && err.code === 'ABORTED') {
        return;
      }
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
    const canRunNow = getAiConfig().useLocalScorer || hasAiApiKey();
    const shouldRetry = pendingAnalyzeAfterSave && canRunNow && Boolean(lastTake) && !isRecording;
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
    previous,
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
    useLocalScorer,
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
    previous,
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
    useLocalScorer,
    runAnalysis,
    openSettings,
  } = analysis;

  const showError = Boolean(errorMessage && !analyzing);
  const localDetails = current?.localDetails ?? null;
  const previousLocalSubscores = previous?.localDetails?.subscores ?? null;
  const sortedLocalFeatures = localDetails
    ? [...localDetails.features].sort((a, b) => {
        const tierDiff = TIER_SORT_RANK[getFeatureTier(a)] - TIER_SORT_RANK[getFeatureTier(b)];
        if (tierDiff !== 0) return tierDiff;
        if (a.isPrimary !== b.isPrimary) return Number(b.isPrimary) - Number(a.isPrimary);
        return a.score - b.score;
      })
    : [];

  const [featuresExpanded, setFeaturesExpanded] = useState(false);
  const [wordsExpanded, setWordsExpanded] = useState(false);

  useEffect(() => {
    setFeaturesExpanded(false);
    setWordsExpanded(false);
  }, [current?.id]);

  const importantFeatures = sortedLocalFeatures.filter(isFeatureImportant);
  const cleanFeatures = sortedLocalFeatures.filter((f) => !isFeatureImportant(f));
  const hiddenGreenFeaturesCount = cleanFeatures.length;

  const sortedWords = localDetails
    ? [...localDetails.words].sort((a, b) => {
        const tierDiff = TIER_SORT_RANK[getScoreTier(a.score)] - TIER_SORT_RANK[getScoreTier(b.score)];
        if (tierDiff !== 0) return tierDiff;
        if (a.score !== b.score) return a.score - b.score;
        return a.index - b.index;
      })
    : [];
  const importantWords = sortedWords.filter(isWordImportant);
  const cleanWords = sortedWords.filter((w) => !isWordImportant(w));
  const hiddenGreenWordsCount = cleanWords.length;

  const renderFeatureCard = (feat: (typeof sortedLocalFeatures)[number]) => {
    const tier = getFeatureTier(feat);
    return (
      <div
        key={feat.feature}
        className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-2 flex flex-col gap-1.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className={`w-2 h-2 rounded-full shrink-0 ${getTierDotClass(tier)}`} />
            <span className="text-[12px] font-semibold text-[var(--ink-primary)] truncate">
              {getFeatureLabel(feat.feature)}
            </span>
            {feat.isPrimary && (
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.04em] px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] shrink-0">
                Primary
              </span>
            )}
          </div>
          <span
            className={`text-[12px] font-semibold tabular-nums shrink-0 ${getTierTextClass(tier)}`}
          >
            {Math.round(feat.score)}/100
          </span>
        </div>
        {feat.checks.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {feat.checks.map((chk, idx) => (
              <span
                key={`${chk.word}-${chk.wordIndex}-${idx}`}
                className={`inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--ink-secondary)] tabular-nums ${
                  chk.isTriggerWord ? 'underline decoration-dotted' : ''
                }`}
              >
                <span className="font-medium text-[var(--ink-primary)]">{chk.word}</span>
                <span className="text-[var(--ink-muted)]">·</span>
                <span>{Math.round(chk.score)}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderWordCard = (w: (typeof sortedWords)[number]) => {
    const tier = getScoreTier(w.score);
    const reason = getWordAlignmentReason(w, localDetails?.hints ?? []);
    return (
      <div
        key={`${w.index}-${w.word}`}
        className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-2 flex flex-col gap-1"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            <span className={`w-2 h-2 rounded-full shrink-0 ${getTierDotClass(tier)}`} />
            <span
              className={`text-[12.5px] font-semibold text-[var(--ink-primary)] ${
                w.isTriggerWord ? 'underline decoration-dotted underline-offset-2' : ''
              }`}
            >
              {w.word}
            </span>
            {w.features.map((f) => (
              <span
                key={f}
                className="text-[9.5px] font-medium px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--ink-muted)] shrink-0"
              >
                {getFeatureLabel(f)}
              </span>
            ))}
          </div>
          <span
            className={`text-[12px] font-semibold tabular-nums shrink-0 ${getTierTextClass(tier)}`}
          >
            {Math.round(w.score)}/100
          </span>
        </div>
        <div className="flex flex-col gap-0.5 pl-3.5 text-[11px] leading-[1.4] text-[var(--ink-secondary)]">
          <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
            Expected /{w.expectedIpa}/ · Heard {w.decodedIpa ? `/${w.decodedIpa}/` : '(unclear)'}
          </span>
          <span>{reason}</span>
        </div>
      </div>
    );
  };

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
              <Settings2 className="w-3 h-3" /> {useLocalScorer ? 'Scoring Settings' : 'API Key & Model'}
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
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[11px] text-[var(--ink-muted)] truncate">
                    {formatAnalysisTimestamp(current.createdAt)}
                  </span>
                  {localDetails && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] shrink-0">
                      Local RP
                    </span>
                  )}
                </div>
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

          {/* Local Modern RP Breakdown vs Historical Gemini Rubric */}
          {localDetails ? (
            <>
              {/* Gatekeeper cap banner */}
              {localDetails.gatekeeper.capped && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--grade-slipped-border)] bg-[var(--grade-slipped-bg)] px-[11px] py-2 text-[12px] text-[var(--rate-slipped)]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-semibold">
                      Capped at {localDetails.gatekeeper.capValue ?? current.overallScore}/100
                    </span>
                    <span className="text-[var(--ink-secondary)] truncate">
                      · {getGatekeeperReasonLabel(localDetails.gatekeeper.reason)}
                    </span>
                  </div>
                  <span className="text-[11px] font-medium tabular-nums shrink-0 text-[var(--ink-secondary)]">
                    {Math.round(localDetails.gatekeeper.wordCoverage * 100)}% coverage
                  </span>
                </div>
              )}

              {/* 4-axis local subscores strip */}
              <div className="grid grid-cols-4 gap-[10px] py-0.5">
                {LOCAL_SUBSCORE_ITEMS.map(({ key, label, fullLabel, weight }) => {
                  const val = Math.round(localDetails.subscores[key]);
                  const prevVal = previousLocalSubscores
                    ? Math.round(previousLocalSubscores[key])
                    : null;
                  const delta = prevVal !== null ? val - prevVal : null;
                  const pct = Math.max(0, Math.min(100, val));
                  return (
                    <div
                      key={key}
                      title={`${fullLabel} (${weight}%)`}
                      className="flex flex-col gap-[3px] min-w-0"
                    >
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[11px] font-medium text-[var(--ink-muted)] truncate">
                          {label}
                        </span>
                        {delta !== null && <ScoreDelta delta={delta} />}
                      </div>
                      <div className="flex items-baseline gap-1 min-w-0">
                        <span className="text-[12.5px] font-semibold text-[var(--ink-primary)] tabular-nums">
                          {val}/100
                        </span>
                        <span className="text-[10px] font-normal text-[var(--ink-muted)]">
                          {weight}%
                        </span>
                      </div>
                      <div className="h-[3px] w-full rounded-full bg-[var(--border-subtle)] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            val < 80 ? 'bg-[var(--accent-strong)]' : 'bg-[var(--accent-primary)]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Modern RP Feature Checks (ordered red → yellow → green; green glides open) */}
              {sortedLocalFeatures.length > 0 && (
                <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                  <div className="flex items-center justify-between gap-2 min-h-[22px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--ink-muted)] truncate">
                        Modern RP Features
                      </span>
                      <span className="text-[10.5px] font-medium text-[var(--ink-muted)] tabular-nums shrink-0">
                        {importantFeatures.length > 0
                          ? `${importantFeatures.length} to review`
                          : `All ${sortedLocalFeatures.length} clean`}
                      </span>
                    </div>
                    {hiddenGreenFeaturesCount > 0 && (
                      <button
                        type="button"
                        aria-expanded={featuresExpanded}
                        onClick={() => setFeaturesExpanded((prev) => !prev)}
                        className="h-[22px] inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[10.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors shrink-0 tabular-nums cursor-pointer"
                      >
                        <span>
                          {featuresExpanded
                            ? 'Collapse'
                            : `Show all (${sortedLocalFeatures.length})`}
                        </span>
                        <ChevronDown
                          className={`w-3 h-3 transition-transform duration-200 ease-out ${
                            featuresExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    )}
                  </div>
                  {importantFeatures.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {importantFeatures.map(renderFeatureCard)}
                    </div>
                  )}
                  {cleanFeatures.length > 0 && (
                    <CollapsibleReveal open={featuresExpanded}>
                      {cleanFeatures.map(renderFeatureCard)}
                    </CollapsibleReveal>
                  )}
                </div>
              )}

              {/* Per-word alignment list (ordered red → yellow → green; green glides open) */}
              {sortedWords.length > 0 && (
                <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                  <div className="flex items-center justify-between gap-2 min-h-[22px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--ink-muted)] truncate">
                        Word Alignment
                      </span>
                      <span className="text-[10.5px] font-medium text-[var(--ink-muted)] tabular-nums shrink-0">
                        {importantWords.length > 0
                          ? `${importantWords.length} to review`
                          : `All ${sortedWords.length} clean`}
                      </span>
                    </div>
                    {hiddenGreenWordsCount > 0 && (
                      <button
                        type="button"
                        aria-expanded={wordsExpanded}
                        onClick={() => setWordsExpanded((prev) => !prev)}
                        className="h-[22px] inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[10.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors shrink-0 tabular-nums cursor-pointer"
                      >
                        <span>
                          {wordsExpanded ? 'Collapse' : `Show all (${sortedWords.length})`}
                        </span>
                        <ChevronDown
                          className={`w-3 h-3 transition-transform duration-200 ease-out ${
                            wordsExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    )}
                  </div>
                  {importantWords.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {importantWords.map(renderWordCard)}
                    </div>
                  )}
                  {cleanWords.length > 0 && (
                    <CollapsibleReveal open={wordsExpanded}>
                      {cleanWords.map(renderWordCard)}
                    </CollapsibleReveal>
                  )}
                </div>
              )}

              {/* Deterministic hints */}
              {localDetails.hints.length > 0 && (
                <ul className="flex flex-col border-t border-[var(--border-subtle)]">
                  {localDetails.hints.map((hint, idx) => (
                    <li
                      key={`${hint.feature}-${hint.word}-${idx}`}
                      className="py-[10px] border-b border-[var(--border-subtle)] last:border-b-0 last:pb-0.5 text-[12px] leading-[1.5] text-[var(--ink-secondary)]"
                    >
                      <div className="flex items-baseline flex-wrap gap-1.5 mb-0.5">
                        {hint.severity === 'major' && (
                          <span className="inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.05em] leading-[1.2] bg-[var(--sev-major-bg)] text-[var(--sev-major-text)]">
                            Major
                          </span>
                        )}
                        {hint.severity === 'minor' && (
                          <span className="inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.05em] leading-[1.2] bg-[var(--sev-minor-bg)] text-[var(--sev-minor-text)]">
                            Minor
                          </span>
                        )}
                        <strong className="text-[var(--ink-primary)] font-semibold text-[12.5px]">
                          {hint.word}
                        </strong>
                        <span className="text-[var(--ink-muted)] text-[11px]">
                          {getFeatureLabel(hint.feature)}
                        </span>
                      </div>
                      <div className="mt-[2px] text-[var(--ink-secondary)]">{hint.message}</div>
                    </li>
                  ))}
                </ul>
              )}

              {/* Collapsible Debug Metrics */}
              <details className="border-t border-[var(--border-subtle)] pt-2 text-[11px] text-[var(--ink-muted)]">
                <summary className="cursor-pointer select-none font-medium text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] transition-colors">
                  Debug metrics
                </summary>
                <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2.5 tabular-nums">
                  <span>Device</span>
                  <span className="text-[var(--ink-secondary)]">
                    {formatDebugValue(localDetails.debug.device)}
                  </span>
                  <span>Total time</span>
                  <span className="text-[var(--ink-secondary)]">
                    {formatDebugValue(localDetails.debug.totalMs, ' ms')}
                  </span>
                  <span>Ref cache hit</span>
                  <span className="text-[var(--ink-secondary)]">
                    {formatDebugValue(localDetails.debug.refCacheHit)}
                  </span>
                  <span>VAD voiced duration</span>
                  <span className="text-[var(--ink-secondary)]">
                    {formatDebugValue(localDetails.debug.vadVoicedSec, ' s')}
                  </span>
                  <span>Raw GOP / Ref GOP</span>
                  <span className="text-[var(--ink-secondary)]">
                    {formatDebugValue(localDetails.debug.rawGop)} /{' '}
                    {formatDebugValue(localDetails.debug.refGop)}
                  </span>
                  <span>F0 DTW / Corr</span>
                  <span className="text-[var(--ink-secondary)]">
                    {formatDebugValue(localDetails.debug.f0Dtw)} /{' '}
                    {formatDebugValue(localDetails.debug.f0Corr)}
                  </span>
                  <span>Completeness coverage</span>
                  <span className="text-[var(--ink-secondary)]">
                    {Math.round(localDetails.gatekeeper.wordCoverage * 100)}% words ·{' '}
                    {Math.round(localDetails.gatekeeper.phonemeCoverage * 100)}% phonemes
                  </span>
                  <span className="col-span-2 mt-1 pt-1 border-t border-[var(--border-subtle)] break-words">
                    <span className="font-medium">Decoded IPA: </span>
                    <span className="font-mono text-[10.5px] text-[var(--ink-secondary)]">
                      {formatDebugValue(localDetails.debug.decodedIpa)}
                    </span>
                  </span>
                </div>
              </details>
            </>
          ) : (
            <>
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
            </>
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
