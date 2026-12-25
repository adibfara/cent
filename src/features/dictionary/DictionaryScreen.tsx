import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  Repeat,
  Scissors,
  Search,
} from 'lucide-react';
import { logSlipInDb } from '../../core/db/actions';
import { db } from '../../core/db/database';
import {
  findSpokenExamples,
  getCorpusIndex,
} from '../../core/dictionary/corpusIndex';
import {
  loadDictionary,
  lookupWord,
  normalizeWordKey,
  searchSuggestions,
  type DictionaryEntry,
  type DictionaryIndex,
} from '../../core/dictionary/dictionaryService';
import { analyzeWordForModernSsb } from '../../core/dictionary/ssbAnalyzer';
import type { ResolvedSegment } from '../../core/transcripts/types';
import { CopyClipButton } from '../../shared/media/CopyClipButton';
import {
  UnifiedClipPlayer,
  type UnifiedClipPlayerHandle,
} from '../../shared/media/UnifiedClipPlayer';
import { useLoopPreference } from '../../shared/media/useLoopPreference';
import { FeatureLensText } from '../../shared/notation/FeatureLensText';
import { Button } from '../../shared/ui/Button';
import { Card } from '../../shared/ui/Card';
import { EmptyState, TagChip } from '../../shared/ui/Primitives';
import { YouGlishUkPlayer } from './YouGlishUkPlayer';

const SPEED_OPTIONS = [0.75, 0.85, 1.0] as const;
const INITIAL_EXAMPLES_LIMIT = 5;
const SEARCH_DEBOUNCE_MS = 300;

function formatTimestamp(sec: number): string {
  const whole = Math.max(0, Math.floor(sec));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface DictionaryViewProps {
  initialWord?: string;
  inDialog?: boolean;
  onWordChange?: (word: string) => void;
  onAfterNavigate?: () => void;
}

export function DictionaryView({
  initialWord = '',
  inDialog = false,
  onWordChange,
  onAfterNavigate,
}: DictionaryViewProps) {
  const navigate = useNavigate();

  const [index, setIndex] = useState<DictionaryIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [query, setQuery] = useState(initialWord);
  const [selectedWord, setSelectedWord] = useState(normalizeWordKey(initialWord));
  const [showSuggestions, setShowSuggestions] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  const [speakerFilter, setSpeakerFilter] = useState('');
  const [showInflections, setShowInflections] = useState(false);
  const [showAllExamples, setShowAllExamples] = useState(false);
  const [activeExampleId, setActiveExampleId] = useState<string | null>(null);

  const queuedSlips =
    useLiveQuery(() => db.loggedSlips.where('status').equals('queued').toArray(), []) ?? [];

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadDictionary()
      .then((dict) => {
        if (!cancelled) setIndex(dict);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load dictionary.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const normalized = normalizeWordKey(initialWord);
    if (normalized) {
      setQuery(initialWord);
      setSelectedWord(normalized);
      setShowSuggestions(false);
      setSpeakerFilter('');
      setShowAllExamples(false);
      setActiveExampleId(null);
    }
  }, [initialWord]);

  const corpus = useMemo(() => getCorpusIndex(), []);

  const suggestions = useMemo(() => {
    if (!index || !query.trim()) return [];
    return searchSuggestions(index, query, corpus.counts, 15);
  }, [index, query, corpus.counts]);

  const topCorpusWords = useMemo(() => {
    return Array.from(corpus.counts.entries())
      .filter(([w]) => w.length >= 3)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 12);
  }, [corpus.counts]);

  // After the user pauses typing, show the matching word's result immediately
  // while keeping the suggestion list open until they pick one or click away.
  useEffect(() => {
    if (!index || loading || !showSuggestions) return;
    const normalized = normalizeWordKey(query);
    if (!normalized) return;

    const timer = window.setTimeout(() => {
      const resolved = lookupWord(index, normalized)
        ? normalized
        : suggestions[0]?.word ?? normalized;
      if (resolved === selectedWord) return;
      setSelectedWord(resolved);
      setSpeakerFilter('');
      setShowAllExamples(false);
      setActiveExampleId(null);
    }, SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [index, loading, query, showSuggestions, suggestions, selectedWord]);

  // Clicking anywhere outside the search box dismisses the suggestion list.
  useEffect(() => {
    if (!showSuggestions) return;
    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && searchBoxRef.current?.contains(target)) return;
      setShowSuggestions(false);
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, [showSuggestions]);

  const selectedEntry: DictionaryEntry | null = useMemo(() => {
    if (!index || !selectedWord) return null;
    return lookupWord(index, selectedWord);
  }, [index, selectedWord]);

  const breakdown = useMemo(() => {
    if (!selectedWord) return null;
    return analyzeWordForModernSsb(selectedWord, selectedEntry?.variants ?? []);
  }, [selectedWord, selectedEntry]);

  const examples = useMemo(() => {
    if (!selectedWord) return { exact: [], inflections: [] };
    return findSpokenExamples(selectedWord);
  }, [selectedWord]);

  const availableSpeakers = useMemo(() => {
    const set = new Set<string>();
    for (const seg of examples.exact) {
      if (seg.speaker) set.add(seg.speaker);
    }
    for (const item of examples.inflections) {
      if (item.segment.speaker) set.add(item.segment.speaker);
    }
    return Array.from(set).sort();
  }, [examples]);

  const filteredExact = useMemo(
    () =>
      speakerFilter
        ? examples.exact.filter((s) => s.speaker === speakerFilter)
        : examples.exact,
    [examples.exact, speakerFilter],
  );

  const filteredInflections = useMemo(
    () =>
      speakerFilter
        ? examples.inflections.filter((item) => item.segment.speaker === speakerFilter)
        : examples.inflections,
    [examples.inflections, speakerFilter],
  );

  const displayedExamples = useMemo(() => {
    const items: Array<{
      key: string;
      segment: ResolvedSegment;
      inflectionLabel?: string;
      highlightTargets: string[];
    }> = filteredExact.map((seg) => ({
      key: `exact-${seg.id}`,
      segment: seg,
      highlightTargets: [selectedWord],
    }));
    if (showInflections) {
      for (const { form, segment } of filteredInflections) {
        items.push({
          key: `inf-${segment.id}`,
          segment,
          inflectionLabel: form,
          highlightTargets: [form, selectedWord],
        });
      }
    }
    return items;
  }, [filteredExact, filteredInflections, selectedWord, showInflections]);

  const visibleExamples = useMemo(
    () =>
      showAllExamples
        ? displayedExamples
        : displayedExamples.slice(0, INITIAL_EXAMPLES_LIMIT),
    [displayedExamples, showAllExamples],
  );
  const hiddenExamplesCount = displayedExamples.length - visibleExamples.length;

  const slipCount = useMemo(
    () =>
      selectedWord
        ? queuedSlips
            .filter((s) => normalizeWordKey(s.wordOrPhrase) === selectedWord)
            .reduce((sum, s) => sum + (s.count ?? 1), 0)
        : 0,
    [queuedSlips, selectedWord],
  );

  const selectWord = (word: string) => {
    const key = normalizeWordKey(word);
    if (!key) return;
    setQuery(key);
    setSelectedWord(key);
    setShowSuggestions(false);
    setSpeakerFilter('');
    setShowAllExamples(false);
    setActiveExampleId(null);
    onWordChange?.(key);
  };

  const openSegmentInClipper = (seg: ResolvedSegment) => {
    const params = new URLSearchParams({
      videoUrl: seg.youtubeUrl,
      startSec: String(seg.startSec),
      endSec: String(seg.endSec),
      speaker: seg.speaker,
      transcript: seg.text,
    });
    onAfterNavigate?.();
    navigate(`/clipper?${params.toString()}`);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (suggestions.length > 0 && !lookupWord(index!, query)) {
      selectWord(suggestions[0].word);
    } else {
      selectWord(query);
    }
  };

  const handleLogSlip = async () => {
    if (!selectedWord) return;
    await logSlipInDb({
      wordOrPhrase: selectedWord,
      features: (breakdown?.features.map((f) => f.feature) ?? []).slice(0, 2),
    });
  };

  const hasDetail = Boolean(selectedWord);
  const totalMatches = examples.exact.length + examples.inflections.length;

  return (
    <div className={inDialog ? 'space-y-4' : 'space-y-4 max-w-3xl mx-auto'}>
      {!inDialog && (
        <div>
          <h1 className="text-xl font-bold text-[var(--ink-primary)]">
            Word Dictionary
          </h1>
          <p className="text-xs text-[var(--ink-muted)]">
            UK IPA, pronunciation cues, and spoken examples from your video transcripts.
          </p>
        </div>
      )}

      {/* Search & Autocomplete */}
      <div ref={searchBoxRef} className="relative">
        <form onSubmit={handleSearchSubmit} className="relative">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]" />
          <input
            type="search"
            aria-label="Search dictionary"
            value={query}
            onFocus={() => setShowSuggestions(true)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setShowSuggestions(false);
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowSuggestions(true);
            }}
            placeholder="Look up any word (e.g. world, actually, fast, the, sure)..."
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] pl-10 pr-24 py-3 text-sm text-[var(--ink-primary)] shadow-[var(--shadow-sm)]"
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            className="absolute right-2 top-1/2 -translate-y-1/2"
            disabled={loading || !query.trim()}
          >
            Look up
          </Button>
        </form>

        {showSuggestions && suggestions.length > 0 && (
          <div
            role="listbox"
            aria-label="Dictionary suggestions"
            className="absolute z-20 mt-1.5 w-full max-h-[202px] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-md)] divide-y divide-[var(--border-subtle)]"
          >
            {suggestions.map((s) => (
              <button
                key={s.word}
                type="button"
                role="option"
                aria-selected={s.word === selectedWord}
                onClick={() => selectWord(s.word)}
                className="w-full h-10 flex items-center justify-between gap-3 px-4 text-left hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
              >
                <div className="flex items-baseline gap-2.5 min-w-0">
                  <span className="text-sm font-semibold text-[var(--ink-primary)] truncate">
                    {s.word}
                  </span>
                  <span className="mono-phonetic text-xs text-[var(--ink-muted)] truncate">
                    {s.variants[0]}
                  </span>
                </div>
                {s.clipCount > 0 && (
                  <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-primary)]">
                    {s.clipCount} {s.clipCount === 1 ? 'clip' : 'clips'}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading && (
        <Card className="py-8 text-center">
          <p className="text-sm text-[var(--ink-muted)]">
            Loading British English dictionary...
          </p>
        </Card>
      )}

      {loadError && (
        <Card className="py-5 text-center">
          <p className="text-sm text-[var(--rate-slipped)]">{loadError}</p>
        </Card>
      )}

      {!loading && !loadError && !hasDetail && (
        <Card className="space-y-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[var(--accent-primary)]" />
            <h2 className="text-sm font-bold text-[var(--ink-primary)]">
              Frequent Words in Your Videos
            </h2>
          </div>
          <p className="text-xs text-[var(--ink-muted)]">
            Type above to search {index?.words.length.toLocaleString() ?? 0} British English entries, or click a word from your transcripts:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {topCorpusWords.map(([word, count]) => (
              <TagChip
                key={word}
                label={`${word} (${count})`}
                tone="accent"
                onClick={() => selectWord(word)}
              />
            ))}
          </div>
        </Card>
      )}

      {!loading && !loadError && hasDetail && (
        <div className="space-y-4">
          {/* 1. HEADER & ACTIONS */}
          <Card elevated className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-2xl font-bold tracking-tight text-[var(--ink-primary)]">
                    {selectedWord}
                  </h2>
                  {slipCount > 0 && (
                    <span className="inline-flex items-center rounded-full bg-[var(--accent-warm-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-warm)]">
                      {slipCount} {slipCount === 1 ? 'slip' : 'slips'}
                    </span>
                  )}
                </div>
                {selectedEntry ? (
                  <p className="mono-phonetic text-base font-medium text-[var(--accent-primary)] mt-0.5">
                    {selectedEntry.variants.join('  ·  ')}
                  </p>
                ) : (
                  <p className="text-xs text-[var(--ink-muted)] mt-1">
                    Not found in UK dictionary — showing corpus matches if available.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="warm" size="sm" onClick={handleLogSlip}>
                  <AlertCircle className="w-4 h-4" /> + Log Slip
                </Button>
              </div>
            </div>
          </Card>

          {/* 2. PRONUNCIATION BREAKDOWN */}
          {breakdown && (
            <Card className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                Pronunciation Breakdown
              </h3>

              {breakdown.weakFormNote && (
                <div className="rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs text-[var(--accent-primary)] leading-relaxed">
                  <strong>Weak vs. Strong Usage:</strong> {breakdown.weakFormNote}
                </div>
              )}

              {breakdown.symbolNotes.length > 0 && (
                <div className="space-y-1.5">
                  {breakdown.symbolNotes.map((item) => (
                    <div
                      key={item.symbol}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-secondary)]"
                    >
                      <span className="mono-phonetic font-bold text-[var(--ink-primary)] mr-2">
                        {item.symbol}
                      </span>
                      <span>{item.note}</span>
                    </div>
                  ))}
                </div>
              )}

              {breakdown.features.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {breakdown.features.map((f) => (
                      <TagChip key={f.feature} label={f.label} tone="accent" />
                    ))}
                  </div>
                  <ul className="space-y-1 text-xs text-[var(--ink-secondary)]">
                    {breakdown.features.map((f) => (
                      <li key={f.feature}>
                        <strong className="text-[var(--ink-primary)]">{f.label}:</strong> {f.cue}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                breakdown.symbolNotes.length === 0 &&
                !breakdown.weakFormNote && (
                  <p className="text-xs text-[var(--ink-muted)]">
                    {selectedEntry
                      ? 'Standard articulation — no special trap flags triggered in isolation.'
                      : 'Add an override in custom-ipa.json if you want phonetic cues for this word.'}
                  </p>
                )
              )}
            </Card>
          )}

          {/* 3. YOUGLISH UK ACCENT */}
          <YouGlishUkPlayer word={selectedWord} />

          {/* 4. SPOKEN EXAMPLES FROM YOUR VIDEOS */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                Spoken Examples from Your Videos ({totalMatches})
              </h3>

              <div className="flex flex-wrap items-center gap-2">
                {availableSpeakers.length > 1 && (
                  <select
                    aria-label="Filter examples by speaker"
                    value={speakerFilter}
                    onChange={(e) => {
                      setSpeakerFilter(e.target.value);
                      setShowAllExamples(false);
                    }}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--ink-primary)]"
                  >
                    <option value="">All speakers</option>
                    {availableSpeakers.map((sp) => (
                      <option key={sp} value={sp}>
                        {sp}
                      </option>
                    ))}
                  </select>
                )}

                {examples.inflections.length > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showInflections}
                      onChange={(e) => setShowInflections(e.target.checked)}
                    />
                    Include inflections ({examples.inflections.length})
                  </label>
                )}
              </div>
            </div>

            {displayedExamples.length === 0 ? (
              <EmptyState
                title="No spoken clips in your videos yet"
                description={
                  examples.inflections.length > 0 && !showInflections
                    ? `No exact matches for "${selectedWord}", though ${examples.inflections.length} inflected form(s) exist above.`
                    : `None of the loaded transcripts contain "${selectedWord}".`
                }
              />
            ) : (
              <div className="space-y-2.5">
                {visibleExamples.map((item) => (
                  <ExampleCard
                    key={item.key}
                    segment={item.segment}
                    inflectionLabel={item.inflectionLabel}
                    highlightTargets={item.highlightTargets}
                    active={activeExampleId === item.segment.id}
                    onToggleActive={() =>
                      setActiveExampleId((cur) =>
                        cur === item.segment.id ? null : item.segment.id,
                      )
                    }
                    onWordClick={selectWord}
                    onOpenClipper={() => openSegmentInClipper(item.segment)}
                  />
                ))}

                {displayedExamples.length > INITIAL_EXAMPLES_LIMIT && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() => {
                      if (showAllExamples) {
                        const topIds = new Set(
                          displayedExamples
                            .slice(0, INITIAL_EXAMPLES_LIMIT)
                            .map((item) => item.segment.id),
                        );
                        if (activeExampleId && !topIds.has(activeExampleId)) {
                          setActiveExampleId(null);
                        }
                        setShowAllExamples(false);
                      } else {
                        setShowAllExamples(true);
                      }
                    }}
                  >
                    {showAllExamples ? (
                      <>
                        <ChevronUp className="w-4 h-4" />
                        Show fewer (top 5)
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-4 h-4" />
                        Show all {displayedExamples.length} examples ({hiddenExamplesCount} more)
                      </>
                    )}
                  </Button>
                )}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

export function DictionaryScreen() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlWord = searchParams.get('word') ?? '';

  return (
    <DictionaryView
      initialWord={urlWord}
      onWordChange={(word) => setSearchParams({ word })}
    />
  );
}

function ExampleCard({
  segment,
  inflectionLabel,
  highlightTargets,
  active,
  onToggleActive,
  onWordClick,
  onOpenClipper,
}: {
  segment: ResolvedSegment;
  inflectionLabel?: string;
  highlightTargets: string[];
  active: boolean;
  onToggleActive: () => void;
  onWordClick: (word: string) => void;
  onOpenClipper: () => void;
}) {
  const playerRef = useRef<UnifiedClipPlayerHandle | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useLoopPreference();
  const [speed, setSpeed] = useState<number>(1.0);

  useEffect(() => {
    if (!active) {
      setPlaying(false);
      setSpeed(1.0);
    }
  }, [active]);

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-[var(--ink-primary)]">{segment.speaker}</span>
          {segment.chapter && (
            <span className="text-[var(--ink-muted)]">· {segment.chapter}</span>
          )}
          <span className="mono-phonetic text-[11px] text-[var(--ink-muted)]">
            {formatTimestamp(segment.startSec)}–{formatTimestamp(segment.endSec)}
          </span>
          {inflectionLabel && (
            <TagChip label={`form: ${inflectionLabel}`} tone="default" />
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant={active ? 'primary' : 'secondary'}
            onClick={onToggleActive}
          >
            <Play className="w-3.5 h-3.5" />
            {active ? 'Close Player' : 'Play'}
          </Button>
          <Button size="sm" variant="ghost" onClick={onOpenClipper}>
            <Scissors className="w-3.5 h-3.5" /> Open in Quick Clipper
          </Button>
        </div>
      </div>

      <FeatureLensText
        text={segment.text}
        matches={highlightTargets}
        onWordClick={onWordClick}
        className="text-sm sm:text-base"
      />

      {active && (
        <div className="space-y-2 pt-1">
          <UnifiedClipPlayer
            ref={playerRef}
            videoUrl={segment.youtubeUrl}
            startSec={segment.startSec}
            endSec={segment.endSec}
            paddingSec={0.2}
            loop={loop}
            playbackRate={speed}
            compact
            onPlayingChange={setPlaying}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="primary"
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
                size="sm"
                variant={loop ? 'warm' : 'secondary'}
                aria-label={`Loop: ${loop ? 'On' : 'Off'}`}
                title={`Loop: ${loop ? 'On' : 'Off'}`}
                aria-pressed={loop}
                className="px-2"
                onClick={() => setLoop((v) => !v)}
              >
                <Repeat className="w-3.5 h-3.5" />
              </Button>
              <CopyClipButton
                videoUrl={segment.youtubeUrl}
                startSec={segment.startSec}
                endSec={segment.endSec}
              />
            </div>
            <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
              {SPEED_OPTIONS.map((rate) => (
                <Button
                  key={rate}
                  size="sm"
                  variant={speed === rate ? 'primary' : 'ghost'}
                  onClick={() => setSpeed(rate)}
                >
                  {rate.toFixed(2).replace(/\.00$/, '.0')}x
                </Button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
