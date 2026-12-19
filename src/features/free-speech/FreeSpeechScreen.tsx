import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  AudioLines,
  ChevronLeft,
  ChevronRight,
  Dices,
  Mic,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { getAiConfig, hasAiApiKey } from '../../core/ai/aiConfig';
import { analyzeFreeSpeechWithGemini } from '../../core/ai/freeSpeechAnalyzer';
import { GeminiAnalysisError } from '../../core/ai/geminiClient';
import { transcribeAudioWithGemini } from '../../core/ai/geminiTranscription';
import { saveFreeSpeechAnalysis } from '../../core/db/actions';
import { db } from '../../core/db/database';
import {
  loadDictionary,
  type DictionaryIndex,
} from '../../core/dictionary/dictionaryService';
import type { SpeechTabMode } from '../../core/notation/speechTab';
import { getTranscriptClips } from '../../core/transcripts/transcriptLoader';
import type { FreeSpeechAnalysisRecord } from '../../core/types/entities';
import { useAudioRecorder } from '../../shared/audio/useAudioRecorder';
import { RecordingPlayback } from '../../shared/audio/RecordingPlayback';
import { SpeechTabText } from '../../shared/notation/SpeechTabText';
import { SpeechTabGuideButton } from '../../shared/notation/SpeechTabGuideButton';
import { Button } from '../../shared/ui/Button';
import { Card } from '../../shared/ui/Card';
import { AiSettingsModal } from '../ai/AiSettingsModal';
import { WordQuickPopover } from '../dictionary/WordQuickPopover';
import {
  getScoreBadgeClasses,
  ScoreDelta,
  ScoreTrendChart,
} from '../speech-analysis/ScoreTrendChart';

type PendingAction = 'transcribe' | 'analyze' | null;

const TAB_MODES: ReadonlyArray<{ id: SpeechTabMode; label: string }> = [
  { id: 'rhythm', label: 'Rhythm' },
  { id: 'full', label: 'Full Cues' },
  { id: 'plain', label: 'Plain Lens' },
];

const PRACTICE_SENTENCES = Array.from(
  new Set(
    getTranscriptClips()
      .map((clip) => clip.transcript?.trim() ?? '')
      .filter(Boolean),
  ),
);

function pickRandomPracticeSentence(exclude?: string): string | null {
  if (PRACTICE_SENTENCES.length === 0) return null;
  const candidates =
    PRACTICE_SENTENCES.length > 1
      ? PRACTICE_SENTENCES.filter((sentence) => sentence !== exclude)
      : PRACTICE_SENTENCES;
  return candidates[Math.floor(Math.random() * candidates.length)] ?? PRACTICE_SENTENCES[0];
}

const RUBRIC_ITEMS: ReadonlyArray<{
  key: keyof FreeSpeechAnalysisRecord['rubric'];
  label: string;
}> = [
  { key: 'vowels', label: 'Vowels' },
  { key: 'consonantsAndNonRhoticity', label: 'Cons.' },
  { key: 'stressAndWeakForms', label: 'Stress' },
  { key: 'linkingAndRhythm', label: 'Link' },
  { key: 'intonation', label: 'Tone' },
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

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message : fallback;
}

function ActionError({
  message,
  onRetry,
  onOpenSettings,
}: {
  message: string;
  onRetry: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-[var(--rate-slipped)]/30 bg-[var(--rate-slipped-soft)] px-3 py-2 space-y-1.5"
    >
      <div className="flex items-start gap-2 text-xs text-[var(--rate-slipped)]">
        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span className="leading-snug">{message}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          onClick={onRetry}
          className="px-2 py-1 text-[11px]"
        >
          <RotateCcw className="w-3 h-3" /> Retry
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onOpenSettings}
          className="px-2 py-1 text-[11px]"
        >
          <Settings2 className="w-3 h-3" /> API Key &amp; Model
        </Button>
      </div>
    </div>
  );
}

export function FreeSpeechScreen() {
  const recorder = useAudioRecorder();

  const analyses =
    useLiveQuery(
      async () =>
        (await db.freeSpeechAnalyses.toArray()).sort((a, b) => b.createdAt - a.createdAt),
      [],
      [] as FreeSpeechAnalysisRecord[],
    ) ?? [];

  const [transcript, setTranscript] = useState('');
  const [transcribing, setTranscribing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsReason, setSettingsReason] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notationMode, setNotationMode] = useState<SpeechTabMode>('rhythm');
  const [dictIndex, setDictIndex] = useState<DictionaryIndex | null>(null);
  const [lookupWord, setLookupWord] = useState<string | null>(null);

  const transcribeAbortRef = useRef<AbortController | null>(null);
  const analyzeAbortRef = useRef<AbortController | null>(null);

  const cancelTranscription = useCallback(() => {
    transcribeAbortRef.current?.abort();
    transcribeAbortRef.current = null;
    setTranscribing(false);
  }, []);

  const cancelAnalysis = useCallback(() => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    setAnalyzing(false);
  }, []);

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

  useEffect(() => {
    return () => {
      transcribeAbortRef.current?.abort();
      analyzeAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (recorder.isRecording) {
      cancelTranscription();
      cancelAnalysis();
    }
  }, [recorder.isRecording, cancelTranscription, cancelAnalysis]);

  useEffect(() => {
    if (analyses.length === 0) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (!selectedId) {
      setSelectedId(analyses[0].id);
    }
  }, [analyses, selectedId]);

  const selectedIndexRaw = selectedId
    ? analyses.findIndex((a) => a.id === selectedId)
    : -1;
  const currentIndex =
    selectedIndexRaw >= 0 ? selectedIndexRaw : analyses.length > 0 ? 0 : -1;
  const current = currentIndex >= 0 ? analyses[currentIndex] : null;
  const previous =
    currentIndex >= 0 && currentIndex + 1 < analyses.length
      ? analyses[currentIndex + 1]
      : null;
  const overallDelta =
    current && previous ? current.overallScore - previous.overallScore : null;
  const bestScore = useMemo(
    () =>
      analyses.length > 0
        ? analyses.reduce((best, item) => Math.max(best, item.overallScore), 0)
        : null,
    [analyses],
  );
  const hasOlder = currentIndex >= 0 && currentIndex < analyses.length - 1;
  const hasNewer = currentIndex > 0;

  const runTranscription = useCallback(
    async (replaceConfirmed: boolean) => {
      const take = recorder.lastTake;
      if (!take || recorder.isRecording || transcribing || analyzing) return;

      if (!replaceConfirmed && transcript.trim()) {
        setConfirmReplace(true);
        return;
      }

      const config = getAiConfig();
      if (!config.apiKey) {
        setSettingsReason('Enter your Gemini API key to transcribe recordings.');
        setPendingAction('transcribe');
        setSettingsOpen(true);
        return;
      }

      cancelAnalysis();
      const controller = new AbortController();
      transcribeAbortRef.current = controller;
      setTranscribing(true);
      setTranscribeError(null);
      setConfirmReplace(false);

      try {
        const text = await transcribeAudioWithGemini({
          audioBlob: take.blob,
          audioMimeType: take.mimeType,
          apiKey: config.apiKey,
          signal: controller.signal,
        });
        if (transcribeAbortRef.current !== controller) return;
        setTranscript(text);
      } catch (err) {
        if (transcribeAbortRef.current !== controller) return;
        if (err instanceof GeminiAnalysisError && err.code === 'ABORTED') return;
        const message = getErrorMessage(err, 'Failed to transcribe recording. Please retry.');
        setTranscribeError(message);
        if (err instanceof GeminiAnalysisError && err.shouldPromptApiKey) {
          setSettingsReason(message);
          setPendingAction('transcribe');
          setSettingsOpen(true);
        }
      } finally {
        if (transcribeAbortRef.current === controller) {
          transcribeAbortRef.current = null;
          setTranscribing(false);
        }
      }
    },
    [recorder.lastTake, recorder.isRecording, transcribing, analyzing, transcript, cancelAnalysis],
  );

  const runAnalysis = useCallback(async () => {
    const take = recorder.lastTake;
    const trimmedTranscript = transcript.trim();
    if (
      !take ||
      recorder.isRecording ||
      !trimmedTranscript ||
      analyzing ||
      transcribing
    ) {
      return;
    }

    const config = getAiConfig();
    if (!config.apiKey) {
      setSettingsReason('Enter your Gemini API key to analyze recordings.');
      setPendingAction('analyze');
      setSettingsOpen(true);
      return;
    }

    cancelTranscription();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    setAnalyzing(true);
    setAnalyzeError(null);

    try {
      const result = await analyzeFreeSpeechWithGemini({
        transcript: trimmedTranscript,
        audioBlob: take.blob,
        audioMimeType: take.mimeType,
        apiKey: config.apiKey,
        modelId: config.modelId,
        signal: controller.signal,
      });
      if (analyzeAbortRef.current !== controller) return;

      await saveFreeSpeechAnalysis(result);
      if (analyzeAbortRef.current !== controller) return;
      setSelectedId(result.id);
    } catch (err) {
      if (analyzeAbortRef.current !== controller) return;
      if (err instanceof GeminiAnalysisError && err.code === 'ABORTED') return;
      const message = getErrorMessage(err, 'Failed to analyze recording. Please retry.');
      setAnalyzeError(message);
      if (err instanceof GeminiAnalysisError && err.shouldPromptApiKey) {
        setSettingsReason(message);
        setPendingAction('analyze');
        setSettingsOpen(true);
      }
    } finally {
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
        setAnalyzing(false);
      }
    }
  }, [
    recorder.lastTake,
    recorder.isRecording,
    transcript,
    analyzing,
    transcribing,
    cancelTranscription,
  ]);

  const handleSettingsSaved = () => {
    const action = pendingAction;
    setPendingAction(null);
    setSettingsReason(null);
    if (!hasAiApiKey()) return;
    if (action === 'transcribe' && recorder.lastTake && !recorder.isRecording) {
      void runTranscription(true);
    } else if (
      action === 'analyze' &&
      recorder.lastTake &&
      !recorder.isRecording &&
      transcript.trim()
    ) {
      void runAnalysis();
    }
  };

  const closeSettings = () => {
    setSettingsOpen(false);
    setPendingAction(null);
    setSettingsReason(null);
  };

  const handleGenerateSentence = () => {
    const sentence = pickRandomPracticeSentence(transcript.trim());
    if (!sentence) return;
    cancelTranscription();
    cancelAnalysis();
    recorder.resetRecording();
    setTranscript(sentence);
    setConfirmReplace(false);
    setTranscribeError(null);
    setAnalyzeError(null);
    setPendingAction(null);
    setSettingsReason(null);
    setSettingsOpen(false);
    setSelectedId(analyses[0]?.id ?? null);
  };

  const handleStartRecording = async () => {
    cancelTranscription();
    cancelAnalysis();
    setTranscribeError(null);
    setAnalyzeError(null);
    setConfirmReplace(false);
    setPendingAction(null);
    setSettingsReason(null);
    await recorder.startRecording();
  };

  const handleStopRecording = async () => {
    setTranscribeError(null);
    setAnalyzeError(null);
    await recorder.stopRecording();
  };

  const openSettingsFor = (action: Exclude<PendingAction, null>, reason: string) => {
    setSettingsReason(reason);
    setPendingAction(action);
    setSettingsOpen(true);
  };

  const canRecord = !transcribing && !analyzing;
  const canTranscribe =
    Boolean(recorder.lastTake) && !recorder.isRecording && !transcribing && !analyzing;
  const canAnalyze =
    Boolean(recorder.lastTake) &&
    !recorder.isRecording &&
    Boolean(transcript.trim()) &&
    !analyzing &&
    !transcribing;

  return (
    <div className="space-y-4 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-primary)]">
            Free Speech
          </span>
          <h1 className="text-lg sm:text-xl font-bold text-[var(--ink-primary)] leading-tight">
            Speak freely, get Modern RP feedback
          </h1>
          <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
            Record any sentence, add what you said, then let AI judge your accent on its own.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT: record, transcribe/edit transcript, analyze */}
        <div className="lg:col-span-5 space-y-3">
          <Card elevated className="p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-primary)]">
                  Step 1 · Record
                </span>
                <p className="text-xs text-[var(--ink-muted)]">
                  Start recording, say a sentence naturally, then stop.
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Generate random sentence"
                onClick={handleGenerateSentence}
                title="Reset and generate a random practice sentence"
                className="shrink-0 px-2 py-1"
              >
                <Dices className="w-3.5 h-3.5" />
              </Button>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                  {recorder.isRecording
                    ? `Recording (${recorder.elapsedSec}s)...`
                    : recorder.lastTake
                      ? `Take ready (${recorder.lastTake.durationSec}s)`
                      : 'No recording yet'}
                </span>
              </div>

              {recorder.error && (
                <p className="text-xs text-[var(--rate-slipped)]">{recorder.error}</p>
              )}

              <RecordingPlayback
                take={recorder.lastTake}
                heightClassName="h-9"
              />

              {!recorder.isRecording ? (
                <Button
                  variant="primary"
                  size="md"
                  disabled={!canRecord}
                  onClick={() => void handleStartRecording()}
                  className="w-full"
                >
                  <Mic className="w-4 h-4" />
                  {recorder.lastTake ? 'Re-record' : 'Record'}
                </Button>
              ) : (
                <Button
                  variant="warm"
                  size="md"
                  onClick={() => void handleStopRecording()}
                  className="w-full"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop ({recorder.elapsedSec}s)
                </Button>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="free-speech-transcript"
                  className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-secondary)]"
                >
                  Step 2 · Transcript
                </label>

                {transcribing ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={cancelTranscription}
                    aria-label="Cancel transcription"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel transcribe
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!canTranscribe}
                    onClick={() => void runTranscription(false)}
                  >
                    <AudioLines className="w-3.5 h-3.5" />
                    {transcript.trim() ? 'Re-transcribe' : 'AI Transcribe'}
                  </Button>
                )}
              </div>

              <textarea
                id="free-speech-transcript"
                aria-label="Free Speech transcript"
                rows={4}
                value={transcript}
                disabled={recorder.isRecording || transcribing}
                onChange={(e) => {
                  setTranscript(e.target.value);
                  setConfirmReplace(false);
                }}
                placeholder="Type what you said, or use AI Transcribe..."
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--ink-primary)] leading-relaxed"
              />
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    Transcript
                  </span>
                  {transcript.trim() && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div
                        role="group"
                        aria-label="Transcript notation mode"
                        className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5"
                      >
                        {TAB_MODES.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            aria-pressed={notationMode === m.id}
                            onClick={() => setNotationMode(m.id)}
                            className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                              notationMode === m.id
                                ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-sm)]'
                                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                      <SpeechTabGuideButton />
                    </div>
                  )}
                </div>

                {transcript.trim() ? (
                  <SpeechTabText
                    text={transcript.trim()}
                    activeFeat="weak-forms"
                    mode={notationMode}
                    dictIndex={dictIndex}
                    onWordClick={(word) => setLookupWord(word)}
                  />
                ) : (
                  <p className="text-xs text-[var(--ink-muted)]">
                    Your transcript will appear here with notation.
                  </p>
                )}
              </div>

              {confirmReplace && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2.5 space-y-2">
                  <p className="text-xs text-[var(--ink-secondary)]">
                    Replace your current transcript with an AI transcription?
                  </p>
                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmReplace(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void runTranscription(true)}
                    >
                      Replace transcript
                    </Button>
                  </div>
                </div>
              )}

              {transcribeError && !transcribing && (
                <ActionError
                  message={transcribeError}
                  onRetry={() => void runTranscription(true)}
                  onOpenSettings={() => openSettingsFor('transcribe', transcribeError)}
                />
              )}
            </div>

            <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-secondary)]">
                Step 3 · Analyze
              </span>

              {analyzing ? (
                <Button
                  variant="warm"
                  size="lg"
                  onClick={cancelAnalysis}
                  className="w-full"
                >
                  <X className="w-4 h-4" />
                  Cancel analysis
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="lg"
                  disabled={!canAnalyze}
                  onClick={() => void runAnalysis()}
                  className="w-full"
                >
                  <Sparkles className="w-4 h-4" />
                  AI Analyze
                </Button>
              )}

              {!recorder.lastTake && (
                <p className="text-[11px] text-[var(--ink-muted)]">
                  Record a take first, then add its transcript to analyze.
                </p>
              )}
              {recorder.lastTake && !transcript.trim() && (
                <p className="text-[11px] text-[var(--ink-muted)]">
                  Add or transcribe what you said to enable analysis.
                </p>
              )}

              {analyzeError && !analyzing && (
                <ActionError
                  message={analyzeError}
                  onRetry={() => void runAnalysis()}
                  onOpenSettings={() => openSettingsFor('analyze', analyzeError)}
                />
              )}
            </div>
          </Card>
        </div>

        {/* RIGHT: Separate saved history + score graph + selected feedback */}
        <div className="lg:col-span-7">
          <Card elevated className="p-4 sm:p-5 space-y-4">
            {!current ? (
              <div className="py-10 text-center space-y-1.5">
                <Sparkles className="w-6 h-6 mx-auto text-[var(--ink-muted)]" />
                <h2 className="text-sm font-bold text-[var(--ink-primary)]">
                  Your Free Speech history will appear here
                </h2>
                <p className="text-xs text-[var(--ink-muted)] max-w-md mx-auto">
                  Every AI analysis is saved without the audio so you can track your Modern RP
                  scores over time.
                </p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--ink-primary)]">
                      Free Speech History
                    </h2>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      {analyses.length} saved attempt{analyses.length === 1 ? '' : 's'} · audio is
                      never stored
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5 shrink-0">
                    <button
                      type="button"
                      aria-label="Older attempt"
                      disabled={!hasOlder}
                      onClick={() => {
                        if (currentIndex >= 0 && analyses[currentIndex + 1]) {
                          setSelectedId(analyses[currentIndex + 1].id);
                        }
                      }}
                      className="p-1 rounded-md text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-1.5 text-[11px] font-semibold tabular-nums text-[var(--ink-secondary)]">
                      {analyses.length - currentIndex} / {analyses.length}
                    </span>
                    <button
                      type="button"
                      aria-label="Newer attempt"
                      disabled={!hasNewer}
                      onClick={() => {
                        if (currentIndex > 0 && analyses[currentIndex - 1]) {
                          setSelectedId(analyses[currentIndex - 1].id);
                        }
                      }}
                      className="p-1 rounded-md text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Score trend graph over all Free Speech attempts */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      Score History
                    </span>
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      Click a point to view that attempt
                    </span>
                  </div>
                  <ScoreTrendChart
                    analyses={analyses}
                    activeId={current.id}
                    onSelect={setSelectedId}
                    ariaLabel="Free Speech score history graph"
                  />
                </div>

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
                          {bestScore !== null && analyses.length > 1 && (
                            <span>Best {bestScore}</span>
                          )}
                        </div>
                      )}
                      <div className="text-[11px] text-[var(--ink-muted)] truncate">
                        {formatAnalysisTimestamp(current.createdAt)}
                      </div>
                    </div>
                  </div>
                </div>

                <p className="text-xs font-medium text-[var(--ink-primary)] leading-snug">
                  {current.verdict}
                </p>

                <div className="grid grid-cols-5 gap-1">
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

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    What you said
                  </span>
                  <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                    {current.transcript}
                  </p>
                </div>

                {current.tips.length > 0 ? (
                  <ul className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                    {current.tips.map((tip, idx) => (
                      <li
                        key={`${tip.word}-${tip.youDid}-${idx}`}
                        className="text-[11px] leading-snug text-[var(--ink-secondary)] space-y-0.5"
                      >
                        <div>
                          <strong className="text-[var(--accent-primary)]">{tip.word}</strong>
                          {tip.youDid && (
                            <span className="text-[var(--ink-muted)]">
                              {' '}— You: {tip.youDid}
                            </span>
                          )}
                        </div>
                        {tip.fix && (
                          <div className="text-[var(--ink-primary)]">
                            <span className="font-semibold text-[var(--ink-secondary)]">
                              Fix:
                            </span>{' '}
                            {tip.fix}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-[var(--rate-clean)] border-t border-[var(--border-subtle)] pt-2.5">
                    No clear Modern RP slips detected in this take.
                  </p>
                )}
              </>
            )}
          </Card>
        </div>
      </div>

      <WordQuickPopover word={lookupWord} onClose={() => setLookupWord(null)} />

      <AiSettingsModal
        open={settingsOpen}
        onClose={closeSettings}
        onSaved={handleSettingsSaved}
        reason={settingsReason}
        subtitle="Add your own API key for Free Speech transcription and Modern RP analysis"
      />
    </div>
  );
}
