import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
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
import { saveClipAnalysis } from '../../core/db/actions';
import { db } from '../../core/db/database';
import type { DictionaryIndex } from '../../core/dictionary/dictionaryService';
import type { ClipAnalysisRecord, VideoClip } from '../../core/types/entities';
import type { RecordedTake } from '../../shared/audio/useAudioRecorder';
import { Button } from '../../shared/ui/Button';
import { AiSettingsModal } from '../ai/AiSettingsModal';

interface SpeechAnalysisPanelProps {
  clip: VideoClip;
  lastTake: RecordedTake | null;
  isRecording: boolean;
  elapsedSec: number;
  dictIndex: DictionaryIndex | null;
  onStartRecording: () => void;
  onStopRecording: () => void;
}

const RUBRIC_ITEMS: ReadonlyArray<{
  key: keyof ClipAnalysisRecord['rubric'];
  label: string;
}> = [
  { key: 'vowels', label: 'Vowels' },
  { key: 'consonantsAndNonRhoticity', label: 'Cons.' },
  { key: 'stressAndWeakForms', label: 'Stress' },
  { key: 'linkingAndRhythm', label: 'Link' },
  { key: 'intonation', label: 'Tone' },
];

export function getScoreColorVar(score: number): string {
  if (score >= 80) return 'var(--rate-clean)';
  if (score >= 60) return 'var(--rate-shaky)';
  return 'var(--rate-slipped)';
}

export function getScoreBadgeClasses(score: number): string {
  if (score >= 80) {
    return 'bg-[var(--rate-clean-soft)] text-[var(--rate-clean)] border-[var(--rate-clean)]/25';
  }
  if (score >= 60) {
    return 'bg-[var(--rate-shaky-soft)] text-[var(--rate-shaky)] border-[var(--rate-shaky)]/25';
  }
  return 'bg-[var(--rate-slipped-soft)] text-[var(--rate-slipped)] border-[var(--rate-slipped)]/25';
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

function ScoreDelta({ delta, className = '' }: { delta: number; className?: string }) {
  if (delta === 0) return null;
  const colorClass = delta > 0 ? 'text-[var(--rate-clean)]' : 'text-[var(--rate-slipped)]';
  const label = delta > 0 ? `+${delta}` : `${delta}`;
  return (
    <span className={`text-[9px] font-bold tabular-nums leading-none ${colorClass} ${className}`}>
      {label}
    </span>
  );
}

export function ScoreTrendSparkline({
  analyses,
  activeId,
}: {
  analyses: ClipAnalysisRecord[];
  activeId: string;
}) {
  if (analyses.length < 2) return null;

  // Chronological order (oldest -> newest)
  const ordered = [...analyses].reverse();
  const scores = ordered.map((a) => a.overallScore);
  const rawMin = Math.min(...scores);
  const rawMax = Math.max(...scores);
  const yMin = Math.max(0, rawMin - 10);
  const yMax = Math.min(100, rawMax + 20);
  const ySpan = Math.max(1, yMax - yMin);

  const width = 260;
  const height = 38;
  const padX = 6;
  const padY = 5;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const coords = ordered.map((a, idx) => {
    const x = padX + (idx / (ordered.length - 1)) * plotW;
    const y = padY + plotH - ((a.overallScore - yMin) / ySpan) * plotH;
    return { x, y, attempt: idx + 1, score: a.overallScore, id: a.id };
  });

  const linePoints = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return (
    <div className="flex items-center gap-1.5" aria-label="Score trend across attempts">
      <div className="flex flex-col justify-between h-[38px] text-[8px] leading-none text-[var(--ink-muted)] tabular-nums shrink-0 text-right w-5">
        <span>{Math.round(yMax)}</span>
        <span>{Math.round(yMin)}</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[38px] overflow-visible"
        role="img"
        aria-label="Attempt scores over time"
      >
        <line
          x1={padX}
          x2={width - padX}
          y1={height - padY}
          y2={height - padY}
          stroke="var(--border-subtle)"
          strokeWidth="1"
        />
        <polyline
          fill="none"
          stroke="var(--accent-primary)"
          strokeWidth="1.75"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={linePoints}
        />
        {coords.map((p) => {
          const isActive = p.id === activeId;
          const dotColor = getScoreColorVar(p.score);
          return (
            <circle
              key={p.id}
              cx={p.x}
              cy={p.y}
              r={isActive ? 3.2 : 2.1}
              fill={isActive ? dotColor : 'var(--bg-surface)'}
              stroke={dotColor}
              strokeWidth="1.5"
            >
              <title>{`#${p.attempt}: ${p.score}/100`}</title>
            </circle>
          );
        })}
      </svg>
    </div>
  );
}

export function SpeechAnalysisPanel({
  clip,
  lastTake,
  isRecording,
  elapsedSec,
  dictIndex,
  onStartRecording,
  onStopRecording,
}: SpeechAnalysisPanelProps) {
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
        dictIndex,
        signal: controller.signal,
      });

      if (abortRef.current !== controller) return;

      await saveClipAnalysis(result);
      setAnalyzedTakeUrl(lastTake.url);
      setHistoryIndex(0);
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
  }, [lastTake, isRecording, clip, dictIndex, cancelInFlight]);

  const handleSettingsSaved = () => {
    const shouldRetry = pendingAnalyzeAfterSave && hasAiApiKey() && Boolean(lastTake) && !isRecording;
    setPendingAnalyzeAfterSave(false);
    setSettingsReason(null);
    if (shouldRetry) {
      void runAnalysis();
    }
  };

  const canAnalyze = Boolean(lastTake) && !isRecording && !analyzing;
  const alreadyAnalyzedThisTake = Boolean(lastTake && analyzedTakeUrl === lastTake.url);
  const current = analyses[historyIndex] ?? null;
  const previous = analyses[historyIndex + 1] ?? null;
  const overallDelta = current && previous ? current.overallScore - previous.overallScore : null;
  const bestScore =
    bestRecord !== null
      ? Math.max(bestRecord.bestScore, ...analyses.map((a) => a.overallScore))
      : null;
  const hasNewer = historyIndex > 0;
  const hasOlder = historyIndex < analyses.length - 1;

  return (
    <div className="space-y-2.5">
      {/* Full-width grouped Record + AI Analyze bar directly beneath recording */}
      <div className="flex w-full items-stretch">
        {!isRecording ? (
          <Button
            variant="primary"
            size="sm"
            aria-label="Record"
            title="Record"
            onClick={onStartRecording}
            className="flex-1 justify-center rounded-r-none"
          >
            <Mic className="w-4 h-4" />
            <span>{lastTake ? 'Re-record' : 'Record'}</span>
          </Button>
        ) : (
          <Button
            variant="warm"
            size="sm"
            aria-label="Stop recording"
            title="Stop recording"
            onClick={onStopRecording}
            className="flex-1 justify-center rounded-r-none"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Stop ({elapsedSec}s)</span>
          </Button>
        )}

        <Button
          variant="secondary"
          size="sm"
          disabled={!canAnalyze}
          onClick={() => void runAnalysis()}
          className={`flex-1 justify-center rounded-l-none -ml-px${alreadyAnalyzedThisTake && !analyzing ? ' opacity-55' : ''}`}
        >
          {analyzing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Comparing...
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5" />
              {alreadyAnalyzedThisTake ? 'Re-analyze Take' : 'AI Analyze'}
            </>
          )}
        </Button>

        {analyzing && (
          <Button
            variant="ghost"
            size="sm"
            aria-label="Cancel analysis"
            title="Cancel analysis"
            onClick={cancelInFlight}
            className="ml-1 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>

      {/* Inline error state */}
      {errorMessage && !analyzing && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--rate-slipped)]/30 bg-[var(--rate-slipped-soft)] px-3 py-2 space-y-1.5"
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
              onClick={() => {
                setSettingsReason(errorMessage);
                setPendingAnalyzeAfterSave(true);
                setSettingsOpen(true);
              }}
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
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2.5"
        >
          {/* Header: Score + Best + Date + Left/Right History Pager */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`inline-flex items-baseline gap-0.5 rounded-lg border px-2 py-0.5 text-sm font-bold tabular-nums ${getScoreBadgeClasses(current.overallScore)}`}
              >
                {current.overallScore}
                <span className="text-[10px] font-semibold opacity-80">/100</span>
              </span>

              <div className="min-w-0">
                {(overallDelta !== null || (bestScore !== null && analyses.length > 1)) && (
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-secondary)]">
                    {overallDelta !== null && <ScoreDelta delta={overallDelta} />}
                    {bestScore !== null && analyses.length > 1 && <span>Best {bestScore}</span>}
                  </div>
                )}
                <div className="text-[11px] text-[var(--ink-muted)] truncate">
                  {formatAnalysisTimestamp(current.createdAt)}
                </div>
              </div>
            </div>

            {analyses.length > 1 && (
              <div className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5 shrink-0">
                <button
                  type="button"
                  aria-label="Older analysis"
                  disabled={!hasOlder}
                  onClick={() => setHistoryIndex((i) => Math.min(analyses.length - 1, i + 1))}
                  className="p-1 rounded-md text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-1.5 text-[11px] font-semibold tabular-nums text-[var(--ink-secondary)]">
                  {analyses.length - historyIndex} / {analyses.length}
                </span>
                <button
                  type="button"
                  aria-label="Newer analysis"
                  disabled={!hasNewer}
                  onClick={() => setHistoryIndex((i) => Math.max(0, i - 1))}
                  className="p-1 rounded-md text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Tiny attempt score trend graph */}
          <ScoreTrendSparkline analyses={analyses} activeId={current.id} />

          {/* Short Verdict */}
          <p className="text-xs font-medium text-[var(--ink-primary)] leading-snug">
            {current.verdict}
          </p>

          {/* Compact 5-axis rubric strip */}
          <div className="grid grid-cols-5 gap-1 pt-0.5">
            {RUBRIC_ITEMS.map(({ key, label }) => {
              const val = current.rubric[key];
              const delta = previous ? val - previous.rubric[key] : null;
              return (
                <div
                  key={key}
                  className="rounded-md bg-[var(--bg-subtle)]/70 px-1.5 py-1 text-center"
                >
                  <div className="text-[10px] text-[var(--ink-muted)] leading-tight">
                    <span className="relative inline-block">
                      {label}
                      {delta !== null && (
                        <ScoreDelta
                          delta={delta}
                          className="absolute left-full top-1/2 -translate-y-1/2 ml-0.5"
                        />
                      )}
                    </span>
                  </div>
                  <div className="text-[11px] font-bold tabular-nums text-[var(--ink-primary)] leading-tight mt-0.5">
                    {val}/20
                  </div>
                </div>
              );
            })}
          </div>

          {/* Concise word-level tips */}
          {current.tips.length > 0 && (
            <ul className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
              {current.tips.map((tip, idx) => (
                <li
                  key={`${tip.word}-${idx}`}
                  className="text-[11px] leading-snug text-[var(--ink-secondary)] space-y-0.5"
                >
                  <div>
                    <strong className="text-[var(--accent-primary)]">{tip.word}</strong>
                    {tip.speakerDid || tip.youDid ? (
                      <span className="text-[var(--ink-muted)]">
                        {' '}—{' '}
                        {tip.speakerDid && <span>Video: {tip.speakerDid}</span>}
                        {tip.speakerDid && tip.youDid && <span> · </span>}
                        {tip.youDid && <span>You: {tip.youDid}</span>}
                      </span>
                    ) : null}
                  </div>
                  {tip.fix && (
                    <div className="text-[var(--ink-primary)]">
                      <span className="font-semibold text-[var(--ink-secondary)]">Fix:</span>{' '}
                      {tip.fix}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <AiSettingsModal
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          setPendingAnalyzeAfterSave(false);
          setSettingsReason(null);
        }}
        onSaved={handleSettingsSaved}
        reason={settingsReason}
      />
    </div>
  );
}
