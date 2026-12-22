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
      className: 'bg-[var(--accent-soft)] text-[var(--accent-feature)]',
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
    className: 'bg-[var(--accent-warm-soft)] text-[var(--accent-strong)]',
  };
}

export function VideoDeliveryMapView({
  referenceMap,
  fallbackTranscript,
  onWordClick,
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

  // Render annotatedTranscript with visual pause dots, weak/strong function-word styling,
  // notable-feature dotted underlines, and clickable words for IPA lookup.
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
            className="t-pause select-none"
          >
            ···
          </span>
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

        const classNames = [
          'inline p-0 m-0 border-0 bg-transparent font-inherit cursor-pointer hover:opacity-80 transition-opacity',
        ];

        if (matchedFw?.form === 'weak') {
          classNames.push('t-weak');
        } else if (matchedFw?.form === 'strong') {
          classNames.push('t-strong');
        } else {
          classNames.push('text-inherit');
        }

        if (matchedFeatures && matchedFeatures.length > 0) {
          classNames.push('t-feature');
        }

        nodes.push(
          <button
            key={`w-${partIdx}-${wordIdx}`}
            type="button"
            data-video-form={matchedFw?.form}
            data-video-feature={matchedFeatures ? 'true' : undefined}
            onClick={() => onWordClick?.(word)}
            title={tooltipParts.join(' · ')}
            className={classNames.join(' ')}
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
    <div className="flex flex-col gap-[18px]" data-video-delivery-map="true">
      {/* Hero annotated transcript + legend bar */}
      <div className="transcript-hero">
        <p className="transcript-text">{renderedTranscript}</p>

        <div className="transcript-legend-bar">
          <div className="flex items-center gap-[14px] flex-wrap">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-0 border-b-2 border-dotted border-[var(--accent-feature)]"
                aria-hidden="true"
              />
              Speaker feature
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-0 border-b-2 border-[var(--accent-strong)]"
                aria-hidden="true"
              />
              Strong form
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-[7px] h-[7px] rounded-full bg-[var(--ink-weak)] opacity-70"
                aria-hidden="true"
              />
              Weak form
            </span>
          </div>
        </div>

        {errorMessage && (
          <p role="alert" className="mt-2 text-[11px] text-[var(--rate-slipped)] leading-snug">
            {errorMessage}
          </p>
        )}
      </div>

      {/* Always-visible linguistic sections (weak list removed from default view) */}
      <div className="flex flex-col gap-[18px] pt-1.5">
        {/* Notable Modern RP features */}
        {referenceMap.notableFeatures.length > 0 && (
          <div className="flex flex-col gap-2 pt-[14px] border-t border-[var(--border-subtle)]">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-muted)]">
              Speaker Features
            </div>
            <ul className="flex flex-col gap-1.5 text-[13px] leading-[1.5] text-[var(--ink-secondary)]">
              {referenceMap.notableFeatures.map((item, idx) => (
                <li
                  key={`${item.word}-${item.feature}-${idx}`}
                  className="flex items-baseline flex-wrap gap-1.5"
                >
                  <button
                    type="button"
                    onClick={() => onWordClick?.(item.word)}
                    className="font-semibold text-[var(--accent-feature)] hover:underline cursor-pointer"
                  >
                    {item.word}
                  </button>{' '}
                  <span className="font-semibold text-[var(--ink-primary)]">
                    ({item.feature})
                  </span>
                  {item.heardAs && <span>— {item.heardAs}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Linking /r/ boundaries */}
        {referenceMap.linkingBoundaries.length > 0 && (
          <div className="flex flex-col gap-2 pt-[14px] border-t border-[var(--border-subtle)]">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-muted)]">
              Linking Boundaries
            </div>
            <ul className="flex flex-col gap-1.5 text-[13px] leading-[1.5] text-[var(--ink-secondary)]">
              {referenceMap.linkingBoundaries.map((boundary, idx) => {
                const badge = getBoundaryBadge(boundary.status);
                return (
                  <li
                    key={`${boundary.pair}-${idx}`}
                    className="flex items-baseline flex-wrap gap-1.5"
                  >
                    <span
                      className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.05em] leading-[1.2] ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                    <strong className="font-semibold text-[var(--ink-primary)]">
                      {boundary.pair}
                    </strong>
                    {boundary.heardAs && <span>— {boundary.heardAs}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Strong function words (weak list hidden by default; All notes reveals everything) */}
        {referenceMap.functionWords.length > 0 && (
          <div className="flex flex-col gap-2 pt-[14px] border-t border-[var(--border-subtle)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                Strong Function Words ({strongFunctionWords.length})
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
              strongFunctionWords.length > 0 && (
                <ul className="flex flex-col gap-1.5 text-[13px] leading-[1.5] text-[var(--ink-secondary)]">
                  {strongFunctionWords.map((fw, idx) => (
                    <li
                      key={`strong-${fw.word}-${idx}`}
                      className="flex items-baseline flex-wrap gap-1.5"
                    >
                      <span className="inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.05em] leading-[1.2] bg-[var(--accent-strong-soft)] text-[var(--accent-strong)]">
                        Strong
                      </span>
                      <strong className="font-semibold text-[var(--ink-primary)]">
                        {fw.word}
                      </strong>
                      {fw.context && <span>({fw.context})</span>}
                      {fw.heardAs && <span>— {fw.heardAs}</span>}
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <ul className="flex flex-col gap-1.5 text-[13px] leading-[1.5] text-[var(--ink-secondary)]">
                {referenceMap.functionWords.map((fw, idx) => (
                  <li
                    key={`fw-${fw.word}-${idx}`}
                    className="flex items-baseline flex-wrap gap-1.5"
                  >
                    <span
                      className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.05em] leading-[1.2] ${
                        fw.form === 'strong'
                          ? 'bg-[var(--accent-strong-soft)] text-[var(--accent-strong)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
                      }`}
                    >
                      {fw.form}
                    </span>
                    <strong className="font-semibold text-[var(--ink-primary)]">
                      {fw.word}
                    </strong>
                    {fw.context && <span>({fw.context})</span>}
                    {fw.heardAs && <span>— {fw.heardAs}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
