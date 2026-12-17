export interface HighlightSpan {
  text: string;
  highlighted: boolean;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function targetToPattern(target: string): string | null {
  const trimmed = target.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/\s+/).map((part) =>
    escapeRegExp(part).replace(/['’‘ʼ]/g, "['’‘ʼ]"),
  );
  return parts.join('\\s+');
}

export function buildHighlightSpans(text: string, targets: string[]): HighlightSpan[] {
  if (!text) return [];
  const uniqueTargets = Array.from(
    new Set(targets.map((t) => t.trim()).filter(Boolean)),
  ).sort((a, b) => b.length - a.length);

  if (uniqueTargets.length === 0) {
    return [{ text, highlighted: false }];
  }

  const occupied = new Uint8Array(text.length);
  const ranges: Array<{ start: number; end: number }> = [];

  for (const target of uniqueTargets) {
    const pattern = targetToPattern(target);
    if (!pattern) continue;
    const regex = new RegExp(
      `(?<![A-Za-z0-9'’‘ʼ-])(?:${pattern})(?![A-Za-z0-9'’‘ʼ-])`,
      'gi',
    );
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (end <= start) continue;

      let overlaps = false;
      for (let i = start; i < end; i += 1) {
        if (occupied[i] === 1) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        for (let i = start; i < end; i += 1) {
          occupied[i] = 1;
        }
        ranges.push({ start, end });
      }
    }
  }

  if (ranges.length === 0) {
    return [{ text, highlighted: false }];
  }

  ranges.sort((a, b) => a.start - b.start);

  const spans: HighlightSpan[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) {
      spans.push({ text: text.slice(cursor, range.start), highlighted: false });
    }
    spans.push({ text: text.slice(range.start, range.end), highlighted: true });
    cursor = range.end;
  }
  if (cursor < text.length) {
    spans.push({ text: text.slice(cursor), highlighted: false });
  }

  return spans;
}
