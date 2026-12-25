import { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { useTheme } from '../../theme/ThemeProvider';
import { Button } from '../../shared/ui/Button';
import { Card } from '../../shared/ui/Card';

/**
 * YouGlish Widget `components` bitmask:
 * 8 = Caption (live highlighted transcript)
 * 8192 = All Captions (full transcript view)
 */
const YOUGLISH_COMPONENTS = 8 + 8192;
const YOUGLISH_SPEEDS = [0.75, 1, 1.25] as const;
const YOUGLISH_SCRIPT_SRC = 'https://youglish.com/public/emb/widget.js';
const YOUGLISH_LOAD_TIMEOUT_MS = 10000;

interface YGFetchDoneEvent {
  totalResult?: number;
}

interface YGVideoChangeEvent {
  trackNumber?: number;
}

interface YGPlayerStateChangeEvent {
  state?: number;
}

interface YGSpeedChangeEvent {
  speed?: number;
}

interface YGWidgetEvents {
  onFetchDone?: (ev: YGFetchDoneEvent) => void;
  onVideoChange?: (ev: YGVideoChangeEvent) => void;
  onPlayerStateChange?: (ev: YGPlayerStateChangeEvent) => void;
  onSpeedChange?: (ev: YGSpeedChangeEvent) => void;
  onError?: () => void;
}

interface YGWidgetOptions {
  width?: number;
  height?: number;
  components?: number;
  autoStart?: number;
  backgroundColor?: string;
  panelsBackgroundColor?: string;
  captionColor?: string;
  textColor?: string;
  markerColor?: string;
  keywordColor?: string;
  linkColor?: string;
  queryColor?: string;
  events?: YGWidgetEvents;
}

export interface YGWidgetInstance {
  fetch: (query: string, lang: string, accent: string) => void;
  next: () => void;
  previous: () => void;
  replay: () => void;
  play: () => void;
  pause: () => void;
  move: (deltaSec: number) => void;
  setSpeed: (speed: number) => void;
  close: () => void;
}

interface YGNamespace {
  Widget: new (el: HTMLElement | string, opts: YGWidgetOptions) => YGWidgetInstance;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YG?: YGNamespace;
    onYouglishAPIReady?: () => void;
  }
}

let ygApiPromise: Promise<YGNamespace | null> | null = null;
let nextWidgetSeq = 1;

/** Reset the cached YouGlish script loader promise (for unit tests). */
export function resetYouGlishLoaderForTests(): void {
  ygApiPromise = null;
}

function loadYouGlishApi(): Promise<YGNamespace | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YG?.Widget) return Promise.resolve(window.YG);
  if (ygApiPromise) return ygApiPromise;

  ygApiPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (yg: YGNamespace | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(yg);
    };

    const timeoutId = window.setTimeout(() => {
      finish(window.YG?.Widget ? window.YG : null);
    }, YOUGLISH_LOAD_TIMEOUT_MS);

    const prev = window.onYouglishAPIReady;
    window.onYouglishAPIReady = () => {
      prev?.();
      finish(window.YG?.Widget ? window.YG : null);
    };

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${YOUGLISH_SCRIPT_SRC}"]`,
    );
    if (existing) {
      if (window.YG?.Widget) finish(window.YG);
      return;
    }

    const tag = document.createElement('script');
    tag.src = YOUGLISH_SCRIPT_SRC;
    tag.async = true;
    tag.charset = 'utf-8';
    tag.onerror = () => finish(null);
    document.head.appendChild(tag);
  });

  return ygApiPromise;
}

function getThemeColors(resolved: 'light' | 'dark') {
  if (resolved === 'dark') {
    return {
      backgroundColor: '#191e24',
      panelsBackgroundColor: '#212730',
      captionColor: '#f1efea',
      textColor: '#c1c7d0',
      markerColor: '#2d6f64',
      keywordColor: '#47b8a4',
      linkColor: '#47b8a4',
      queryColor: '#47b8a4',
    };
  }
  return {
    backgroundColor: '#ffffff',
    panelsBackgroundColor: '#fcfbf8',
    captionColor: '#191c20',
    textColor: '#4a515a',
    markerColor: '#e3f0ed',
    keywordColor: '#1b5e55',
    linkColor: '#1b5e55',
    queryColor: '#1b5e55',
  };
}

type WidgetStatus = 'loading' | 'ready' | 'empty' | 'error';

export function YouGlishUkPlayer({ word }: { word: string }) {
  const { resolved } = useTheme();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<YGWidgetInstance | null>(null);
  const latestWordRef = useRef(word);
  const autoPlayNextTrackRef = useRef(false);
  latestWordRef.current = word;

  const [status, setStatus] = useState<WidgetStatus>('loading');
  const [trackNumber, setTrackNumber] = useState(0);
  const [totalResults, setTotalResults] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);

  useEffect(() => {
    let cancelled = false;
    const host = hostRef.current;
    if (!host) return;

    setStatus('loading');
    setTrackNumber(0);
    setTotalResults(0);
    setIsPlaying(false);
    setSpeed(1);
    autoPlayNextTrackRef.current = false;

    loadYouGlishApi().then((yg) => {
      if (cancelled || !hostRef.current) return;
      if (!yg?.Widget) {
        setStatus('error');
        return;
      }

      const widgetId = `yg-uk-widget-${nextWidgetSeq++}`;
      const mountEl = document.createElement('div');
      mountEl.id = widgetId;
      hostRef.current.innerHTML = '';
      hostRef.current.appendChild(mountEl);

      const colors = getThemeColors(resolved);
      const widget = new yg.Widget(widgetId, {
        components: YOUGLISH_COMPONENTS,
        autoStart: 0,
        ...colors,
        events: {
          onFetchDone: (ev) => {
            if (cancelled) return;
            const total = Number(ev?.totalResult ?? 0);
            setTotalResults(total);
            if (total > 0) {
              setTrackNumber((cur) => (cur === 0 ? 1 : cur));
              setStatus('ready');
            } else {
              setStatus('empty');
            }
          },
          onVideoChange: (ev) => {
            if (cancelled) return;
            const track = Number(ev?.trackNumber ?? 1);
            setTrackNumber(track);
            setStatus('ready');
            if (autoPlayNextTrackRef.current) {
              autoPlayNextTrackRef.current = false;
              widgetRef.current?.play();
            }
          },
          onPlayerStateChange: (ev) => {
            if (cancelled) return;
            const playingState = yg.PlayerState?.PLAYING ?? 1;
            setIsPlaying(ev?.state === playingState);
          },
          onSpeedChange: (ev) => {
            if (cancelled) return;
            if (typeof ev?.speed === 'number' && Number.isFinite(ev.speed)) {
              setSpeed(ev.speed);
            }
          },
          onError: () => {
            if (cancelled) return;
            autoPlayNextTrackRef.current = false;
            setStatus('error');
          },
        },
      });

      widgetRef.current = widget;
      widget.fetch(latestWordRef.current, 'english', 'uk');
    });

    return () => {
      cancelled = true;
      try {
        widgetRef.current?.close();
      } catch {
        // ignore cleanup errors from third-party widget
      }
      widgetRef.current = null;
      if (hostRef.current) {
        hostRef.current.innerHTML = '';
      }
    };
  }, [resolved]);

  useEffect(() => {
    latestWordRef.current = word;
    if (!widgetRef.current || !word) return;
    setStatus('loading');
    setTrackNumber(0);
    setTotalResults(0);
    setIsPlaying(false);
    autoPlayNextTrackRef.current = false;
    widgetRef.current.fetch(word, 'english', 'uk');
  }, [word]);

  const youglishUrl = `https://youglish.com/pronounce/${encodeURIComponent(word)}/english/uk`;
  const controlsDisabled = status !== 'ready';
  const hideEmbed = status === 'empty' || status === 'error';

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-muted)]">
            YouGlish · UK Accent
          </h3>
          {status === 'ready' && totalResults > 0 && (
            <span className="mono-phonetic rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-primary)]">
              {trackNumber} / {totalResults.toLocaleString()}
            </span>
          )}
        </div>

        <a
          href={youglishUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-primary)] hover:underline"
        >
          Open on YouGlish <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>

      <div
        ref={hostRef}
        className={
          hideEmbed
            ? 'hidden'
            : 'w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] min-h-[220px]'
        }
      />

      {status === 'empty' && (
        <p className="text-xs text-[var(--ink-muted)] py-3">
          No UK accent clips found on YouGlish for &ldquo;{word}&rdquo;.
        </p>
      )}

      {status === 'error' && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-center space-y-2">
          <p className="text-xs text-[var(--ink-secondary)]">
            YouGlish player could not load in this environment.
          </p>
          <a
            href={youglishUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-primary)] underline"
          >
            Open on YouGlish <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            aria-label="Previous YouGlish clip"
            disabled={controlsDisabled || trackNumber <= 1}
            onClick={() => widgetRef.current?.previous()}
          >
            <SkipBack className="w-3.5 h-3.5" />
            Previous
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Rewind YouGlish 5 seconds"
            disabled={controlsDisabled}
            onClick={() => widgetRef.current?.move(-5)}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            -5s
          </Button>
          <Button
            size="sm"
            variant="primary"
            aria-label={isPlaying ? 'Pause YouGlish clip' : 'Play YouGlish clip'}
            disabled={controlsDisabled}
            onClick={() => {
              if (isPlaying) widgetRef.current?.pause();
              else widgetRef.current?.play();
            }}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying ? 'Pause' : 'Play Clip'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Repeat YouGlish clip"
            disabled={controlsDisabled}
            onClick={() => widgetRef.current?.replay()}
          >
            <Repeat className="w-3.5 h-3.5" />
            Repeat
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Next YouGlish clip"
            disabled={controlsDisabled || (totalResults > 0 && trackNumber >= totalResults)}
            onClick={() => {
              autoPlayNextTrackRef.current = true;
              widgetRef.current?.next();
            }}
          >
            Next
            <SkipForward className="w-3.5 h-3.5" />
          </Button>
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="YouGlish playback speed">
          {YOUGLISH_SPEEDS.map((rate) => (
            <Button
              key={rate}
              size="sm"
              variant={Math.abs(speed - rate) < 0.01 ? 'primary' : 'ghost'}
              aria-label={`YouGlish speed ${rate}`}
              disabled={controlsDisabled}
              onClick={() => {
                setSpeed(rate);
                widgetRef.current?.setSpeed(rate);
              }}
            >
              {rate.toFixed(2).replace(/\.00$/, '.0')}×
            </Button>
          ))}
        </div>
      </div>
    </Card>
  );
}
