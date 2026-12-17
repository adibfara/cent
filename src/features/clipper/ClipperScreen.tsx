import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Play, Pause, Repeat, Scissors, Plus } from 'lucide-react';
import { useAllClips } from '../../core/clips/useClips';
import { db } from '../../core/db/database';
import { createInitialSrs } from '../../core/srs/scheduler';
import { getTranscriptFiles } from '../../core/transcripts/transcriptLoader';
import type { VideoClip } from '../../core/types/entities';
import { CORE_FEATURES, FEATURE_META, type FeatureTag } from '../../core/types/taxonomy';
import {
  extractYouTubeId,
  UnifiedClipPlayer,
  type UnifiedClipPlayerHandle,
} from '../../shared/media/UnifiedClipPlayer';
import { Button } from '../../shared/ui/Button';
import { Card } from '../../shared/ui/Card';
import { TagChip } from '../../shared/ui/Primitives';

export function ClipperScreen() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const editClipId = searchParams.get('clipId');
  const prefillVideoUrl = searchParams.get('videoUrl');
  const prefillStart = searchParams.get('startSec');
  const prefillEnd = searchParams.get('endSec');
  const prefillSpeaker = searchParams.get('speaker');
  const prefillTranscript = searchParams.get('transcript');

  const { allClips } = useAllClips();
  const editingClip = useMemo(
    () => (editClipId ? allClips.find((c) => c.id === editClipId) : undefined),
    [editClipId, allClips],
  );

  const playerRef = useRef<UnifiedClipPlayerHandle | null>(null);

  const [videoUrl, setVideoUrl] = useState('');
  const [speaker, setSpeaker] = useState('');
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(6);
  const [totalDuration, setTotalDuration] = useState(120);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);

  const [loopPreview, setLoopPreview] = useState(false);
  const [previewingRange, setPreviewingRange] = useState(false);

  const [transcript, setTranscript] = useState('');
  const [primaryFeat, setPrimaryFeat] = useState<FeatureTag>('dark-l');
  const [secondaryFeats, setSecondaryFeats] = useState<FeatureTag[]>([]);
  const [listenFor, setListenFor] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (editingClip) {
      setVideoUrl(editingClip.videoUrl);
      setSpeaker(editingClip.speaker ?? '');
      setStartSec(editingClip.startSec);
      setEndSec(editingClip.endSec);
      setTotalDuration(Math.max(120, editingClip.endSec + 10));
      setTranscript(editingClip.transcript ?? '');
      setPrimaryFeat(editingClip.primaryFeat);
      setSecondaryFeats(editingClip.secondaryFeats ?? []);
      setListenFor(editingClip.listenFor ?? '');
      return;
    }

    if (prefillVideoUrl) {
      const s = Number(prefillStart);
      const e = Number(prefillEnd);
      const safeStart = Number.isFinite(s) && s >= 0 ? s : 0;
      const safeEnd = Number.isFinite(e) && e > safeStart ? e : safeStart + 6;
      setVideoUrl(prefillVideoUrl);
      setSpeaker(prefillSpeaker ?? '');
      setStartSec(safeStart);
      setEndSec(safeEnd);
      setTotalDuration(Math.max(120, Math.ceil(safeEnd + 10)));
      if (prefillTranscript) setTranscript(prefillTranscript);
    }
  }, [
    editingClip,
    prefillVideoUrl,
    prefillStart,
    prefillEnd,
    prefillSpeaker,
    prefillTranscript,
  ]);

  const distinctSpeakers = useMemo(() => {
    const set = new Set<string>();
    for (const c of allClips) {
      if (c.speaker?.trim()) set.add(c.speaker.trim());
    }
    return Array.from(set).sort();
  }, [allClips]);

  const autoSpeaker = useMemo(
    () => `Speaker ${distinctSpeakers.length + 1}`,
    [distinctSpeakers.length],
  );

  const distinctVideos = useMemo(() => {
    const transcriptByUrl = new Map<string, { speaker: string; title: string }>();
    for (const file of getTranscriptFiles()) {
      const firstChapter = file.chapters[0]?.title?.trim();
      transcriptByUrl.set(file.youtubeUrl, {
        speaker: file.speaker,
        title: firstChapter || `Video ${file.videoId}`,
      });
    }

    const map = new Map<string, { videoUrl: string; speaker?: string; label: string }>();
    for (const c of allClips) {
      if (!map.has(c.videoUrl)) {
        const txMeta = transcriptByUrl.get(c.videoUrl);
        let label: string;
        if (txMeta) {
          label = txMeta.speaker ? `${txMeta.speaker} — ${txMeta.title}` : txMeta.title;
        } else {
          const ytId = extractYouTubeId(c.videoUrl);
          const fallbackTitle = c.chapter?.trim() || (ytId ? `YouTube (${ytId})` : 'Custom Video');
          label = c.speaker ? `${c.speaker} — ${fallbackTitle}` : fallbackTitle;
        }
        map.set(c.videoUrl, {
          videoUrl: c.videoUrl,
          speaker: c.speaker,
          label,
        });
      }
    }
    return Array.from(map.values());
  }, [allClips]);

  const clampStart = (next: number) => {
    const s = Math.max(0, Number(next.toFixed(1)));
    setStartSec(s);
    if (s >= endSec) setEndSec(Number((s + 1).toFixed(1)));
  };

  const clampEnd = (next: number) => {
    const e = Math.max(startSec + 0.4, Number(next.toFixed(1)));
    setEndSec(e);
    if (e > totalDuration) setTotalDuration(Math.ceil(e + 10));
  };

  const setStartAtPlayhead = () => {
    const t = playerRef.current?.getCurrentTime() ?? currentTime;
    clampStart(t);
  };

  const setEndAtPlayhead = () => {
    const t = playerRef.current?.getCurrentTime() ?? currentTime;
    clampEnd(t);
  };

  const toggleSecondaryFeat = (f: FeatureTag) => {
    if (f === primaryFeat) return;
    setSecondaryFeats((prev) =>
      prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f],
    );
  };

  const saveClip = async (): Promise<VideoClip | null> => {
    const trimmedUrl = videoUrl.trim();
    if (!trimmedUrl) {
      setStatusMessage('Paste a YouTube URL or pick a video from your library.');
      return null;
    }

    const trimmedTranscript = transcript.trim();
    const now = Date.now();
    const resolvedSecondary = secondaryFeats.filter((f) => f !== primaryFeat);

    const isEditingCustom = editingClip?.source === 'custom';
    const clip: VideoClip = {
      id: isEditingCustom
        ? editingClip.id
        : `clip-${now}-${Math.random().toString(36).slice(2, 6)}`,
      source: 'custom',
      videoUrl: trimmedUrl,
      speaker: speaker.trim() || autoSpeaker,
      startSec: Number(startSec.toFixed(1)),
      endSec: Number(Math.max(startSec + 0.4, endSec).toFixed(1)),
      transcript: trimmedTranscript || undefined,
      primaryFeat,
      secondaryFeats: resolvedSecondary.length > 0 ? resolvedSecondary : undefined,
      matches: editingClip?.matches,
      listenFor: listenFor.trim() || undefined,
      triggerWords: editingClip?.triggerWords,
      srs: isEditingCustom ? editingClip.srs : createInitialSrs(now),
      createdAt: isEditingCustom ? editingClip.createdAt : now,
      updatedAt: now,
    };

    await db.videoClips.put(clip);
    return clip;
  };

  const handleSave = async () => {
    const saved = await saveClip();
    if (!saved) return;
    setStatusMessage(`Custom clip saved (${saved.speaker}).`);
  };

  const handleSaveAndPractice = async () => {
    const saved = await saveClip();
    if (!saved) return;
    navigate(`/session?mode=sprint&clipId=${encodeURIComponent(saved.id)}`);
  };

  const handleSaveAndClipAnother = async () => {
    const saved = await saveClip();
    if (!saved) return;
    const nextStart = Number(saved.endSec.toFixed(1));
    const nextEnd = Number((nextStart + 6).toFixed(1));
    if (nextEnd > totalDuration) setTotalDuration(Math.ceil(nextEnd + 10));
    setStartSec(nextStart);
    setEndSec(nextEnd);
    setTranscript('');
    setListenFor('');
    setStatusMessage(`Saved! Ready for next clip starting at ${nextStart.toFixed(1)}s.`);
    if (editClipId) {
      navigate('/clipper', { replace: true });
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-[var(--ink-primary)]">
          {editingClip?.source === 'custom' ? 'Edit / Re-trim Clip' : 'Quick Clipper'}
        </h1>
        <p className="text-xs text-[var(--ink-muted)]">
          Paste any YouTube URL or open a library video, trim boundaries, and save directly into your personal drill queue.
        </p>
      </div>

      {/* Source Loader */}
      <Card className="space-y-3">
        <input
          type="url"
          aria-label="YouTube or video URL"
          value={videoUrl}
          onChange={(e) => setVideoUrl(e.target.value)}
          placeholder="Paste YouTube URL (e.g. https://www.youtube.com/watch?v=...)"
          className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)]"
        />

        {distinctVideos.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="library-video-select"
              className="text-xs font-medium text-[var(--ink-muted)] shrink-0"
            >
              Or open library video:
            </label>
            <select
              id="library-video-select"
              value={distinctVideos.some((v) => v.videoUrl === videoUrl) ? videoUrl : ''}
              onChange={(e) => {
                const chosen = distinctVideos.find((v) => v.videoUrl === e.target.value);
                if (!chosen) return;
                setVideoUrl(chosen.videoUrl);
                if (chosen.speaker && !speaker) setSpeaker(chosen.speaker);
              }}
              className="flex-1 min-w-[200px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
            >
              <option value="">Select existing video...</option>
              {distinctVideos.map((v) => (
                <option key={v.videoUrl} value={v.videoUrl}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </Card>

      {videoUrl.trim() && (
        <div className="lg:grid lg:grid-cols-12 lg:gap-5 items-start space-y-4 lg:space-y-0">
          {/* LEFT PANE: Player + Trimmer */}
          <Card elevated className="lg:col-span-7 space-y-4">
            <UnifiedClipPlayer
              ref={playerRef}
              videoUrl={videoUrl.trim()}
              startSec={startSec}
              endSec={endSec}
              loop={loopPreview}
              constrainToRange={loopPreview || previewingRange}
              onPlayingChange={(isPl) => {
                setPlaying(isPl);
                if (!isPl) setPreviewingRange(false);
              }}
              onTimeUpdate={(t) => setCurrentTime(t)}
              onDuration={(d) => {
                if (d > 1) setTotalDuration(Math.ceil(d));
              }}
              onRangeEnd={() => setPreviewingRange(false)}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    if (playing) {
                      setPreviewingRange(false);
                      playerRef.current?.pause();
                    } else {
                      setPreviewingRange(false);
                      playerRef.current?.play();
                    }
                  }}
                >
                  {playing && !previewingRange ? (
                    <Pause className="w-4 h-4" />
                  ) : (
                    <Play className="w-4 h-4" />
                  )}
                  {playing && !previewingRange ? 'Pause' : 'Play'}
                </Button>

                <Button
                  variant={loopPreview ? 'warm' : 'secondary'}
                  size="sm"
                  aria-pressed={loopPreview}
                  onClick={() => {
                    const next = !loopPreview;
                    setLoopPreview(next);
                    if (next) {
                      setPreviewingRange(true);
                      playerRef.current?.playRange();
                    }
                  }}
                >
                  <Repeat className="w-4 h-4" />
                  Loop Preview: {loopPreview ? 'On' : 'Off'}
                </Button>
              </div>

              <span className="mono-phonetic text-xs text-[var(--ink-secondary)]">
                Now: {currentTime.toFixed(1)}s · Len: {(endSec - startSec).toFixed(1)}s
              </span>
            </div>

            {/* Unified Dual-Handle Timeline Trimmer */}
            {(() => {
              const sliderMax = Math.max(10, totalDuration, endSec + 2);
              const startPct = Math.min(100, Math.max(0, (startSec / sliderMax) * 100));
              const endPct = Math.min(100, Math.max(startPct, (endSec / sliderMax) * 100));
              const playheadPct = Math.min(100, Math.max(0, (currentTime / sliderMax) * 100));

              return (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-3.5">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ink-muted)]">
                      <span>Timeline Window</span>
                      <span className="mono-phonetic">
                        {startSec.toFixed(1)}s – {endSec.toFixed(1)}s ({(endSec - startSec).toFixed(1)}s)
                      </span>
                    </div>

                    <div className="relative h-6 flex items-center select-none">
                      <div className="absolute inset-x-0 h-1.5 rounded-full bg-[var(--bg-subtle)]" />
                      <div
                        className="absolute h-1.5 rounded-full bg-[var(--accent-primary)]"
                        style={{
                          left: `${startPct}%`,
                          width: `${Math.max(0.5, endPct - startPct)}%`,
                        }}
                      />
                      <div
                        aria-hidden="true"
                        className="absolute top-1 bottom-1 w-0.5 rounded-full bg-[var(--accent-warm)] pointer-events-none"
                        style={{ left: `${playheadPct}%` }}
                      />
                      <input
                        type="range"
                        aria-label="Start trim handle"
                        className="dual-range-input absolute inset-0 w-full z-20"
                        min={0}
                        max={sliderMax}
                        step={0.1}
                        value={startSec}
                        onChange={(e) => clampStart(Number(e.target.value))}
                      />
                      <input
                        type="range"
                        aria-label="End trim handle"
                        className="dual-range-input absolute inset-0 w-full z-30"
                        min={0.5}
                        max={sliderMax}
                        step={0.1}
                        value={endSec}
                        onChange={(e) => clampEnd(Number(e.target.value))}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-[var(--border-subtle)]">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="clip-start-num"
                          className="text-xs font-semibold text-[var(--ink-primary)] flex items-center gap-1.5"
                        >
                          <span>Start</span>
                          <input
                            id="clip-start-num"
                            type="number"
                            step="0.1"
                            min="0"
                            value={startSec}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              if (Number.isFinite(val)) clampStart(val);
                            }}
                            className="mono-phonetic w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--ink-primary)]"
                          />
                          <span className="text-[var(--ink-muted)] font-normal">s</span>
                        </label>
                        <Button size="sm" variant="secondary" onClick={setStartAtPlayhead}>
                          Set Start
                        </Button>
                      </div>
                      <div className="flex flex-nowrap items-center gap-1">
                        {[-0.5, -0.2, 0.2, 0.5].map((delta) => {
                          const label = delta > 0 ? `+${delta}s` : `${delta}s`;
                          return (
                            <button
                              key={delta}
                              type="button"
                              aria-label={`Start ${label}`}
                              onClick={() => clampStart(startSec + delta)}
                              className="flex-1 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="clip-end-num"
                          className="text-xs font-semibold text-[var(--ink-primary)] flex items-center gap-1.5"
                        >
                          <span>End</span>
                          <input
                            id="clip-end-num"
                            type="number"
                            step="0.1"
                            min="0.5"
                            value={endSec}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              if (Number.isFinite(val)) clampEnd(val);
                            }}
                            className="mono-phonetic w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--ink-primary)]"
                          />
                          <span className="text-[var(--ink-muted)] font-normal">s</span>
                        </label>
                        <Button size="sm" variant="secondary" onClick={setEndAtPlayhead}>
                          Set End
                        </Button>
                      </div>
                      <div className="flex flex-nowrap items-center gap-1">
                        {[-0.5, -0.2, 0.2, 0.5].map((delta) => {
                          const label = delta > 0 ? `+${delta}s` : `${delta}s`;
                          return (
                            <button
                              key={delta}
                              type="button"
                              aria-label={`End ${label}`}
                              onClick={() => clampEnd(endSec + delta)}
                              className="flex-1 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </Card>

          {/* RIGHT PANE: Metadata + Fast Exit Actions */}
          <Card elevated className="lg:col-span-5 space-y-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="clip-speaker-input"
                className="block text-xs font-semibold text-[var(--ink-secondary)]"
              >
                Speaker (optional · auto: {autoSpeaker})
              </label>
              <input
                id="clip-speaker-input"
                type="text"
                value={speaker}
                onChange={(e) => setSpeaker(e.target.value)}
                placeholder={`Auto: ${autoSpeaker}`}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--ink-primary)]"
              />
              {distinctSpeakers.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {distinctSpeakers.map((sp) => (
                    <TagChip
                      key={sp}
                      label={sp}
                      active={speaker === sp}
                      onClick={() => setSpeaker((cur) => (cur === sp ? '' : sp))}
                    />
                  ))}
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="clip-transcript-input"
                className="block text-xs font-semibold text-[var(--ink-secondary)] mb-1"
              >
                Transcript (optional — blank opens pure ear shadowing)
              </label>
              <textarea
                id="clip-transcript-input"
                rows={4}
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                placeholder="Paste or type exact words heard..."
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--ink-primary)]"
              />
            </div>

            <div>
              <label
                htmlFor="clip-primary-feat"
                className="block text-xs font-semibold text-[var(--ink-secondary)] mb-1"
              >
                Primary Feature (scored in progress)
              </label>
              <select
                id="clip-primary-feat"
                value={primaryFeat}
                onChange={(e) => {
                  const next = e.target.value as FeatureTag;
                  setPrimaryFeat(next);
                  setSecondaryFeats((prev) => prev.filter((f) => f !== next));
                }}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-primary)]"
              >
                {CORE_FEATURES.map((f) => (
                  <option key={f} value={f}>
                    {FEATURE_META[f].label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="clip-listenfor-input"
                className="block text-xs font-semibold text-[var(--ink-secondary)] mb-1"
              >
                Ear cue / Listen for (optional)
              </label>
              <input
                id="clip-listenfor-input"
                type="text"
                value={listenFor}
                onChange={(e) => setListenFor(e.target.value)}
                placeholder="e.g. Keep coda /ɫ/ dark on 'world'"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--ink-primary)]"
              />
            </div>

            <div>
              <span className="block text-xs font-semibold text-[var(--ink-secondary)] mb-1.5">
                Secondary features (optional)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {CORE_FEATURES.filter((f) => f !== primaryFeat).map((f) => (
                  <TagChip
                    key={f}
                    label={FEATURE_META[f].label}
                    active={secondaryFeats.includes(f)}
                    onClick={() => toggleSecondaryFeat(f)}
                  />
                ))}
              </div>
            </div>

            {statusMessage && (
              <div className="rounded-xl bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-primary)]">
                {statusMessage}
              </div>
            )}

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <Button variant="primary" size="sm" onClick={handleSaveAndPractice} className="flex-1 whitespace-nowrap">
                <Play className="w-3.5 h-3.5" /> Save & Practice Now
              </Button>
              <Button variant="secondary" size="sm" onClick={handleSaveAndClipAnother} className="whitespace-nowrap">
                <Plus className="w-3.5 h-3.5" /> Save & Clip Another
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSave}
                className="border border-[var(--border-subtle)] whitespace-nowrap"
              >
                <Scissors className="w-3.5 h-3.5" /> Save
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
