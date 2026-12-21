import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { Flame, Play, Crosshair, Zap, Sparkles, Mic } from 'lucide-react';
import { useAllClips } from '../../core/clips/useClips';
import { computeAverageBestScore, countQueuedSlips } from '../../core/db/actions';
import { db, DEFAULT_USER_PROGRESS } from '../../core/db/database';
import {
  getSessionModePreference,
  SESSION_MODE_STORAGE_KEY,
  setSessionModePreference,
  subscribePreferences,
} from '../../core/storage/preferencesStore';
import {
  addDaysToKey,
  computeStreakFromActivities,
  toLocalDateKey,
} from '../../core/streak/streakEngine';
import type { SessionMode } from '../../core/types/progress';
import { CORE_FEATURES, FEATURE_META, type FeatureTag } from '../../core/types/taxonomy';
import { Button } from '../../shared/ui/Button';
import { Card } from '../../shared/ui/Card';
import { BritishProficiencyPanel } from './BritishProficiencyPanel';
import { PracticeDurationPanel } from './PracticeDurationPanel';

export { SESSION_MODE_STORAGE_KEY };

export function HomeScreen() {
  const navigate = useNavigate();
  const [sessionMode, setSessionModeState] = useState<SessionMode>(getSessionModePreference);
  const [sprintFeat, setSprintFeat] = useState<FeatureTag | ''>('');
  const [sprintSpeaker, setSprintSpeaker] = useState('');

  useEffect(() => {
    return subscribePreferences(({ preferences }) => {
      setSessionModeState(preferences.sessionMode);
    });
  }, []);

  const setSessionMode = (next: SessionMode) => {
    setSessionModeState(next);
    setSessionModePreference(next, 'local');
  };

  const progress =
    useLiveQuery(() => db.userProgress.get('singleton'), []) ?? DEFAULT_USER_PROGRESS;
  const activities = useLiveQuery(() => db.dailyActivity.toArray(), []) ?? [];
  const ratingEvents = useLiveQuery(() => db.ratingEvents.toArray(), []) ?? [];
  const clipBestScores = useLiveQuery(() => db.clipBestScores.toArray(), []) ?? [];
  const clipAnalyses = useLiveQuery(() => db.clipAnalyses.toArray(), []) ?? [];
  const { visibleClips } = useAllClips();
  const visibleClipIds = useMemo(
    () => new Set(visibleClips.map((c) => c.id)),
    [visibleClips],
  );
  const avgBest = useMemo(
    () => computeAverageBestScore(clipBestScores, visibleClipIds),
    [clipBestScores, visibleClipIds],
  );
  const queuedSlipsCount =
    useLiveQuery(
      async () => countQueuedSlips(await db.loggedSlips.where('status').equals('queued').toArray()),
      [],
      0,
    ) ?? 0;

  const todayKey = toLocalDateKey();
  const streak = useMemo(
    () => computeStreakFromActivities(activities, todayKey),
    [activities, todayKey],
  );
  const activityMap = useMemo(
    () => new Map(activities.map((a) => [a.date, a])),
    [activities],
  );

  const speakers = useMemo(() => {
    const set = new Set<string>();
    for (const c of visibleClips) {
      if (c.speaker?.trim()) set.add(c.speaker.trim());
    }
    return Array.from(set).sort();
  }, [visibleClips]);

  // Compact 28-day Consistency Heatmap (synced directly with dailyActivity & streak)
  const recentDays = useMemo(() => {
    return Array.from({ length: 28 }, (_, idx) => {
      const key = addDaysToKey(todayKey, idx - 27);
      const act = activityMap.get(key);
      const sessions = (act?.sessionsCompleted ?? 0) + (act?.sprintsCompleted ?? 0);
      const count = sessions > 0 ? sessions : (act?.activeSeconds ?? 0) > 0 ? 1 : 0;
      return { key, count };
    });
  }, [todayKey, activityMap]);

  const startDailySession = () => {
    navigate(`/session?mode=${sessionMode}`);
  };

  const startSprint = (cardCount: 5 | 1 = 5) => {
    const params = new URLSearchParams({ mode: 'sprint' });
    if (cardCount === 1) params.set('count', '1');
    if (sprintFeat) params.set('feat', sprintFeat);
    if (sprintSpeaker) params.set('speaker', sprintSpeaker);
    navigate(`/session?${params.toString()}`);
  };

  const startSlipBuster = () => {
    navigate('/session?mode=sprint&slipBuster=1');
  };

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* Compact Header: Streak + 28-day Consistency Heatmap */}
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-warm-soft)] px-3.5 py-1.5 text-sm font-bold text-[var(--accent-warm)]">
            <Flame className="w-4 h-4" />
            <span>{streak}d streak</span>
          </div>
          <div
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-bold text-[var(--accent-primary)] tabular-nums"
            title={
              avgBest.average !== null
                ? `Average of your best AI speech scores across ${avgBest.attemptedCount} analyzed clip${avgBest.attemptedCount === 1 ? '' : 's'}`
                : 'Analyze a recording during practice to track your average best score'
            }
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>
              {avgBest.average !== null
                ? `Avg ${avgBest.average}/100 · ${avgBest.attemptedCount} analyzed`
                : 'AI Avg —'}
            </span>
          </div>
          <div className="text-xs text-[var(--ink-muted)]">
            {visibleClips.length} clips · {queuedSlipsCount} queued slip{queuedSlipsCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">28d</span>
          <div
            className="grid grid-cols-14 gap-1"
            role="grid"
            aria-label="Recent 28-day consistency heatmap"
          >
            {recentDays.map((d) => {
              const bg =
                d.count >= 2
                  ? 'var(--heat-target)'
                  : d.count >= 1
                    ? 'var(--heat-floor)'
                    : 'var(--heat-empty)';
              return (
                <span
                  key={d.key}
                  title={`${d.key}: ${d.count} session${d.count === 1 ? '' : 's'}`}
                  className="w-3 h-3 rounded-[3px]"
                  style={{ backgroundColor: bg }}
                />
              );
            })}
          </div>
        </div>
      </Card>

      {/* Primary Zero-Decision Launcher */}
      <Card elevated className="space-y-4">
        <div>
          <h2 className="text-lg font-bold text-[var(--ink-primary)]">
            Daily Practice · Session #{progress.sessionCounter + 1}
          </h2>
          <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
            {sessionMode === 'express'
              ? '5 clip cards: up to 2 randomized queued-slip cards + 3 from your least-practiced areas.'
              : '5 clip cards (2 slip + 3 least-practiced areas) + 60s Live Transfer + Delayed Audit on yesterday’s recording.'}
          </p>
        </div>

        <div
          className="grid grid-cols-2 gap-2 rounded-xl bg-[var(--bg-subtle)] p-1"
          role="radiogroup"
          aria-label="Session length"
        >
          {([
            { id: 'express', label: '5m Express' },
            { id: 'standard', label: '10m Standard' },
          ] as const).map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={sessionMode === opt.id}
              onClick={() => setSessionMode(opt.id)}
              className={`py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                sessionMode === opt.id
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-sm)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <Button
          variant="primary"
          size="lg"
          onClick={startDailySession}
          className="w-full py-4 text-base"
        >
          <Play className="w-5 h-5" />
          Start Practice
        </Button>
      </Card>

      {/* Quick Focused Practice Strip */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Crosshair className="w-4 h-4 text-[var(--accent-primary)]" />
            <h3 className="text-sm font-bold text-[var(--ink-primary)]">
              Quick Focused Practice
            </h3>
          </div>
          <span className="text-[11px] text-[var(--ink-muted)]">1 or 5 random targeted cards</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <select
            aria-label="Filter sprint by feature"
            value={sprintFeat}
            onChange={(e) => setSprintFeat(e.target.value as FeatureTag | '')}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-primary)]"
          >
            <option value="">Any feature</option>
            {CORE_FEATURES.map((f) => (
              <option key={f} value={f}>
                {FEATURE_META[f].label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter sprint by speaker"
            value={sprintSpeaker}
            onChange={(e) => setSprintSpeaker(e.target.value)}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-primary)]"
          >
            <option value="">Any speaker</option>
            {speakers.map((sp) => (
              <option key={sp} value={sp}>
                {sp}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <Button variant="secondary" size="md" onClick={() => startSprint(5)} className="w-full">
            Start 5-Card Sprint
          </Button>
          <Button variant="secondary" size="md" onClick={() => startSprint(1)} className="w-full">
            Start 1-Card Sprint
          </Button>
        </div>

        <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-[var(--ink-secondary)]">
            Drill your logged weak words directly
          </div>
          <Button
            variant="warm"
            size="sm"
            onClick={startSlipBuster}
          >
            <Zap className="w-3.5 h-3.5" />
            Slip Buster ({queuedSlipsCount})
          </Button>
        </div>

        <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-[var(--ink-secondary)]">
            Speak freely and get AI feedback on your Modern RP
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/free-speech')}
          >
            <Mic className="w-3.5 h-3.5" />
            Free Speech
          </Button>
        </div>
      </Card>

      <BritishProficiencyPanel analyses={clipAnalyses} todayKey={todayKey} />

      <PracticeDurationPanel
        activities={activities}
        ratingEvents={ratingEvents}
        todayKey={todayKey}
      />
    </div>
  );
}
