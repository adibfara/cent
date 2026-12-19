import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useNavigate } from 'react-router-dom';
import {
  BookA,
  Scissors,
  Play,
  Trash2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useAllClips } from '../../core/clips/useClips';
import { countQueuedSlips, hideClip, logSlipInDb, unhideClip } from '../../core/db/actions';
import { db } from '../../core/db/database';
import { computeFeatureProgress, type MasteryStatus } from '../../core/curriculum/analytics';
import { getCorpusWordCount } from '../../core/dictionary/corpusIndex';
import type { LoggedSlip, VideoClip } from '../../core/types/entities';
import { CORE_FEATURES, FEATURE_META, type FeatureTag } from '../../core/types/taxonomy';
import { UnifiedClipPlayer } from '../../shared/media/UnifiedClipPlayer';
import { Button } from '../../shared/ui/Button';
import { Card } from '../../shared/ui/Card';
import { EmptyState, FeatureChip, TagChip } from '../../shared/ui/Primitives';

type LibraryTab = 'clips' | 'slips' | 'progress';
type ClipScope = 'visible' | 'custom' | 'hidden';

const MINIMAL_PAIRS: Array<{ pair: string; focus: string }> = [
  { pair: 'feel / fill', focus: 'Tense /iː/ vs lax /ɪ/ before dark /ɫ/' },
  { pair: 'man / men', focus: 'Open front /a/ (TRAP) vs mid /ɛ/ (DRESS)' },
  { pair: 'sure / shore', focus: 'Merged modern /oː/ (THOUGHT-CURE)' },
  { pair: 'pull / pool', focus: 'Lax /ʊ/ vs fronted /ʉw/ (GOOSE)' },
  { pair: 'better / bedder', focus: 'Glottal/unvoiced /t/ vs voiced /d/' },
  { pair: 'last week / last eek', focus: 'Natural alveolar /t/ elision in clusters' },
];

const STATUS_BADGE: Record<MasteryStatus, { bg: string; text: string }> = {
  untested: { bg: 'var(--bg-subtle)', text: 'var(--ink-muted)' },
  red: { bg: 'var(--rate-slipped-soft)', text: 'var(--rate-slipped)' },
  amber: { bg: 'var(--rate-shaky-soft)', text: 'var(--rate-shaky)' },
  green: { bg: 'var(--rate-clean-soft)', text: 'var(--rate-clean)' },
};

const PAGE_SIZE = 30;

export function LibraryScreen() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<LibraryTab>('clips');

  const { allClips, visibleClips, hiddenClips, customClips } = useAllClips();
  const slips =
    useLiveQuery(() => db.loggedSlips.orderBy('createdAt').reverse().toArray(), []) ?? [];
  const ratingEvents = useLiveQuery(() => db.ratingEvents.toArray(), []) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-[var(--ink-primary)]">Library & Progress</h1>
          <p className="text-xs text-[var(--ink-muted)]">
            Browse clips, manage hidden or custom clips, review slips, and jump into weak features.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => navigate('/dictionary')}>
            <BookA className="w-4 h-4" /> Word Dictionary
          </Button>
          <Button variant="primary" size="sm" onClick={() => navigate('/clipper')}>
            <Scissors className="w-4 h-4" /> + Clip Video
          </Button>
        </div>
      </div>

      {/* 3-Tab Switcher */}
      <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1">
        {([
          { id: 'clips', label: `Clips (${visibleClips.length})` },
          { id: 'slips', label: `Slip Log (${countQueuedSlips(slips)})` },
          { id: 'progress', label: 'Feature Progress' },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              tab === t.id
                ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-sm)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'clips' && (
        <ClipVaultTab
          allClips={allClips}
          visibleCount={visibleClips.length}
          customCount={customClips.length}
          hiddenCount={hiddenClips.length}
        />
      )}
      {tab === 'slips' && <SlipLogTab slips={slips} clips={visibleClips} />}
      {tab === 'progress' && (
        <FeatureProgressTab
          rows={computeFeatureProgress(ratingEvents)}
          onStartSprint={(feat) => navigate(`/session?mode=sprint&feat=${encodeURIComponent(feat)}`)}
        />
      )}
    </div>
  );
}

/* ==================== 1. CLIP VAULT ==================== */
function ClipVaultTab({
  allClips,
  visibleCount,
  customCount,
  hiddenCount,
}: {
  allClips: VideoClip[];
  visibleCount: number;
  customCount: number;
  hiddenCount: number;
}) {
  const navigate = useNavigate();
  const [scope, setScope] = useState<ClipScope>('visible');
  const [speakerFilter, setSpeakerFilter] = useState('');
  const [featFilter, setFeatFilter] = useState<FeatureTag | ''>('');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);

  const speakers = useMemo(() => {
    const s = new Set<string>();
    allClips.forEach((c) => c.speaker && s.add(c.speaker));
    return Array.from(s).sort();
  }, [allClips]);

  const filtered = useMemo(() => {
    return allClips.filter((c) => {
      if (scope === 'visible' && c.hidden) return false;
      if (scope === 'custom' && (c.source !== 'custom' || c.hidden)) return false;
      if (scope === 'hidden' && !c.hidden) return false;
      if (speakerFilter && c.speaker !== speakerFilter) return false;
      if (featFilter && c.primaryFeat !== featFilter) return false;
      return true;
    });
  }, [allClips, scope, speakerFilter, featFilter]);

  const visibleSlice = filtered.slice(0, limit);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {([
            { id: 'visible', label: `All Clips (${visibleCount})` },
            { id: 'custom', label: `Custom Clips (${customCount})` },
            { id: 'hidden', label: `Hidden Clips (${hiddenCount})` },
          ] as const).map((s) => (
            <TagChip
              key={s.id}
              label={s.label}
              active={scope === s.id}
              tone={s.id === 'hidden' ? 'warm' : 'accent'}
              onClick={() => {
                setScope(s.id);
                setLimit(PAGE_SIZE);
              }}
            />
          ))}
        </div>

        <Link
          to="/dictionary"
          className="text-xs font-semibold text-[var(--accent-primary)] hover:underline"
        >
          Search words in Dictionary →
        </Link>
      </div>

      <Card className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <select
          value={speakerFilter}
          onChange={(e) => setSpeakerFilter(e.target.value)}
          aria-label="Filter clips by speaker"
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-primary)]"
        >
          <option value="">All speakers</option>
          {speakers.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          value={featFilter}
          onChange={(e) => setFeatFilter(e.target.value as FeatureTag | '')}
          aria-label="Filter clips by primary feature"
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-primary)]"
        >
          <option value="">All primary features</option>
          {CORE_FEATURES.map((f) => (
            <option key={f} value={f}>
              {FEATURE_META[f].label}
            </option>
          ))}
        </select>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          title={scope === 'hidden' ? 'No hidden clips' : 'No matching clips'}
          description={
            scope === 'hidden'
              ? 'Clips you discard or hide during practice appear here so you can unhide them anytime.'
              : 'Try clearing filters or add a personal clip in Quick Clipper.'
          }
        />
      ) : (
        <div className="space-y-3">
          {visibleSlice.map((clip) => (
            <Card key={clip.id} className="space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[var(--ink-primary)]">
                      {clip.speaker || 'Untitled Speaker'}
                    </span>
                    {clip.chapter && (
                      <span className="text-xs text-[var(--ink-muted)]">· {clip.chapter}</span>
                    )}
                    <span className="mono-phonetic text-xs text-[var(--ink-muted)]">
                      [{clip.startSec.toFixed(1)}s–{clip.endSec.toFixed(1)}s]
                    </span>
                    <FeatureChip feature={clip.primaryFeat} />
                    {clip.source === 'custom' && (
                      <TagChip label="Custom" tone="default" />
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant={playingId === clip.id ? 'primary' : 'secondary'}
                    onClick={() => setPlayingId((cur) => (cur === clip.id ? null : clip.id))}
                  >
                    <Play className="w-3.5 h-3.5" />
                    {playingId === clip.id ? 'Hide Player' : 'Play'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => navigate(`/session?mode=sprint&clipId=${encodeURIComponent(clip.id)}`)}
                  >
                    Practice
                  </Button>
                  {clip.source === 'custom' && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => navigate(`/clipper?clipId=${encodeURIComponent(clip.id)}`)}
                      >
                        <Scissors className="w-3.5 h-3.5" /> Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="Delete clip"
                        onClick={() => db.videoClips.delete(clip.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </>
                  )}
                  {clip.hidden ? (
                    <Button
                      size="sm"
                      variant="clean"
                      onClick={() => unhideClip(clip.id)}
                    >
                      <Eye className="w-3.5 h-3.5" /> Unhide
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Hide clip"
                      onClick={() => hideClip(clip.id)}
                    >
                      <EyeOff className="w-3.5 h-3.5" /> Hide
                    </Button>
                  )}
                </div>
              </div>

              {clip.transcript ? (
                <p className="text-sm text-[var(--ink-primary)] leading-relaxed">
                  {clip.transcript}
                </p>
              ) : (
                <p className="text-xs italic text-[var(--ink-muted)]">
                  No transcript — opens directly for pure ear shadowing.
                </p>
              )}

              {playingId === clip.id && (
                <UnifiedClipPlayer
                  videoUrl={clip.videoUrl}
                  startSec={clip.startSec}
                  endSec={clip.endSec}
                  paddingSec={0.2}
                  loop={false}
                  showReplayButton
                  compact
                />
              )}
            </Card>
          ))}

          {filtered.length > visibleSlice.length && (
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => setLimit((n) => n + PAGE_SIZE)}
            >
              Show more ({filtered.length - visibleSlice.length} remaining)
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/* ==================== 2. SLIP LOG ==================== */
function SlipLogTab({
  slips,
  clips,
}: {
  slips: LoggedSlip[];
  clips: VideoClip[];
}) {
  const [playingKey, setPlayingKey] = useState<string | null>(null);

  const orderedSlips = useMemo(() => {
    return [...slips].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'queued' ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
  }, [slips]);

  const getMatchesForSlip = (slip: LoggedSlip): VideoClip[] => {
    const q = slip.wordOrPhrase.trim().toLowerCase();
    if (!q) return [];
    return clips.filter((c) => c.transcript?.toLowerCase().includes(q));
  };

  if (orderedSlips.length === 0) {
    return (
      <EmptyState
        title="No slips logged yet"
        description="Use + Log Slip anytime you catch a word drifting so matching clips surface automatically."
      />
    );
  }

  return (
    <div className="space-y-3">
      {orderedSlips.map((slip) => {
        const matchingClips = getMatchesForSlip(slip);
        const corpusCount = getCorpusWordCount(slip.wordOrPhrase);
        const totalMatchCount = Math.max(corpusCount, matchingClips.length);
        return (
          <Card key={slip.id} className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/dictionary?word=${encodeURIComponent(slip.wordOrPhrase)}`}
                  className="text-sm font-bold text-[var(--accent-primary)] hover:underline"
                >
                  {slip.wordOrPhrase}
                </Link>
                <TagChip
                  label={slip.status}
                  tone={slip.status === 'mastered' ? 'accent' : 'warm'}
                />
                <span
                  className="inline-flex items-center rounded-full bg-[var(--accent-warm-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-warm)]"
                  title={`Logged ${slip.count ?? 1} time${(slip.count ?? 1) === 1 ? '' : 's'}`}
                >
                  {slip.count ?? 1}×
                </span>
                <span className="text-xs text-[var(--ink-muted)]">
                  {totalMatchCount} {totalMatchCount === 1 ? 'clip' : 'clips'}
                </span>
                {slip.features.map((f) => (
                  <FeatureChip key={f} feature={f} />
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Log another slip"
                  title="Log another slip for this word"
                  onClick={() =>
                    logSlipInDb({
                      wordOrPhrase: slip.wordOrPhrase,
                      features: slip.features,
                    })
                  }
                >
                  +1
                </Button>
                <Button
                  size="sm"
                  variant={slip.status === 'mastered' ? 'secondary' : 'clean'}
                  onClick={() =>
                    db.loggedSlips.update(slip.id, {
                      status: slip.status === 'queued' ? 'mastered' : 'queued',
                    })
                  }
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {slip.status === 'mastered' ? 'Re-queue' : 'Mark Mastered'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Delete slip"
                  onClick={() => db.loggedSlips.delete(slip.id)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            {slip.contextNote && (
              <p className="text-xs text-[var(--ink-secondary)]">{slip.contextNote}</p>
            )}

            {matchingClips.length > 0 && (
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  Matching practice clips ({matchingClips.length})
                </p>
                {matchingClips.slice(0, 3).map((clip) => {
                  const key = `${slip.id}::${clip.id}`;
                  const isOpen = playingKey === key;
                  return (
                    <div
                      key={clip.id}
                      className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-[var(--ink-secondary)]">
                          <strong>{clip.speaker || 'Clip'}</strong>: “{clip.transcript}”
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setPlayingKey(isOpen ? null : key)}
                        >
                          <Play className="w-3.5 h-3.5" />
                          {isOpen ? 'Hide' : 'Play'}
                        </Button>
                      </div>
                      {isOpen && (
                        <UnifiedClipPlayer
                          videoUrl={clip.videoUrl}
                          startSec={clip.startSec}
                          endSec={clip.endSec}
                          paddingSec={0.2}
                          showReplayButton
                          compact
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

/* ==================== 3. SIMPLE FEATURE PROGRESS + TINY MINIMAL PAIRS DRAWER ==================== */
function FeatureProgressTab({
  rows,
  onStartSprint,
}: {
  rows: ReturnType<typeof computeFeatureProgress>;
  onStartSprint: (feat: FeatureTag) => void;
}) {
  const [pairsOpen, setPairsOpen] = useState(false);

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div>
          <h2 className="text-sm font-bold text-[var(--ink-primary)]">
            Per-Feature Mastery (Primary Feature Only)
          </h2>
          <p className="text-xs text-[var(--ink-muted)]">
            Recent Clean % across Drill vs. Live Audit. Click any feature to launch a 5-Card Sprint immediately.
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="grid grid-cols-[1fr_88px_88px] gap-2 px-3 py-1 text-[11px] font-semibold text-[var(--ink-muted)]">
            <span>Feature</span>
            <span className="text-center">Drill</span>
            <span className="text-center">Live</span>
          </div>

          {rows.map((row) => {
            const dStyle = STATUS_BADGE[row.drillStatus];
            const lStyle = STATUS_BADGE[row.liveStatus];
            return (
              <button
                key={row.feature}
                type="button"
                onClick={() => onStartSprint(row.feature)}
                className="w-full grid grid-cols-[1fr_88px_88px] gap-2 items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] px-3 py-2 text-left transition-colors cursor-pointer"
              >
                <div>
                  <span className="text-xs font-semibold text-[var(--ink-primary)]">
                    {FEATURE_META[row.feature].label}
                  </span>
                  <p className="text-[11px] text-[var(--ink-muted)] hidden sm:block">
                    {FEATURE_META[row.feature].shortHint}
                  </p>
                </div>

                <span
                  className="h-7 rounded-lg flex items-center justify-center text-xs font-bold"
                  style={{ backgroundColor: dStyle.bg, color: dStyle.text }}
                >
                  {row.drillTotal > 0 ? `${row.drillCleanRate}%` : '—'}
                </span>

                <span
                  className="h-7 rounded-lg flex items-center justify-center text-xs font-bold"
                  style={{ backgroundColor: lStyle.bg, color: lStyle.text }}
                >
                  {row.liveTotal > 0 ? `${row.liveCleanRate}%` : '—'}
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Optional tiny static Minimal Pairs reference drawer */}
      <Card className="space-y-2">
        <button
          type="button"
          onClick={() => setPairsOpen((v) => !v)}
          className="w-full flex items-center justify-between text-xs font-semibold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
        >
          <span>Minimal Pairs Quick Reference (Static)</span>
          {pairsOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>

        {pairsOpen && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[var(--border-subtle)]">
            {MINIMAL_PAIRS.map((item) => (
              <div
                key={item.pair}
                className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 py-2"
              >
                <p className="text-xs font-bold text-[var(--ink-primary)]">{item.pair}</p>
                <p className="text-[11px] text-[var(--ink-muted)]">{item.focus}</p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
