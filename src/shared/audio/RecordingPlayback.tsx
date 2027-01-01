import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { Pause, Play, Trash2 } from 'lucide-react';
import { RecordingDownloadButton } from './RecordingDownloadButton';
import type { RecordedTake } from './useAudioRecorder';

const WAVE_BARS = [
  35, 62, 88, 50, 75, 95, 45, 30, 70, 85, 55, 40, 68, 92, 78, 42, 60, 84,
  52, 38, 72, 46, 28, 22,
];

function formatTime(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

interface RecordingPlaybackProps {
  take:
    | (Pick<RecordedTake, 'url'> &
        Partial<Pick<RecordedTake, 'blob' | 'mimeType' | 'durationSec'>>)
    | null;
  className?: string;
  heightClassName?: string;
  onClear?: () => void;
}

/** Always-visible waveform player; disabled until a take exists. */
export function RecordingPlayback({
  take,
  className = '',
  onClear,
}: RecordingPlaybackProps) {
  const enabled = Boolean(take?.url);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hoverProgress, setHoverProgress] = useState<number | null>(null);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(take?.durationSec ?? 0);
    setHoverProgress(null);
  }, [take?.url, take?.durationSec]);

  // Track playback smoothly so the waveform fill moves continuously rather than
  // jumping a whole bar at a time on coarse `timeupdate` events.
  useEffect(() => {
    if (!isPlaying) return;
    let frame = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el) setCurrentTime(el.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isPlaying]);

  const totalDuration = duration || take?.durationSec || 0;
  const canSeek = enabled && totalDuration > 0;
  const progress = useMemo(() => {
    if (!canSeek) return 0;
    return Math.min(1, Math.max(0, currentTime / totalDuration));
  }, [canSeek, totalDuration, currentTime]);

  const activeHover = canSeek ? hoverProgress : null;
  const barStates = useMemo(
    () =>
      WAVE_BARS.map((_, idx) => {
        const played = Math.min(1, Math.max(0, progress * WAVE_BARS.length - idx));
        const hover =
          activeHover === null
            ? 0
            : Math.min(1, Math.max(0, activeHover * WAVE_BARS.length - idx));
        const hoverAhead = activeHover !== null && activeHover >= progress;
        const hoverBehind = activeHover !== null && activeHover < progress;
        return {
          solidPlayed: hoverBehind ? Math.min(played, hover) : played,
          dimPlayed: hoverBehind ? played : 0,
          hoverFill: hoverAhead ? hover : 0,
        };
      }),
    [progress, activeHover],
  );

  const getPointerProgress = (clientX: number, target: HTMLElement): number => {
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const seekTo = (nextTime: number) => {
    if (!canSeek || !Number.isFinite(nextTime)) return;
    const clamped = Math.min(totalDuration, Math.max(0, nextTime));
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
    setCurrentTime(clamped);
  };

  const handleWaveformClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!canSeek) return;
    const ratio = getPointerProgress(e.clientX, e.currentTarget);
    seekTo(ratio * totalDuration);
  };

  const handleWaveformPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!canSeek || e.pointerType === 'touch') return;
    setHoverProgress(getPointerProgress(e.clientX, e.currentTarget));
  };

  const handleWaveformPointerLeave = () => {
    setHoverProgress(null);
  };

  const handleWaveformKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!canSeek) return;
    const step = e.shiftKey ? 5 : 1;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        e.preventDefault();
        seekTo(currentTime + step);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        e.preventDefault();
        seekTo(currentTime - step);
        break;
      case 'Home':
        e.preventDefault();
        seekTo(0);
        break;
      case 'End':
        e.preventDefault();
        seekTo(totalDuration);
        break;
      default:
        break;
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
      return;
    }
    if (totalDuration > 0 && currentTime >= totalDuration) {
      el.currentTime = 0;
      setCurrentTime(0);
    }
    el.play()
      .then(() => setIsPlaying(true))
      .catch(() => setIsPlaying(false));
  };

  return (
    <div
      aria-disabled={!enabled}
      title={enabled ? 'Play your recording' : 'Record a take to enable playback'}
      className={`flex items-center gap-2.5 ${enabled ? '' : 'pointer-events-none select-none opacity-45'} ${className}`}
    >
      <audio
        ref={audioRef}
        src={take?.url}
        preload="metadata"
        aria-label="Recording playback"
        tabIndex={enabled ? undefined : -1}
        className="hidden"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
        }}
        onPause={() => setIsPlaying(false)}
        onPlay={() => setIsPlaying(true)}
      />

      <button
        type="button"
        aria-label={isPlaying ? 'Pause your recording' : 'Play your recording'}
        title={isPlaying ? 'Pause your recording' : 'Play your recording'}
        disabled={!enabled}
        onClick={togglePlay}
        className="w-[30px] h-[30px] rounded-full bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--ink-primary)] inline-flex items-center justify-center shrink-0 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer disabled:cursor-not-allowed"
      >
        {isPlaying ? (
          <Pause className="w-3.5 h-3.5" />
        ) : (
          <Play className="w-[11px] h-[11px] ml-px" />
        )}
      </button>

      <div
        role="slider"
        aria-label="Seek recording playback"
        aria-valuemin={0}
        aria-valuemax={totalDuration}
        aria-valuenow={Math.min(totalDuration, Math.max(0, currentTime))}
        aria-valuetext={`${formatTime(currentTime)} of ${formatTime(totalDuration)}`}
        aria-disabled={!canSeek}
        tabIndex={canSeek ? 0 : -1}
        title={canSeek ? 'Seek recording' : undefined}
        onClick={handleWaveformClick}
        onPointerMove={handleWaveformPointerMove}
        onPointerLeave={handleWaveformPointerLeave}
        onKeyDown={handleWaveformKeyDown}
        className={`flex-1 h-6 flex items-center gap-[2.5px] min-w-0 rounded-[3px] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] focus-visible:outline-offset-2 ${canSeek ? 'cursor-pointer' : 'cursor-not-allowed'}`}
      >
        {WAVE_BARS.map((height, idx) => {
          const state = barStates[idx];
          return (
            <span
              key={idx}
              aria-hidden="true"
              className="relative flex-1 rounded-full min-h-[4px] overflow-hidden bg-[var(--wave-unplayed)]"
              style={{ height: `${height}%` }}
            >
              {state.hoverFill > 0 && (
                <span
                  data-wave-layer="hover"
                  className="absolute inset-y-0 left-0 rounded-full bg-[var(--wave-hover)]"
                  style={{ width: `${state.hoverFill * 100}%` }}
                />
              )}
              {state.dimPlayed > 0 && (
                <span
                  data-wave-layer="dim-played"
                  className="absolute inset-y-0 left-0 rounded-full bg-[var(--wave-played)] opacity-50"
                  style={{ width: `${state.dimPlayed * 100}%` }}
                />
              )}
              <span
                data-wave-layer="played"
                className="absolute inset-y-0 left-0 rounded-full bg-[var(--wave-played)]"
                style={{ width: `${state.solidPlayed * 100}%` }}
              />
            </span>
          );
        })}
      </div>

      <span className="text-[11.5px] font-medium tabular-nums text-[var(--ink-secondary)] whitespace-nowrap">
        {formatTime(currentTime)} / {formatTime(totalDuration)}
      </span>

      <div className="flex items-center gap-0.5">
        <RecordingDownloadButton
          url={take?.url}
          blob={take?.blob}
          mimeType={take?.mimeType}
          className={enabled ? 'pointer-events-auto' : ''}
        />
        {onClear && enabled && (
          <button
            type="button"
            aria-label="Clear recording"
            title="Clear recording"
            onClick={() => {
              audioRef.current?.pause();
              setIsPlaying(false);
              setCurrentTime(0);
              onClear();
            }}
            className="w-[26px] h-[26px] rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            <Trash2 className="w-[14px] h-[14px]" />
          </button>
        )}
      </div>
    </div>
  );
}
