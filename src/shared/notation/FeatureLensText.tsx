import React from 'react';
import { buildHighlightSpans } from '../../core/notation/matchHighlighter';

interface FeatureLensTextProps {
  text: string;
  matches?: string[];
  onWordClick?: (word: string) => void;
  highlightVariant?: 'stress' | 'accent';
  className?: string;
}

const WORD_TOKEN_REGEX = /[A-Za-z0-9]+(?:[’‘ʼ'-][A-Za-z0-9]+)*/g;

function renderClickableSegment(
  segment: string,
  keyPrefix: string,
  onWordClick?: (word: string) => void,
): React.ReactNode {
  if (!onWordClick) return segment;

  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  const regex = new RegExp(WORD_TOKEN_REGEX.source, 'g');
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = regex.exec(segment)) !== null) {
    const start = match.index;
    const word = match[0];
    if (start > lastIdx) {
      nodes.push(
        <React.Fragment key={`${keyPrefix}-t-${tokenIdx}`}>
          {segment.slice(lastIdx, start)}
        </React.Fragment>,
      );
    }
    nodes.push(
      <button
        key={`${keyPrefix}-w-${tokenIdx}`}
        type="button"
        onClick={() => onWordClick(word)}
        className="inline p-0 m-0 border-0 bg-transparent font-inherit text-inherit cursor-pointer hover:underline decoration-dotted underline-offset-4"
        title={`Look up "${word}"`}
      >
        {word}
      </button>,
    );
    lastIdx = start + word.length;
    tokenIdx += 1;
  }

  if (lastIdx < segment.length) {
    nodes.push(
      <React.Fragment key={`${keyPrefix}-end`}>
        {segment.slice(lastIdx)}
      </React.Fragment>,
    );
  }

  return nodes;
}

export function FeatureLensText({
  text,
  matches = [],
  onWordClick,
  highlightVariant = 'stress',
  className = '',
}: FeatureLensTextProps) {
  const spans = buildHighlightSpans(text, matches);

  const highlightClass =
    highlightVariant === 'accent'
      ? 'rounded px-1 py-0.5 bg-[var(--accent-soft)] text-[var(--accent-primary)] font-semibold'
      : 'rounded px-1 py-0.5 bg-[var(--st-stress-bg)] text-[var(--st-stress-ink)] font-semibold';

  return (
    <p className={`text-base sm:text-lg leading-relaxed text-[var(--ink-primary)] ${className}`}>
      {spans.map((span, idx) =>
        span.highlighted ? (
          <mark key={idx} className={highlightClass}>
            {renderClickableSegment(span.text, `h-${idx}`, onWordClick)}
          </mark>
        ) : (
          <React.Fragment key={idx}>
            {renderClickableSegment(span.text, `p-${idx}`, onWordClick)}
          </React.Fragment>
        ),
      )}
    </p>
  );
}
