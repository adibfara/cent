import { useEffect, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';

export function SpeechTabGuideButton({
  variant = 'clip',
  inGroup = false,
}: {
  variant?: 'clip' | 'free-speech';
  /** Render as a borderless segment inside a shared button group. */
  inGroup?: boolean;
} = {}) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const open = hovered || pinned;

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => () => clearCloseTimer(), []);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPinned(false);
        setHovered(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setHovered(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleMouseEnter = () => {
    clearCloseTimer();
    setHovered(true);
  };

  const handleMouseLeave = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setHovered(false);
    }, 120);
  };

  const handleToggleClick = () => {
    clearCloseTimer();
    if (pinned) {
      setPinned(false);
      setHovered(false);
    } else {
      setPinned(true);
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative inline-flex"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        type="button"
        onClick={handleToggleClick}
        aria-label="Speech Tab guide"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Guide: what each highlight means"
        className={
          inGroup
            ? `inline-flex items-center justify-center w-7 h-7 border-0 transition-colors cursor-pointer ${
                open
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]'
              }`
            : `inline-flex items-center justify-center w-6 h-6 rounded-lg border transition-colors cursor-pointer ${
                open
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
              }`
        }
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Speech Tab reading guide"
          className="absolute right-0 top-full mt-1.5 z-40 w-[290px] sm:w-[320px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 shadow-[var(--shadow-md)] text-xs text-[var(--ink-secondary)] space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-primary)]">
              Reading Guide
            </span>
            {pinned && (
              <button
                type="button"
                onClick={() => {
                  setPinned(false);
                  setHovered(false);
                }}
                aria-label="Close reading guide"
                className="inline-flex items-center justify-center w-5 h-5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Highlight & text styles */}
          <ul className="space-y-2">
            <li className="flex items-start gap-2.5">
              <span className="shrink-0 w-[68px] text-[12px] leading-snug text-[var(--ink-primary)]">
                <span className="rounded px-1 bg-[var(--st-stress-bg)] text-[var(--st-stress-ink)] font-semibold">
                  me
                </span>
                dium
              </span>
              <span className="leading-snug">
                <strong className="text-[var(--ink-primary)] font-medium">Stress</strong> — main rhythm beat (syllable or word), louder &amp; clearer.
              </span>
            </li>

            <li className="flex items-start gap-2.5">
              <span className="shrink-0 w-[68px] text-[12px] leading-snug text-[var(--ink-muted)] opacity-60">
                could
              </span>
              <span className="leading-snug">
                <strong className="text-[var(--ink-primary)] font-medium">Weak form</strong> — compressed grammar word (quick /ə/).
              </span>
            </li>

            <li className="flex items-start gap-2.5">
              <span className="shrink-0 w-[68px] text-[12px] leading-snug text-[var(--ink-primary)] underline decoration-[var(--accent-primary)] decoration-2 underline-offset-4">
                social
                <sup className="mono-phonetic text-[10px] font-bold text-[var(--st-cue-ink)] ml-[0.5px]">
                  ɫ
                </sup>
              </span>
              <span className="leading-snug">
                <strong className="text-[var(--ink-primary)] font-medium">Active lens</strong> — matches the selected Lens feature below.
              </span>
            </li>
          </ul>

          {/* Inline cue symbols */}
          <div className="border-t border-[var(--border-subtle)] pt-2.5 space-y-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              Sound Markers
            </p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
              <div className="flex items-center gap-1.5">
                <span className="mono-phonetic font-bold text-[var(--st-cue-ink)] w-3 text-center">
                  ɫ
                </span>
                <span>Dark L</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="mono-phonetic font-bold text-[var(--st-cue-ink)] w-3 text-center">
                  ʔ
                </span>
                <span>Glottal T</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="mono-phonetic font-bold text-[var(--st-cue-ink)] w-3 text-center">
                  ʰ
                </span>
                <span>Aspiration</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="mono-phonetic font-bold text-[var(--st-cue-ink)] w-3 text-center">
                  ¦
                </span>
                <span>Pre-fortis clip</span>
              </div>
            </div>
          </div>

          {/* Display modes */}
          <div className="border-t border-[var(--border-subtle)] pt-2 text-[11px] leading-snug text-[var(--ink-muted)] space-y-0.5">
            {variant === 'clip' ? (
              <>
                <p>
                  <strong className="text-[var(--ink-secondary)]">Video:</strong> actual speaker pauses, weak/strong forms &amp; features
                </p>
                <p>
                  <strong className="text-[var(--ink-secondary)]">Plain:</strong> active lens highlights only
                </p>
                <p>
                  <strong className="text-[var(--ink-secondary)]">Cues:</strong> rhythm + all sound markers
                </p>
                <p>
                  <strong className="text-[var(--ink-secondary)]">Rhythm:</strong> stress + weak forms + active lens
                </p>
              </>
            ) : (
              <>
                <p>
                  <strong className="text-[var(--ink-secondary)]">Rhythm:</strong> stress + weak forms + active lens
                </p>
                <p>
                  <strong className="text-[var(--ink-secondary)]">Full Cues:</strong> rhythm + all sound markers
                </p>
                <p>
                  <strong className="text-[var(--ink-secondary)]">Plain Lens:</strong> active lens highlights only
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
