import React from 'react';
import type { DictionaryIndex } from '../../core/dictionary/dictionaryService';
import {
  buildSpeechTabSegments,
  type InlineCuePlacement,
  type SpeechTabMode,
  type SpeechTabWordToken,
} from '../../core/notation/speechTab';
import type { FeatureMatches } from '../../core/types/entities';
import type { FeatureTag } from '../../core/types/taxonomy';
import { FeatureLensText } from './FeatureLensText';

interface SpeechTabTextProps {
  text: string;
  matches?: FeatureMatches;
  activeFeat: FeatureTag;
  mode: SpeechTabMode;
  dictIndex: DictionaryIndex | null;
  onWordClick?: (word: string) => void;
  className?: string;
}

function renderSliceWithCues(
  word: string,
  from: number,
  to: number,
  cues: InlineCuePlacement[],
  keyPrefix: string,
  includeEndCues: boolean,
): React.ReactNode {
  const relevantCues = cues.filter((c) =>
    includeEndCues ? c.pos >= from && c.pos <= to : c.pos >= from && c.pos < to,
  );
  if (relevantCues.length === 0) {
    return word.slice(from, to);
  }

  const points = new Set<number>([from, to]);
  for (const c of relevantCues) points.add(c.pos);
  const sorted = Array.from(points).sort((a, b) => a - b);

  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const p = sorted[i];
    const atPos = relevantCues.filter((c) => c.pos === p);
    for (let j = 0; j < atPos.length; j += 1) {
      nodes.push(
        <sup
          key={`${keyPrefix}-cue-${p}-${j}`}
          aria-hidden="true"
          data-cue={atPos[j].symbol}
          className="mono-phonetic text-[10px] font-bold text-[var(--st-cue-ink)] select-none ml-[0.5px] mr-[0.5px]"
        >
          {atPos[j].symbol}
        </sup>,
      );
    }
    if (i + 1 < sorted.length) {
      const nextP = sorted[i + 1];
      if (nextP > p) {
        nodes.push(
          <React.Fragment key={`${keyPrefix}-seg-${p}`}>
            {word.slice(p, nextP)}
          </React.Fragment>,
        );
      }
    }
  }
  return nodes;
}

function renderWordContent(token: SpeechTabWordToken, keyPrefix: string): React.ReactNode {
  const { surface, stressSpan, cues, isWeakForm } = token;

  if (isWeakForm || !stressSpan) {
    return renderSliceWithCues(surface, 0, surface.length, cues, keyPrefix, true);
  }

  const { start, end, kind } = stressSpan;
  const pillClass =
    'rounded px-0.5 bg-[var(--st-stress-bg)] text-[var(--st-stress-ink)] font-semibold';

  const endBoundaryCues = cues.filter((c) => c.pos === surface.length);

  return (
    <>
      {start > 0 && renderSliceWithCues(surface, 0, start, cues, `${keyPrefix}-pre`, false)}
      <span className={pillClass} data-stress={kind}>
        {renderSliceWithCues(
          surface,
          start,
          end,
          cues,
          `${keyPrefix}-str`,
          end === surface.length && endBoundaryCues.length === 0,
        )}
      </span>
      {end < surface.length
        ? renderSliceWithCues(surface, end, surface.length, cues, `${keyPrefix}-post`, true)
        : endBoundaryCues.map((c, j) => (
            <sup
              key={`${keyPrefix}-endcue-${j}`}
              aria-hidden="true"
              data-cue={c.symbol}
              className="mono-phonetic text-[10px] font-bold text-[var(--st-cue-ink)] select-none ml-[0.5px]"
            >
              {c.symbol}
            </sup>
          ))}
    </>
  );
}

export function SpeechTabText({
  text,
  matches = {},
  activeFeat,
  mode,
  dictIndex,
  onWordClick,
  className = '',
}: SpeechTabTextProps) {
  if (mode === 'plain') {
    return (
      <FeatureLensText
        text={text}
        matches={matches[activeFeat] ?? []}
        onWordClick={onWordClick}
        className={className}
      />
    );
  }

  const segments = buildSpeechTabSegments({
    text,
    matches,
    activeFeat,
    mode,
    dictIndex,
  });

  return (
    <p
      data-speech-tab-mode={mode}
      className={`text-base sm:text-lg leading-relaxed text-[var(--ink-primary)] ${className}`}
    >
      {segments.map((seg, idx) => {
        if (seg.kind === 'sep') {
          if (seg.isActiveMatch) {
            return (
              <mark
                key={`sep-${idx}`}
                className="bg-transparent text-inherit underline decoration-[var(--accent-primary)] decoration-2 underline-offset-4"
              >
                {seg.text}
              </mark>
            );
          }
          return <React.Fragment key={`sep-${idx}`}>{seg.text}</React.Fragment>;
        }

        const btnClass = seg.isWeakForm
          ? 'inline p-0 m-0 border-0 bg-transparent font-inherit text-[var(--ink-muted)] opacity-60 cursor-pointer hover:opacity-100 hover:underline decoration-dotted underline-offset-4 transition-opacity'
          : 'inline p-0 m-0 border-0 bg-transparent font-inherit text-inherit cursor-pointer hover:underline decoration-dotted underline-offset-4';

        const buttonNode = (
          <button
            key={`w-${idx}`}
            type="button"
            data-weak={seg.isWeakForm ? 'true' : undefined}
            onClick={() => onWordClick?.(seg.surface)}
            title={`Look up "${seg.surface}"`}
            className={btnClass}
          >
            {renderWordContent(seg, `w-${idx}`)}
          </button>
        );

        if (seg.isActiveMatch) {
          return (
            <mark
              key={`m-${idx}`}
              className="bg-transparent text-inherit underline decoration-[var(--accent-primary)] decoration-2 underline-offset-4 rounded-sm"
            >
              {buttonNode}
            </mark>
          );
        }

        return buttonNode;
      })}
    </p>
  );
}
