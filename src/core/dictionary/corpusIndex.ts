import { getAllTranscriptSegments } from '../transcripts/transcriptLoader';
import type { ResolvedSegment } from '../transcripts/types';
import { normalizeWordKey } from './dictionaryService';

const WORD_EXTRACT_REGEX = /[A-Za-z0-9]+(?:[’‘ʼ'-][A-Za-z0-9]+)*/g;

export interface CorpusIndex {
  counts: Map<string, number>;
  segmentsByWord: Map<string, ResolvedSegment[]>;
  allSegments: ResolvedSegment[];
}

let cachedCorpus: CorpusIndex | null = null;

function tokenizeWords(text: string): string[] {
  const matches = text.match(WORD_EXTRACT_REGEX);
  if (!matches) return [];
  const out: string[] = [];
  for (const m of matches) {
    const key = normalizeWordKey(m);
    if (key) out.push(key);
  }
  return out;
}

export function getCorpusIndex(): CorpusIndex {
  if (cachedCorpus) return cachedCorpus;

  const allSegments = getAllTranscriptSegments();
  const counts = new Map<string, number>();
  const segmentsByWord = new Map<string, ResolvedSegment[]>();

  for (const seg of allSegments) {
    const uniqueWords = new Set(tokenizeWords(seg.text));
    for (const word of uniqueWords) {
      counts.set(word, (counts.get(word) ?? 0) + 1);
      const list = segmentsByWord.get(word);
      if (list) {
        list.push(seg);
      } else {
        segmentsByWord.set(word, [seg]);
      }
    }
  }

  cachedCorpus = { counts, segmentsByWord, allSegments };
  return cachedCorpus;
}

export function getCorpusWordCount(rawWord: string): number {
  const key = normalizeWordKey(rawWord);
  if (!key) return 0;
  return getCorpusIndex().counts.get(key) ?? 0;
}

function buildInflectionCandidates(base: string): string[] {
  if (base.length < 2) return [];
  const candidates = new Set<string>([
    `${base}s`,
    `${base}es`,
    `${base}ed`,
    `${base}d`,
    `${base}ing`,
    `${base}er`,
    `${base}est`,
    `${base}ly`,
  ]);
  if (base.endsWith('y') && base.length > 2) {
    const stem = base.slice(0, -1);
    candidates.add(`${stem}ies`);
    candidates.add(`${stem}ied`);
    candidates.add(`${stem}ier`);
    candidates.add(`${stem}iest`);
  }
  if (base.endsWith('e') && base.length > 2) {
    const stem = base.slice(0, -1);
    candidates.add(`${stem}ing`);
    candidates.add(`${stem}ed`);
    candidates.add(`${stem}er`);
  }
  candidates.delete(base);
  return Array.from(candidates);
}

export interface SpokenExamplesResult {
  exact: ResolvedSegment[];
  inflections: Array<{ form: string; segment: ResolvedSegment }>;
}

export function findSpokenExamples(rawWord: string): SpokenExamplesResult {
  const key = normalizeWordKey(rawWord);
  if (!key) return { exact: [], inflections: [] };

  const index = getCorpusIndex();
  const exact = index.segmentsByWord.get(key) ?? [];
  const exactIds = new Set(exact.map((s) => s.id));

  const inflections: Array<{ form: string; segment: ResolvedSegment }> = [];
  const seenInflectionIds = new Set<string>();

  for (const form of buildInflectionCandidates(key)) {
    const segs = index.segmentsByWord.get(form);
    if (!segs) continue;
    for (const seg of segs) {
      if (exactIds.has(seg.id) || seenInflectionIds.has(seg.id)) continue;
      seenInflectionIds.add(seg.id);
      inflections.push({ form, segment: seg });
    }
  }

  return { exact, inflections };
}
