import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, EyeOff, EllipsisVertical, Flame, Mic, Square, Flag } from 'lucide-react';
import { useAllClips } from '../../core/clips/useClips';
import { db, DEFAULT_USER_PROGRESS } from '../../core/db/database';
import {
  completePracticeInDb,
  hideClip,
  logSlipInDb,
  recordClipRating,
  recordLiveAuditRatings,
  saveClipTranscriptOverride,
  saveLiveRecording,
} from '../../core/db/actions';
import {
  buildClipQueue,
  resolveClipQueueByIds,
  type ClipQueueItem,
} from '../../core/srs/scheduler';
import { toLocalDateKey } from '../../core/streak/streakEngine';
import { RecordingDownloadButton } from '../../shared/audio/RecordingDownloadButton';
import type { RecordedTake } from '../../shared/audio/useAudioRecorder';
import type { AudioRecording, Rating, VideoClip } from '../../core/types/entities';
import { FEATURE_META, type FeatureTag } from '../../core/types/taxonomy';
import { useAudioRecorder } from '../../shared/audio/useAudioRecorder';
import { Button } from '../../shared/ui/Button';
import { Card } from '../../shared/ui/Card';
import { TagChip } from '../../shared/ui/Primitives';
import { ClipPracticeCard } from './ClipPracticeCard';

type SessionStep = 'cards' | 'live' | 'audit' | 'summary';

const SESSION_STARTED_STORAGE_KEY = 'accent.session.startedAt';

const GRADE_BUTTON_CLASSES: Record<Rating, string> = {
  clean: 'bg-[var(--grade-clean-bg)] text-[var(--grade-clean-text)]',
  shaky: 'bg-[var(--grade-shaky-bg)] text-[var(--grade-shaky-text)]',
  slipped: 'bg-[var(--grade-slipped-bg)] text-[var(--grade-slipped-text)]',
};

function isSessionStep(value: string | null): value is SessionStep {
  return value === 'cards' || value === 'live' || value === 'audit' || value === 'summary';
}

/** `card` is 1-based in the URL to match the visible "Card 3 / 5" label. */
function parseCardParam(raw: string | null): number {
  if (!raw) return 0;
  const oneBased = Number.parseInt(raw, 10);
  if (!Number.isFinite(oneBased) || oneBased < 1) return 0;
  return oneBased - 1;
}

function parsePinnedQueueParam(raw: string | null): string[] | null {
  if (!raw) return null;
  const ids = raw
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return ids.length > 0 ? ids : null;
}

const LIVE_PROMPTS = [
  'Describe what you worked on today and one thing you want to finish tomorrow.',
  'Explain how you make your morning coffee or tea, step by step, without rushing.',
  'Give a 60-second review of a book, film, or podcast you enjoyed recently.',
  'Describe a city or neighbourhood you know well and what makes it feel distinct.',
  'Talk through a small problem you solved this week and how you approached it.',
  'Explain a hobby or skill you care about as if telling a friend over coffee.',
];

interface SessionRunnerScreenProps {
  onFlagSlipWithWord?: (word: string, features?: FeatureTag[]) => void;
}

export function SessionRunnerScreen({ onFlagSlipWithWord }: SessionRunnerScreenProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawMode = searchParams.get('mode');
  const mode: 'express' | 'standard' | 'sprint' =
    rawMode === 'express' || rawMode === 'sprint' ? rawMode : 'standard';

  const filterFeat = (searchParams.get('feat') as FeatureTag | null) || undefined;
  const filterSpeaker = searchParams.get('speaker') || undefined;
  const onlySlips = searchParams.get('slipBuster') === '1';
  const targetClipId = searchParams.get('clipId') || undefined;
  const singleCard = searchParams.get('count') === '1';
  const isSingleCardSprint = mode === 'sprint' && singleCard && !onlySlips && !targetClipId;

  const progress =
    useLiveQuery(() => db.userProgress.get('singleton'), []) ?? DEFAULT_USER_PROGRESS;
  const { allClips, visibleClips, loading: clipsLoading } = useAllClips();
  const allSlipsRaw = useLiveQuery(() => db.loggedSlips.toArray(), []);
  const allRecordings = useLiveQuery(() => db.recordings.toArray(), []) ?? [];

  const steps: SessionStep[] = useMemo(() => {
    if (isSingleCardSprint) {
      return ['cards'];
    }
    if (mode === 'express' || mode === 'sprint') {
      return ['cards', 'summary'];
    }
    return ['cards', 'live', 'audit', 'summary'];
  }, [mode, isSingleCardSprint]);

  const requestedStep = searchParams.get('step');
  const currentStep: SessionStep =
    isSessionStep(requestedStep) && steps.includes(requestedStep) ? requestedStep : 'cards';
  const stepIdx = Math.max(0, steps.indexOf(currentStep));

  const [sessionStartedAt, setSessionStartedAt] = useState(() => {
    const hasResumeParams =
      searchParams.has('step') || searchParams.has('card') || searchParams.has('q');
    if (hasResumeParams) {
      try {
        const stored = Number(window.sessionStorage.getItem(SESSION_STARTED_STORAGE_KEY));
        if (Number.isFinite(stored) && stored > 0) return stored;
      } catch {
        // ignore storage failures and fall back to now
      }
    }
    return Date.now();
  });
  const sessionStartRef = useRef<number>(sessionStartedAt);
  const cardStartRef = useRef<number>(Date.now());
  const recordedCardSecondsRef = useRef<number>(0);
  const ratingInFlightRef = useRef(false);
  const [queue, setQueue] = useState<ClipQueueItem[] | null>(null);
  const [cardTurn, setCardTurn] = useState(0);
  const [justRecordedId, setJustRecordedId] = useState<string | null>(null);
  const [cardMenuOpen, setCardMenuOpen] = useState(false);
  const cardMenuRef = useRef<HTMLDivElement | null>(null);
  const [completionInfo, setCompletionInfo] = useState<{
    sessionCounter: number;
    streakCount: number;
  } | null>(null);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(SESSION_STARTED_STORAGE_KEY, String(sessionStartedAt));
    } catch {
      // ignore storage failures
    }
  }, [sessionStartedAt]);

  const pinnedQueueKey = searchParams.get('q') ?? '';

  // Snapshot queue once data is loaded, or rehydrate the pinned queue from the URL.
  useEffect(() => {
    if (queue === null && !clipsLoading && allSlipsRaw !== undefined) {
      const pinnedIds = parsePinnedQueueParam(pinnedQueueKey);
      if (pinnedIds) {
        const pinnedQueue = resolveClipQueueByIds({
          ids: pinnedIds,
          clips: allClips,
          slips: allSlipsRaw,
        });
        if (pinnedQueue) {
          setQueue(pinnedQueue);
          return;
        }
      }
      const limit = targetClipId || singleCard ? 1 : 5;
      const built = buildClipQueue({
        clips: targetClipId ? allClips : visibleClips,
        slips: allSlipsRaw,
        limit,
        filterFeat,
        filterSpeaker,
        onlySlips,
        clipId: targetClipId,
        randomize: mode === 'sprint',
        dailyRoutine: mode === 'express' || mode === 'standard',
      });
      setQueue(built);
    }
  }, [
    queue,
    clipsLoading,
    allClips,
    visibleClips,
    allSlipsRaw,
    mode,
    filterFeat,
    filterSpeaker,
    onlySlips,
    targetClipId,
    singleCard,
    pinnedQueueKey,
  ]);

  const maxCardIndex = queue && queue.length > 0 ? queue.length - 1 : 0;
  const cardIndex = Math.min(parseCardParam(searchParams.get('card')), maxCardIndex);
  const currentCard = queue?.[cardIndex];

  // Cards already cleared in this session drive live triggers/features.
  // Deriving them from queue + position keeps the state intact across refreshes.
  const practicedClips = useMemo(() => {
    if (!queue) return [];
    if (currentStep !== 'cards') return queue.map((item) => item.clip);
    return queue.slice(0, cardIndex).map((item) => item.clip);
  }, [queue, currentStep, cardIndex]);

  // Keep the URL as the source of truth: step, 1-based card, and pinned clip order.
  const pinnedQueueParam = useMemo(
    () => (queue && queue.length > 0 ? queue.map((item) => item.clip.id).join(',') : null),
    [queue],
  );

  useEffect(() => {
    if (queue === null) return;
    const next = new URLSearchParams(searchParams);
    next.set('step', currentStep);
    if (currentStep === 'cards') {
      next.set('card', String(cardIndex + 1));
    } else {
      next.delete('card');
    }
    if (pinnedQueueParam) {
      next.set('q', pinnedQueueParam);
    } else {
      next.delete('q');
    }
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, queue, currentStep, cardIndex, pinnedQueueParam]);

  useEffect(() => {
    cardStartRef.current = Date.now();
    setCardMenuOpen(false);
  }, [currentCard?.clip.id, cardIndex, cardTurn]);

  useEffect(() => {
    if (!cardMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (cardMenuRef.current && !cardMenuRef.current.contains(e.target as Node)) {
        setCardMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCardMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [cardMenuOpen]);

  // Live trigger pills from practiced clips' triggerWords + active slips (3-4 pills)
  const liveTriggers = useMemo(() => {
    const out: string[] = [];
    const pushUnique = (word: string) => {
      const clean = word.trim();
      if (!clean) return;
      if (!out.some((x) => x.toLowerCase() === clean.toLowerCase())) {
        out.push(clean);
      }
    };

    const queuedSlips = (allSlipsRaw ?? []).filter((x) => x.status === 'queued');
    for (const s of queuedSlips.slice(0, 2)) {
      pushUnique(s.wordOrPhrase);
    }
    for (const c of practicedClips) {
      for (const w of c.triggerWords ?? []) {
        pushUnique(w);
        if (out.length >= 4) break;
      }
      if (out.length >= 4) break;
    }
    for (const s of queuedSlips.slice(2)) {
      if (out.length >= 4) break;
      pushUnique(s.wordOrPhrase);
    }
    if (out.length < 3) {
      for (const c of practicedClips) {
        if (!c.transcript) continue;
        const words = c.transcript
          .replace(/[^a-zA-Z\s']/g, '')
          .split(/\s+/)
          .filter((w) => w.length >= 4);
        for (const w of words) {
          pushUnique(w.toLowerCase());
          if (out.length >= 4) break;
        }
        if (out.length >= 4) break;
      }
    }
    return out.slice(0, 4);
  }, [allSlipsRaw, practicedClips]);

  const liveFeatures = useMemo(() => {
    const set = new Set<FeatureTag>();
    for (const c of practicedClips) {
      set.add(c.primaryFeat);
    }
    if (set.size === 0) {
      set.add('dark-l');
      set.add('weak-forms');
    }
    return Array.from(set).slice(0, 4);
  }, [practicedClips]);

  const todayKey = toLocalDateKey();
  const todayRecording: AudioRecording | undefined = useMemo(() => {
    return allRecordings
      .filter((r) => toLocalDateKey(new Date(r.createdAt)) === todayKey && r.blob.size > 0)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
  }, [allRecordings, todayKey]);

  const previousUnauditedRecording: AudioRecording | undefined = useMemo(() => {
    return allRecordings
      .filter((r) => !r.auditedAt && r.id !== justRecordedId)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
  }, [allRecordings, justRecordedId]);

  const advanceStep = async () => {
    const nextIdx = stepIdx + 1;
    const nextStep = steps[nextIdx];
    if (nextStep === 'summary' && !completionInfo) {
      const elapsedSec = Math.max(1, Math.round((Date.now() - sessionStartRef.current) / 1000));
      const remainingSec = Math.max(0, elapsedSec - recordedCardSecondsRef.current);
      const res = await completePracticeInDb(
        mode === 'sprint' ? 'sprint' : 'session',
        remainingSec,
      );
      setCompletionInfo(res);
    }
    if (!nextStep) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('step', nextStep);
    if (nextStep === 'cards') {
      nextParams.set('card', '1');
    } else {
      nextParams.delete('card');
    }
    setSearchParams(nextParams, { replace: true });
  };

  const handleNextRandomCard = (options?: {
    excludeClipIds?: string[];
    allowFallbackToCurrent?: boolean;
    masteredSlipId?: string;
  }): boolean => {
    const excludeSet = new Set(
      options?.excludeClipIds ?? (currentCard ? [currentCard.clip.id] : []),
    );
    const allowFallback = options?.allowFallbackToCurrent ?? true;
    const slips = options?.masteredSlipId
      ? (allSlipsRaw ?? []).filter((s) => s.id !== options.masteredSlipId)
      : (allSlipsRaw ?? []);

    const filteredPool =
      excludeSet.size > 0
        ? visibleClips.filter((c) => !excludeSet.has(c.id))
        : visibleClips;

    let built = buildClipQueue({
      clips: filteredPool,
      slips,
      limit: 1,
      filterFeat,
      filterSpeaker,
      onlySlips: false,
      randomize: true,
      dailyRoutine: false,
    });

    if (built.length === 0 && allowFallback && excludeSet.size > 0) {
      built = buildClipQueue({
        clips: visibleClips,
        slips,
        limit: 1,
        filterFeat,
        filterSpeaker,
        onlySlips: false,
        randomize: true,
        dailyRoutine: false,
      });
    }

    if (built.length === 0) return false;
    setQueue(built);
    setCardTurn((n) => n + 1);
    cardStartRef.current = Date.now();
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('step', 'cards');
    nextParams.set('card', '1');
    nextParams.set('q', built.map((item) => item.clip.id).join(','));
    setSearchParams(nextParams, { replace: true });
    return true;
  };

  const handleRateCard = async (rating: Rating) => {
    if (!currentCard || ratingInFlightRef.current) return;
    ratingInFlightRef.current = true;
    try {
      const cardSec = Math.min(
        600,
        Math.max(1, Math.round((Date.now() - cardStartRef.current) / 1000)),
      );
      await recordClipRating({
        clip: currentCard.clip,
        rating,
        fromSlip: currentCard.fromSlip,
        durationSec: cardSec,
      });
      recordedCardSecondsRef.current += cardSec;

      if (isSingleCardSprint) {
        const elapsedSec = Math.max(1, Math.round((Date.now() - sessionStartRef.current) / 1000));
        const remainingSec = Math.max(0, elapsedSec - recordedCardSecondsRef.current);
        await completePracticeInDb('sprint', remainingSec);
        const now = Date.now();
        sessionStartRef.current = now;
        cardStartRef.current = now;
        recordedCardSecondsRef.current = 0;
        setSessionStartedAt(now);
        const masteredSlipId =
          currentCard.fromSlip && rating === 'clean' ? currentCard.fromSlip.id : undefined;
        handleNextRandomCard({ masteredSlipId });
        return;
      }

      if (queue && cardIndex + 1 < queue.length) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('card', String(cardIndex + 2));
        setSearchParams(nextParams, { replace: true });
      } else {
        await advanceStep();
      }
    } finally {
      ratingInFlightRef.current = false;
    }
  };

  const handleHideClip = async (clipId: string) => {
    if (!queue || ratingInFlightRef.current) return;
    ratingInFlightRef.current = true;
    try {
      await hideClip(clipId);
      if (isSingleCardSprint) {
        const loaded = handleNextRandomCard({
          excludeClipIds: [clipId],
          allowFallbackToCurrent: false,
        });
        if (!loaded) {
          setQueue([]);
        }
        return;
      }
      const nextQueue = queue.filter((item) => item.clip.id !== clipId);
      setQueue(nextQueue);
      if (nextQueue.length === 0 || cardIndex >= nextQueue.length) {
        await advanceStep();
      }
    } finally {
      ratingInFlightRef.current = false;
    }
  };

  const handleUpdateTranscript = async (clip: VideoClip, transcript: string) => {
    await saveClipTranscriptOverride(clip, transcript);
    setQueue((prev) =>
      prev
        ? prev.map((item) =>
            item.clip.id === clip.id
              ? { ...item, clip: { ...item.clip, transcript } }
              : item,
          )
        : prev,
    );
  };

  const modeTitle =
    mode === 'express'
      ? '5m Express Session'
      : mode === 'sprint'
        ? onlySlips
          ? 'Slip Buster Sprint'
          : singleCard
            ? 'Focused 1-Card Sprint'
            : 'Focused 5-Card Sprint'
        : '10m Standard Session';

  const promptText = LIVE_PROMPTS[progress.sessionCounter % LIVE_PROMPTS.length];

  const progressStages = useMemo(
    () => steps.filter((s) => s !== 'summary'),
    [steps],
  );

  const stageLabels: Record<string, string> = {
    cards: 'Drills',
    live: 'Live',
    audit: 'Audit',
  };

  const stepTitle =
    currentStep === 'cards'
      ? 'Practice'
      : currentStep === 'live'
        ? '60-Second Live Transfer'
        : currentStep === 'audit'
          ? 'Delayed Audit (Fresh Ears)'
          : 'Practice Complete';

  return (
    <div className="max-w-none mx-auto">
      {/* Meta row: eyebrow left (cards step folds actions into the title row) */}
      {currentStep !== 'cards' && (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
          <div className="min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
              {modeTitle}
            </span>
          </div>
        </div>
      )}

      {/* Title row: section title + counter + menu left, compact rating pills right */}
      <div className="sticky top-0 md:top-[58px] z-20 -mx-4 sm:-mx-6 mb-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 sm:px-6 py-2">
        <section className="flex flex-nowrap items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-lg sm:text-2xl font-bold tracking-[-0.025em] leading-tight text-[var(--ink-primary)] truncate">
            {stepTitle}
          </h1>

          {currentStep === 'cards' && currentCard && queue && (
            <span className="text-[12.5px] font-medium tabular-nums text-[var(--ink-muted)] shrink-0">
              {cardIndex + 1} / {queue.length}
            </span>
          )}

          {currentStep === 'cards' && currentCard && (
            <div ref={cardMenuRef} className="relative shrink-0">
              <button
                type="button"
                aria-label="Card actions"
                aria-haspopup="menu"
                aria-expanded={cardMenuOpen}
                title="Card actions"
                onClick={() => setCardMenuOpen((v) => !v)}
                className="w-7 h-7 inline-flex items-center justify-center rounded-[7px] text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                <EllipsisVertical className="w-4 h-4" aria-hidden="true" />
              </button>

              {cardMenuOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-full mt-1 z-30 min-w-[150px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 shadow-[var(--shadow-md)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    title="Permanently hide / discard this clip"
                    onClick={() => {
                      setCardMenuOpen(false);
                      void handleHideClip(currentCard.clip.id);
                    }}
                    className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                  >
                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                    Hide clip
                  </button>
                  {isSingleCardSprint ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setCardMenuOpen(false);
                        handleNextRandomCard();
                      }}
                      className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                    >
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      Next
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setCardMenuOpen(false);
                        navigate('/');
                      }}
                      className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                    >
                      Exit
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {currentStep === 'cards' && currentCard && (
          <div
            className="inline-flex shrink-0 items-stretch divide-x divide-[var(--border-subtle)] overflow-hidden rounded-full border border-[var(--border-subtle)]"
            role="group"
            aria-label="Grade this practice take"
          >
            {(['slipped', 'shaky', 'clean'] as const).map((rating) => (
              <button
                key={rating}
                type="button"
                onClick={() => void handleRateCard(rating)}
                className={`h-8 px-2.5 sm:px-[13px] text-[12px] sm:text-[12.5px] font-semibold inline-flex items-center justify-center leading-none whitespace-nowrap transition-colors hover:brightness-95 cursor-pointer ${GRADE_BUTTON_CLASSES[rating]}`}
              >
                {rating === 'clean' ? 'Clean' : rating === 'shaky' ? 'Shaky' : 'Slipped'}
              </button>
            ))}
          </div>
        )}
        </section>
      </div>

      {/* Slim proportional step progress track */}
      <div className="space-y-1 mb-5">
        {mode === 'standard' && (
          <div
            className="grid gap-1.5 text-[11px] font-medium"
            style={{ gridTemplateColumns: `repeat(${progressStages.length}, 1fr)` }}
          >
            {progressStages.map((s, idx) => (
              <span
                key={s}
                className={
                  idx === stepIdx && currentStep !== 'summary'
                    ? 'text-[var(--accent-primary)] font-semibold'
                    : idx < stepIdx || currentStep === 'summary'
                      ? 'text-[var(--ink-secondary)]'
                      : 'text-[var(--ink-muted)]'
                }
              >
                {stageLabels[s] ?? s}
              </span>
            ))}
          </div>
        )}
        <div
          className="grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${progressStages.length}, 1fr)` }}
        >
          {progressStages.map((s, idx) => {
            let pct = 0;
            if (currentStep === 'summary' || idx < stepIdx) {
              pct = 100;
            } else if (idx === stepIdx) {
              if (s === 'cards') {
                pct =
                  queue && queue.length > 0
                    ? Math.min(100, Math.max(0, Math.round(((cardIndex + 1) / queue.length) * 100)))
                    : 0;
              } else {
                pct = 50;
              }
            }
            return (
              <div
                key={s}
                className="h-[3px] rounded-full bg-[var(--border-subtle)] overflow-hidden"
              >
                <div
                  role="progressbar"
                  aria-label={`${stageLabels[s] ?? s} progress`}
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-full rounded-full bg-[var(--accent-primary)] transition-all duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* CARDS STEP */}
      {currentStep === 'cards' &&
        (queue === null ? (
          <Card elevated className="py-8 text-center">
            <p className="text-sm text-[var(--ink-muted)]">Loading clips...</p>
          </Card>
        ) : currentCard ? (
          <ClipPracticeCard
            key={`${currentCard.clip.id}-${cardTurn}`}
            clip={currentCard.clip}
            fromSlip={currentCard.fromSlip}
            onRate={handleRateCard}
            onUpdateTranscript={handleUpdateTranscript}
            showRatings={false}
          />
        ) : (
          <Card elevated className="space-y-3 text-center py-6">
            <p className="text-sm text-[var(--ink-secondary)]">
              No clips matched this filter. Add a clip in Quick Clipper or clear filters.
            </p>
            <div className="flex justify-center gap-2">
              <Button variant="secondary" onClick={() => navigate('/clipper')}>
                Open Quick Clipper
              </Button>
              <Button
                variant="primary"
                onClick={isSingleCardSprint ? () => navigate('/') : advanceStep}
              >
                {isSingleCardSprint ? 'Back to Home' : 'Continue'}
              </Button>
            </div>
          </Card>
        ))}

      {/* 60-SECOND LIVE TRANSFER */}
      {currentStep === 'live' && (
        <LiveTransferBlock
          promptText={promptText}
          triggers={liveTriggers}
          features={liveFeatures}
          sessionNumber={progress.sessionCounter + 1}
          todayRecording={todayRecording}
          onSaved={(recId) => {
            setJustRecordedId(recId);
            advanceStep();
          }}
          onSkip={advanceStep}
        />
      )}

      {/* DELAYED AUDIT */}
      {currentStep === 'audit' && (
        <DelayedAuditBlock
          recording={previousUnauditedRecording}
          onFlagSlip={onFlagSlipWithWord}
          onDone={advanceStep}
        />
      )}

      {/* SUMMARY */}
      {currentStep === 'summary' && (
        <Card elevated className="space-y-4 text-center py-6">
          <div className="mx-auto w-12 h-12 rounded-full bg-[var(--rate-clean-soft)] text-[var(--rate-clean)] flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-[var(--ink-primary)]">
              {mode === 'sprint'
                ? 'Focused Sprint Complete'
                : `Session #${completionInfo?.sessionCounter ?? Math.max(1, progress.sessionCounter)} Complete`}
            </h2>
            <p className="text-sm text-[var(--ink-secondary)] mt-1">
              Clean daily reps without friction build permanent motor habits.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-warm-soft)] px-4 py-1.5 text-sm font-bold text-[var(--accent-warm)]">
            <Flame className="w-4 h-4" />
            <span>{completionInfo?.streakCount ?? progress.streakCount}d streak</span>
          </div>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <Button variant="primary" size="lg" onClick={() => navigate('/')}>
              Back to Home
            </Button>
            <Button variant="secondary" size="lg" onClick={() => navigate('/library')}>
              Open Library
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function LiveTransferBlock({
  promptText,
  triggers,
  features,
  sessionNumber,
  todayRecording,
  onSaved,
  onSkip,
}: {
  promptText: string;
  triggers: string[];
  features: FeatureTag[];
  sessionNumber: number;
  todayRecording?: AudioRecording;
  onSaved: (recId: string) => void;
  onSkip: () => void;
}) {
  const recorder = useAudioRecorder();
  const [usedTriggers, setUsedTriggers] = useState<string[]>([]);
  const [todayAudioUrl, setTodayAudioUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!todayRecording || todayRecording.blob.size === 0) {
      setTodayAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(todayRecording.blob);
    setTodayAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [todayRecording?.id, todayRecording?.blob]);

  const toggleTrigger = (t: string) => {
    setUsedTriggers((prev) =>
      prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t],
    );
  };

  const saveTakeToDb = async (take: RecordedTake | null) => {
    const recId = `rec-live-${Date.now()}`;
    await saveLiveRecording({
      id: recId,
      promptText,
      sessionNumber,
      features,
      triggers,
      usedTriggers,
      durationSec: take?.durationSec ?? recorder.elapsedSec,
      mimeType: take?.mimeType ?? 'audio/webm',
      blob: take?.blob ?? new Blob([], { type: 'audio/webm' }),
      createdAt: Date.now(),
    });
    onSaved(recId);
  };

  const finishAndSave = async () => {
    const take = recorder.isRecording ? await recorder.stopRecording() : recorder.lastTake;
    await saveTakeToDb(take);
  };

  const stopAndListen = async () => {
    await recorder.stopRecording();
  };

  const playbackUrl = !recorder.isRecording ? (recorder.lastTake?.url ?? todayAudioUrl) : null;

  return (
    <Card elevated className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--accent-primary)]">
          Spontaneous Speaking · 60s Target
        </span>
        <span className="mono-phonetic text-sm font-bold text-[var(--ink-primary)]">
          {recorder.elapsedSec}s / 60s
        </span>
      </div>

      <p className="text-lg font-semibold text-[var(--ink-primary)] leading-snug">
        {promptText}
      </p>

      {triggers.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-[var(--ink-muted)] mb-1.5">
            Click off Trigger Pills as you say them naturally:
          </p>
          <div className="flex flex-wrap gap-2">
            {triggers.map((t) => (
              <TagChip
                key={t}
                label={t}
                active={usedTriggers.includes(t)}
                tone="warm"
                onClick={() => toggleTrigger(t)}
              />
            ))}
          </div>
        </div>
      )}

      {playbackUrl && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2">
          <p className="text-xs font-semibold text-[var(--ink-secondary)]">
            Today&apos;s Recording
          </p>
          <div className="flex items-center gap-2">
            <audio src={playbackUrl} controls className="flex-1 min-w-0 w-full h-10" />
            <RecordingDownloadButton
              url={playbackUrl}
              blob={recorder.lastTake?.blob ?? todayRecording?.blob}
              mimeType={recorder.lastTake?.mimeType ?? todayRecording?.mimeType}
            />
          </div>
        </div>
      )}

      {recorder.error && (
        <p className="text-xs text-[var(--rate-slipped)]">{recorder.error}</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div className="flex flex-wrap items-center gap-2">
          {recorder.isRecording ? (
            <>
              <Button variant="secondary" size="lg" onClick={stopAndListen}>
                <Square className="w-4 h-4" /> Stop &amp; Listen
              </Button>
              <Button variant="primary" size="lg" onClick={finishAndSave}>
                <Square className="w-4 h-4" /> Save Recording (Audit Tomorrow)
              </Button>
            </>
          ) : recorder.lastTake ? (
            <>
              <Button variant="primary" size="lg" onClick={finishAndSave}>
                <CheckCircle2 className="w-4 h-4" /> Save Recording (Audit Tomorrow)
              </Button>
              <Button variant="secondary" size="md" onClick={() => recorder.startRecording()}>
                <Mic className="w-4 h-4" /> Re-record
              </Button>
            </>
          ) : (
            <Button variant="warm" size="lg" onClick={() => recorder.startRecording()}>
              <Mic className="w-4 h-4" /> Start 60s Recording
            </Button>
          )}
        </div>

        {!recorder.isRecording && (
          <Button variant="ghost" size="sm" onClick={onSkip}>
            Skip Live Step
          </Button>
        )}
      </div>
    </Card>
  );
}

function DelayedAuditBlock({
  recording,
  onFlagSlip,
  onDone,
}: {
  recording?: AudioRecording;
  onFlagSlip?: (word: string, features?: FeatureTag[]) => void;
  onDone: () => void;
}) {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [ratings, setRatings] = useState<Partial<Record<FeatureTag, Rating>>>({});
  const [flagWord, setFlagWord] = useState('');

  useEffect(() => {
    if (!recording || recording.blob.size === 0) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(recording.blob);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [recording?.id]);

  if (!recording) {
    return (
      <Card elevated className="space-y-3 text-center py-5">
        <p className="text-sm font-medium text-[var(--ink-primary)]">
          Delayed Audit Ready Next Session
        </p>
        <p className="text-xs text-[var(--ink-muted)]">
          Your 60-second recording is saved and will queue here next session for fresh-ears review.
        </p>
        <Button variant="primary" onClick={onDone}>
          Finish Session
        </Button>
      </Card>
    );
  }

  const handleQuickFlag = async () => {
    const trimmed = flagWord.trim();
    if (!trimmed) {
      onFlagSlip?.('', recording.features.slice(0, 2));
      return;
    }
    if (onFlagSlip) {
      onFlagSlip(trimmed, recording.features.slice(0, 2));
    } else {
      await logSlipInDb({
        wordOrPhrase: trimmed,
        contextNote: 'Flagged during Delayed Audit',
        features: recording.features.slice(0, 2),
      });
    }
    setFlagWord('');
  };

  const handleSaveAudit = async () => {
    await db.recordings.update(recording.id, {
      auditedAt: Date.now(),
      auditRatings: ratings,
    });
    const list = Object.entries(ratings).map(([feature, rating]) => ({
      feature: feature as FeatureTag,
      rating: rating as Rating,
    }));
    await recordLiveAuditRatings(list);
    onDone();
  };

  return (
    <Card elevated className="space-y-4">
      <div>
        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--accent-primary)]">
          Previous 60s Recording
        </span>
        <p className="text-sm font-medium text-[var(--ink-primary)] mt-1">
          {recording.promptText || 'Spontaneous live transfer recording'}
        </p>
      </div>

      {audioUrl ? (
        <div className="flex items-center gap-2">
          <audio src={audioUrl} controls className="flex-1 min-w-0 w-full h-10" />
          <RecordingDownloadButton
            url={audioUrl}
            blob={recording.blob}
            mimeType={recording.mimeType}
          />
        </div>
      ) : (
        <p className="text-xs text-[var(--ink-muted)]">
          (Silent/placeholder recording from previous session)
        </p>
      )}

      {/* 1-Click + Log Slip during playback */}
      <div className="flex gap-2">
        <input
          type="text"
          value={flagWord}
          onChange={(e) => setFlagWord(e.target.value)}
          placeholder="Heard a slip? Optional word..."
          className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--ink-primary)]"
        />
        <Button variant="warm" size="md" onClick={handleQuickFlag}>
          <Flag className="w-4 h-4" /> + Log Slip
        </Button>
      </div>

      {/* Quick self-check tags */}
      <div className="space-y-2">
        <p className="text-xs font-semibold text-[var(--ink-secondary)]">
          Quick self-check tags:
        </p>
        {recording.features.map((f) => (
          <div key={f} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--ink-primary)]">
              {FEATURE_META[f]?.label ?? f}
            </span>
            <div className="flex gap-1.5">
              {(['clean', 'shaky', 'slipped'] as const).map((r) => (
                <Button
                  key={r}
                  size="sm"
                  variant={ratings[f] === r ? r : 'ghost'}
                  onClick={() => setRatings((p) => ({ ...p, [f]: r }))}
                >
                  {r}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <Button variant="primary" size="lg" onClick={handleSaveAudit} className="w-full">
        Save Audit & Finish Session
      </Button>
    </Card>
  );
}
