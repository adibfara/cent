import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type {
  ReferenceDeliveryMap,
  ReferenceFunctionWord,
  ReferenceLinkingBoundary,
  ReferenceNotableFeature,
} from '../../core/types/entities';

interface VideoDeliveryMapViewProps {
  referenceMap: ReferenceDeliveryMap;
  fallbackTranscript: string;
  onWordClick?: (word: string) => void;
  footerAction?: React.ReactNode;
  errorMessage?: string | null;
}

const WORD_REGEX = /[A-Za-z0-9]+(?:[’‘ʼ'-][A-Za-z0-9]+)*/g;

function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/[’‘ʼ]/g, "'");
}

function getBoundaryBadge(status: ReferenceLinkingBoundary['status']): {
  label: string;
  className: string;
} {
  if (status === 'linked') {
    return {
      label: 'Linked /r/',
      className: 'bg-[var(--rate-clean-soft)] text-[var(--rate-clean)]',
    };
  }
  if (status === 'paused') {
    return {
      label: 'Paused',
      className: 'bg-[var(--bg-subtle)] text-[var(--ink-muted)]',
    };
  }
  return {
    label: 'No link',
    className: 'bg-[var(--rate-shaky-soft)] text-[var(--rate-shaky)]',
  };
}

export function VideoDeliveryMapView({
  referenceMap,
  fallbackTranscript,
  onWordClick,
  footerAction,
  errorMessage,
}: VideoDeliveryMapViewProps) {
  const [showAllFunctionWords, setShowAllFunctionWords] = useState(false);

  const annotatedText = referenceMap.annotatedTranscript.trim() || fallbackTranscript;

  const notableByWord = useMemo(() => {
    const map = new Map<string, ReferenceNotableFeature[]>();
    for (const feat of referenceMap.notableFeatures) {
      const key = normalizeWord(feat.word);
      const list = map.get(key) ?? [];
      list.push(feat);
      map.set(key, list);
    }
    return map;
  }, [referenceMap.notableFeatures]);

  const strongFunctionWords = useMemo(
    () => referenceMap.functionWords.filter((fw) => fw.form === 'strong'),
    [referenceMap.functionWords],
  );
  const weakFunctionWords = useMemo(
    () => referenceMap.functionWords.filter((fw) => fw.form === 'weak'),
    [referenceMap.functionWords],
  );

  // Render annotatedTranscript with visual pause bars, weak/strong function-word styling,
  // notable-feature underlines, and clickable words for IPA lookup.
  const renderedTranscript = useMemo(() => {
    const parts = annotatedText.split(/(\s*\|\s*)/);
    let fwCursor = 0;

    return parts.map((chunk, partIdx) => {
      if (/^\s*\|\s*$/.test(chunk)) {
        return (
          <span
            key={`pause-${partIdx}`}
            data-video-pause="true"
            role="separator"
            aria-label="pause"
            title="Speaker pause / phrase break"
            className="inline-block w-5 mx-1.5 border-b-2 border-dotted border-[var(--border-strong)] align-middle select-none"
          />
        );
      }

      const nodes: React.ReactNode[] = [];
      let lastIdx = 0;
      WORD_REGEX.lastIndex = 0;
      let match: RegExpExecArray | null;
      let wordIdx = 0;

      while ((match = WORD_REGEX.exec(chunk)) !== null) {
        const word = match[0];
        const start = match.index;
        if (start > lastIdx) {
          nodes.push(
            <React.Fragment key={`sep-${partIdx}-${wordIdx}`}>
              {chunk.slice(lastIdx, start)}
            </React.Fragment>,
          );
        }

        const norm = normalizeWord(word);

        // Match next function word occurrence in order (with small lookahead for robustness)
        let matchedFw: ReferenceFunctionWord | null = null;
        for (
          let look = fwCursor;
          look < Math.min(fwCursor + 3, referenceMap.functionWords.length);
          look += 1
        ) {
          if (normalizeWord(referenceMap.functionWords[look].word) === norm) {
            matchedFw = referenceMap.functionWords[look];
            fwCursor = look + 1;
            break;
          }
        }

        const matchedFeatures = notableByWord.get(norm);
        const tooltipParts: string[] = [];
        if (matchedFw) {
          tooltipParts.push(`${matchedFw.form === 'strong' ? 'Strong' : 'Weak'}: ${matchedFw.heardAs}`);
        }
        if (matchedFeatures) {
          for (const f of matchedFeatures) {
            tooltipParts.push(`${f.feature}: ${f.heardAs}`);
          }
        }
        if (tooltipParts.length === 0) {
          tooltipParts.push(`Look up "${word}"`);
        }

        let styleClass =
          'inline p-0 m-0 border-0 bg-transparent font-inherit cursor-pointer hover:underline decoration-dotted underline-offset-4';

        if (matchedFw?.form === 'weak') {
          styleClass += ' text-[var(--ink-muted)] opacity-65 hover:opacity-100 transition-opacity';
        } else if (matchedFw?.form === 'strong') {
          styleClass +=
            ' rounded px-1 bg-[var(--st-stress-bg)] text-[var(--st-stress-ink)] font-semibold';
        } else {
          styleClass += ' text-inherit';
        }

        if (matchedFeatures && matchedFeatures.length > 0) {
          styleClass +=
            ' underline decoration-[var(--accent-primary)] decoration-2 underline-offset-4';
        }

        nodes.push(
          <button
            key={`w-${partIdx}-${wordIdx}`}
            type="button"
            data-video-form={matchedFw?.form}
            data-video-feature={matchedFeatures ? 'true' : undefined}
            onClick={() => onWordClick?.(word)}
            title={tooltipParts.join(' · ')}
            className={styleClass}
          >
            {word}
          </button>,
        );

        lastIdx = start + word.length;
        wordIdx += 1;
      }

      if (lastIdx < chunk.length) {
        nodes.push(
          <React.Fragment key={`tail-${partIdx}`}>{chunk.slice(lastIdx)}</React.Fragment>,
        );
      }

      return <React.Fragment key={`part-${partIdx}`}>{nodes}</React.Fragment>;
    });
  }, [annotatedText, referenceMap.functionWords, notableByWord, onWordClick]);

  return (
    <div className="space-y-3" data-video-delivery-map="true">
      {/* Annotated transcript showing speaker pauses, weak/strong function words, and notable features */}
      <div className="space-y-1">
        <p className="text-base sm:text-lg leading-relaxed text-[var(--ink-primary)]">
          {renderedTranscript}
        </p>
        {errorMessage && (
          <p role="alert" className="text-[11px] text-[var(--rate-slipped)] leading-snug">
            {errorMessage}
          </p>
        )}
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-[var(--ink-muted)]">
            Actual speaker delivery · hover for notes, click any word for IPA
          </p>
          {footerAction}
        </div>
      </div>

      {/* Notable Modern RP features */}
      {referenceMap.notableFeatures.length > 0 && (
        <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Speaker Features
          </div>
          <ul className="space-y-1">
            {referenceMap.notableFeatures.map((item, idx) => (
              <li
                key={`${item.word}-${item.feature}-${idx}`}
                className="text-[11px] leading-snug text-[var(--ink-secondary)]"
              >
                <button
                  type="button"
                  onClick={() => onWordClick?.(item.word)}
                  className="font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  {item.word}
                </button>{' '}
                <span className="font-medium text-[var(--ink-primary)]">({item.feature})</span>
                {item.heardAs && (
                  <span className="text-[var(--ink-muted)]"> — {item.heardAs}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Linking /r/ boundaries */}
      {referenceMap.linkingBoundaries.length > 0 && (
        <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Linking Boundaries
          </div>
          <ul className="space-y-1">
            {referenceMap.linkingBoundaries.map((boundary, idx) => {
              const badge = getBoundaryBadge(boundary.status);
              return (
                <li
                  key={`${boundary.pair}-${idx}`}
                  className="text-[11px] leading-snug text-[var(--ink-secondary)]"
                >
                  <span
                    className={`inline-block rounded px-1 py-px text-[9px] font-semibold uppercase tracking-wide mr-1.5 align-middle ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                  <strong className="text-[var(--ink-primary)]">{boundary.pair}</strong>
                  {boundary.heardAs && (
                    <span className="text-[var(--ink-muted)]"> — {boundary.heardAs}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Function words summary (strong highlighted + weak chips + expandable full notes) */}
      {referenceMap.functionWords.length > 0 && (
        <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              Function Words ({strongFunctionWords.length} strong · {weakFunctionWords.length} weak)
            </span>
            <button
              type="button"
              onClick={() => setShowAllFunctionWords((v) => !v)}
              className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              {showAllFunctionWords ? (
                <>
                  Hide notes <ChevronUp className="w-3 h-3" />
                </>
              ) : (
                <>
                  All notes <ChevronDown className="w-3 h-3" />
                </>
              )}
            </button>
          </div>

          {!showAllFunctionWords ? (
            <div className="space-y-1">
              {strongFunctionWords.length > 0 && (
                <ul className="space-y-0.5">
                  {strongFunctionWords.map((fw, idx) => (
                    <li
                      key={`strong-${fw.word}-${idx}`}
                      className="text-[11px] leading-snug text-[var(--ink-secondary)]"
                    >
                      <span className="inline-block rounded px-1 py-px text-[9px] font-semibold uppercase tracking-wide bg-[var(--st-stress-bg)] text-[var(--st-stress-ink)] mr-1.5 align-middle">
                        Strong
                      </span>
                      <strong className="text-[var(--ink-primary)]">{fw.word}</strong>
                      {fw.context && (
                        <span className="text-[var(--ink-muted)]"> ({fw.context})</span>
                      )}
                      {fw.heardAs && (
                        <span className="text-[var(--ink-muted)]"> — {fw.heardAs}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {weakFunctionWords.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-[var(--ink-muted)] mr-0.5">Weak:</span>
                  {weakFunctionWords.map((fw, idx) => (
                    <span
                      key={`weak-chip-${fw.word}-${idx}`}
                      title={`${fw.context ? `"${fw.context}" — ` : ''}${fw.heardAs}`}
                      className="rounded px-1.5 py-0.5 text-[10px] bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                    >
                      {fw.word}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <ul className="space-y-0.5">
              {referenceMap.functionWords.map((fw, idx) => (
                <li
                  key={`fw-${fw.word}-${idx}`}
                  className="text-[11px] leading-snug text-[var(--ink-secondary)]"
                >
                  <span
                    className={`inline-block rounded px-1 py-px text-[9px] font-semibold uppercase tracking-wide mr-1.5 align-middle ${
                      fw.form === 'strong'
                        ? 'bg-[var(--st-stress-bg)] text-[var(--st-stress-ink)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
                    }`}
                  >
                    {fw.form}
                  </span>
                  <strong className="text-[var(--ink-primary)]">{fw.word}</strong>
                  {fw.context && (
                    <span className="text-[var(--ink-muted)]"> ({fw.context})</span>
                  )}
                  {fw.heardAs && (
                    <span className="text-[var(--ink-muted)]"> — {fw.heardAs}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
