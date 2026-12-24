import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ExternalLink, RotateCcw, Volume2 } from 'lucide-react';

export interface UnifiedClipPlayerHandle {
  play: () => void;
  playRange: () => void;
  pause: () => void;
  seekTo: (sec: number) => void;
  getCurrentTime: () => number;
  getMediaElement: () => HTMLMediaElement | null;
}

export interface UnifiedClipPlayerProps {
  videoUrl: string;
  startSec: number;
  endSec?: number;
  paddingSec?: number;
  loop?: boolean;
  showReplayButton?: boolean;
  constrainToRange?: boolean;
  playbackRate?: number;
  compact?: boolean;
  maxHeightClass?: string;
  /** Visually hide the video frame on mobile (< md) while keeping programmatic playback active. */
  hideVideoOnMobile?: boolean;
  onPlayingChange?: (playing: boolean) => void;
  onTimeUpdate?: (currentSec: number) => void;
  onDuration?: (durationSec: number) => void;
  onRangeEnd?: () => void;
}

export function extractYouTubeId(url: string): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace(/^\//, '').split('/')[0] || null;
    }
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'shorts' || parts[0] === 'embed') return parts[1] || null;
    }
  } catch {
    return null;
  }
  return null;
}

export function isAudioExtension(url: string): boolean {
  return /\.(mp3|wav|m4a|ogg|aac|flac)(\?|$)/i.test(url);
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (sec: number, allowSeekAhead: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          width?: number | string;
          height?: number | string;
          videoId: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (ev: { target: YTPlayerInstance }) => void;
            onStateChange?: (ev: { data: number }) => void;
            onError?: () => void;
          };
        },
      ) => YTPlayerInstance;
      PlayerState?: { PLAYING: number; PAUSED: number; ENDED: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<void> | null = null;
function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    tag.onerror = () => resolve();
    document.head.appendChild(tag);
  });
  return ytApiPromise;
}

export const UnifiedClipPlayer = forwardRef<UnifiedClipPlayerHandle, UnifiedClipPlayerProps>(
  function UnifiedClipPlayer(
    {
      videoUrl,
      startSec,
      endSec,
      paddingSec = 0,
      loop = false,
      showReplayButton = false,
      constrainToRange = true,
      playbackRate = 1,
      compact = false,
      maxHeightClass = '',
      hideVideoOnMobile = false,
      onPlayingChange,
      onTimeUpdate,
      onDuration,
      onRangeEnd,
    },
    ref,
  ) {
    const ytId = extractYouTubeId(videoUrl);

    const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
    const ytContainerRef = useRef<HTMLDivElement | null>(null);
    const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
    const ytReadyRef = useRef(false);
    const ytHasStartedRef = useRef(false);
    const pendingYtPlayRef = useRef<{ forceSeekToStart: boolean } | null>(null);
    const needsExactStartSeekRef = useRef(true);

    const [ytError, setYtError] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);

    const effectiveStartSec = Math.max(0, startSec - paddingSec);
    const effectiveEndSec = endSec !== undefined ? endSec + paddingSec : undefined;

    useEffect(() => {
      needsExactStartSeekRef.current = true;
    }, [ytId, effectiveStartSec]);

    const latestProps = useRef({
      startSec: effectiveStartSec,
      endSec: effectiveEndSec,
      loop,
      constrainToRange,
      playbackRate,
      onTimeUpdate,
      onPlayingChange,
      onDuration,
      onRangeEnd,
    });
    latestProps.current = {
      startSec: effectiveStartSec,
      endSec: effectiveEndSec,
      loop,
      constrainToRange,
      playbackRate,
      onTimeUpdate,
      onPlayingChange,
      onDuration,
      onRangeEnd,
    };

    const startYtPlayback = (player: YTPlayerInstance | null, forceSeekToStart: boolean) => {
      const p = player ?? ytPlayerRef.current;
      if (!p || !ytReadyRef.current) {
        pendingYtPlayRef.current = { forceSeekToStart };
        return;
      }

      const targetStart = latestProps.current.startSec;
      const targetEnd = latestProps.current.endSec;

      if (forceSeekToStart) {
        if (ytHasStartedRef.current) {
          needsExactStartSeekRef.current = false;
          p.seekTo?.(targetStart, true);
        } else {
          // Seeking before the embed has loaded the stream leaves the frame black
          // while YouTube rebuffers. Let playback start from the position already
          // cued via playerVars.start and refine to the exact offset once PLAYING.
          needsExactStartSeekRef.current = true;
        }
        p.playVideo?.();
        return;
      }

      if (latestProps.current.constrainToRange && ytHasStartedRef.current) {
        const cur = p.getCurrentTime?.() ?? 0;
        if (cur < targetStart || (targetEnd !== undefined && cur >= targetEnd)) {
          needsExactStartSeekRef.current = false;
          p.seekTo?.(targetStart, true);
        }
      }
      p.playVideo?.();
    };

    // Initialize YouTube Player when ytId is present
    useEffect(() => {
      if (!ytId) return;
      let cancelled = false;
      setYtError(false);
      ytReadyRef.current = false;
      ytHasStartedRef.current = false;
      pendingYtPlayRef.current = null;
      needsExactStartSeekRef.current = true;

      loadYouTubeIframeApi().then(() => {
        if (cancelled || !ytContainerRef.current || !window.YT?.Player) return;
        try {
          ytPlayerRef.current?.destroy();
        } catch {
          // ignore
        }
        const mountEl = document.createElement('div');
        ytContainerRef.current.innerHTML = '';
        ytContainerRef.current.appendChild(mountEl);

        const playerVars: Record<string, number | string> = {
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
        };
        if (latestProps.current.constrainToRange && latestProps.current.startSec > 0) {
          playerVars.start = Math.floor(latestProps.current.startSec);
        }

        ytPlayerRef.current = new window.YT.Player(mountEl, {
          width: '100%',
          height: '100%',
          videoId: ytId,
          playerVars,
          events: {
            onReady: (ev) => {
              if (cancelled) return;
              ytReadyRef.current = true;
              const dur = ev.target.getDuration?.() ?? 0;
              if (dur > 0) latestProps.current.onDuration?.(dur);
              ev.target.setPlaybackRate?.(latestProps.current.playbackRate);
              const pending = pendingYtPlayRef.current;
              pendingYtPlayRef.current = null;
              if (pending) {
                startYtPlayback(ev.target, pending.forceSeekToStart);
              }
            },
            onStateChange: (ev) => {
              if (cancelled) return;
              const playing = ev.data === 1;
              if (playing) {
                ytHasStartedRef.current = true;
                if (
                  latestProps.current.constrainToRange &&
                  needsExactStartSeekRef.current
                ) {
                  needsExactStartSeekRef.current = false;
                  const p = ytPlayerRef.current;
                  const cur = p?.getCurrentTime?.() ?? 0;
                  const targetStart = latestProps.current.startSec;
                  const targetEnd = latestProps.current.endSec;
                  if (
                    targetStart > 0 &&
                    (cur < targetStart - 0.05 ||
                      (targetEnd !== undefined && cur >= targetEnd))
                  ) {
                    p?.seekTo?.(targetStart, true);
                  }
                }
              }
              setIsPlaying(playing);
              latestProps.current.onPlayingChange?.(playing);
            },
            onError: () => {
              if (!cancelled) setYtError(true);
            },
          },
        });
      });

      return () => {
        cancelled = true;
        ytReadyRef.current = false;
        ytHasStartedRef.current = false;
        pendingYtPlayRef.current = null;
        try {
          ytPlayerRef.current?.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      };
    }, [ytId]);

    useEffect(() => {
      if (!ytId) return;
      try {
        ytPlayerRef.current?.setPlaybackRate?.(playbackRate);
      } catch {
        // ignore
      }
    }, [ytId, playbackRate]);

    useEffect(() => {
      if (!ytId || !isPlaying) return;
      const timer = window.setInterval(() => {
        const p = ytPlayerRef.current;
        if (!p?.getCurrentTime) return;
        const t = p.getCurrentTime();
        latestProps.current.onTimeUpdate?.(t);
        if (!latestProps.current.constrainToRange) return;

        const end = latestProps.current.endSec;
        if (end && end > latestProps.current.startSec && t >= end) {
          if (latestProps.current.loop) {
            p.seekTo(latestProps.current.startSec, true);
          } else {
            p.pauseVideo();
            p.seekTo(latestProps.current.startSec, true);
            latestProps.current.onRangeEnd?.();
          }
        }
      }, 40);
      return () => window.clearInterval(timer);
    }, [ytId, isPlaying]);

    useEffect(() => {
      if (mediaRef.current) {
        mediaRef.current.playbackRate = playbackRate;
      }
    }, [playbackRate, videoUrl]);

    const playFrom = (forceSeekToStart: boolean) => {
      if (ytId) {
        startYtPlayback(ytPlayerRef.current, forceSeekToStart);
        return;
      }
      const el = mediaRef.current;
      if (el) {
        if (forceSeekToStart) {
          el.currentTime = effectiveStartSec;
        } else if (constrainToRange) {
          if (el.currentTime < effectiveStartSec || (effectiveEndSec && el.currentTime >= effectiveEndSec)) {
            el.currentTime = effectiveStartSec;
          }
        }
        el.play().catch(() => {});
      }
    };

    useImperativeHandle(
      ref,
      () => ({
        play: () => playFrom(false),
        playRange: () => playFrom(true),
        pause: () => {
          if (ytId) {
            pendingYtPlayRef.current = null;
            ytPlayerRef.current?.pauseVideo?.();
            return;
          }
          mediaRef.current?.pause();
        },
        seekTo: (sec: number) => {
          if (ytId && ytPlayerRef.current) {
            ytPlayerRef.current.seekTo?.(sec, true);
            return;
          }
          if (mediaRef.current) {
            mediaRef.current.currentTime = sec;
          }
        },
        getCurrentTime: () => {
          if (ytId && ytPlayerRef.current?.getCurrentTime) {
            return ytPlayerRef.current.getCurrentTime();
          }
          return mediaRef.current?.currentTime ?? effectiveStartSec;
        },
        getMediaElement: () => mediaRef.current,
      }),
      [ytId, effectiveStartSec, effectiveEndSec, constrainToRange],
    );

    const frameBoxClass = compact
      ? `relative w-full max-w-lg aspect-video overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-black ${maxHeightClass}`.trim()
      : `relative w-full aspect-video overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-black ${maxHeightClass}`.trim();

    const replayBar = showReplayButton ? (
      <div className="flex items-center justify-between gap-2 pt-1.5">
        <span className="mono-phonetic text-[11px] text-[var(--ink-muted)]">
          {effectiveStartSec.toFixed(1)}s{effectiveEndSec !== undefined ? ` – ${effectiveEndSec.toFixed(1)}s` : ''}
        </span>
        <button
          type="button"
          onClick={() => playFrom(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Replay
        </button>
      </div>
    ) : null;

    const hiddenMobileWrapperClass =
      'max-md:fixed max-md:top-0 max-md:left-0 max-md:w-[200px] max-md:h-[112px] max-md:opacity-0 max-md:pointer-events-none max-md:-z-10 max-md:overflow-hidden';

    if (ytId) {
      const wrapperClass = [
        compact ? 'w-full max-w-lg' : 'w-full',
        hideVideoOnMobile && !ytError ? hiddenMobileWrapperClass : '',
      ]
        .filter(Boolean)
        .join(' ');
      return (
        <div className={wrapperClass}>
          <div className={frameBoxClass}>
            <div ref={ytContainerRef} className="yt-player-host" />
            {ytError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[var(--bg-surface)] p-4 text-center">
                <p className="text-xs text-[var(--ink-secondary)]">
                  YouTube embed could not load in this environment.
                </p>
                <a
                  href={videoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-primary)] underline"
                >
                  Open source link <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
          </div>
          {replayBar}
        </div>
      );
    }

    const isAudioOnly = isAudioExtension(videoUrl);

    const handleHtmlTimeUpdate = () => {
      const el = mediaRef.current;
      if (!el) return;
      onTimeUpdate?.(el.currentTime);
      if (!constrainToRange) return;

      if (effectiveEndSec && effectiveEndSec > effectiveStartSec && el.currentTime >= effectiveEndSec) {
        if (loop) {
          el.currentTime = effectiveStartSec;
          el.play().catch(() => {});
        } else {
          el.pause();
          el.currentTime = effectiveStartSec;
          onRangeEnd?.();
        }
      }
    };

    if (isAudioOnly) {
      return (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
          <div className="flex items-center gap-2 mb-2 text-xs text-[var(--ink-secondary)]">
            <Volume2 className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>
              Audio Clip ({effectiveStartSec.toFixed(1)}s{effectiveEndSec ? ` – ${effectiveEndSec.toFixed(1)}s` : ''})
            </span>
          </div>
          <audio
            ref={(el) => {
              mediaRef.current = el;
            }}
            src={videoUrl}
            controls
            crossOrigin="anonymous"
            className="w-full h-10"
            onPlay={(e) => {
              if (
                constrainToRange &&
                effectiveEndSec &&
                e.currentTarget.currentTime >= effectiveEndSec - 0.1
              ) {
                e.currentTarget.currentTime = effectiveStartSec;
              }
              setIsPlaying(true);
              onPlayingChange?.(true);
            }}
            onPause={() => {
              setIsPlaying(false);
              onPlayingChange?.(false);
            }}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) onDuration?.(d);
              if (constrainToRange && effectiveStartSec > 0) {
                e.currentTarget.currentTime = effectiveStartSec;
              }
            }}
            onTimeUpdate={handleHtmlTimeUpdate}
          />
          {replayBar}
        </div>
      );
    }

    const videoWrapperClass = [
      compact ? 'w-full max-w-lg' : 'w-full',
      hideVideoOnMobile ? hiddenMobileWrapperClass : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div className={videoWrapperClass}>
        <div className={frameBoxClass}>
          <video
            ref={(el) => {
              mediaRef.current = el;
            }}
            src={videoUrl}
            controls
            playsInline
            crossOrigin="anonymous"
            className="w-full h-full object-contain"
            onPlay={(e) => {
              if (
                constrainToRange &&
                effectiveEndSec &&
                e.currentTarget.currentTime >= effectiveEndSec - 0.1
              ) {
                e.currentTarget.currentTime = effectiveStartSec;
              }
              setIsPlaying(true);
              onPlayingChange?.(true);
            }}
            onPause={() => {
              setIsPlaying(false);
              onPlayingChange?.(false);
            }}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) onDuration?.(d);
              if (constrainToRange && effectiveStartSec > 0) {
                e.currentTarget.currentTime = effectiveStartSec;
              }
            }}
            onTimeUpdate={handleHtmlTimeUpdate}
          />
        </div>
        {replayBar}
      </div>
    );
  },
);
