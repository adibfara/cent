import { BritishIpaDictionary } from './ipa-dictionary.ts';
import { deriveTriggerWords, detectPhoneticFeatures } from './phonetic-rules.ts';
import {
  ROUND_ROBIN_FEATURE_ORDER,
  type DetectionResult,
  type DeterministicFeature,
  type OutputChapter,
  type OutputClip,
  type OutputSegment,
  type OutputTranscriptFile,
  type RawTranscriptFile,
  type WordToken,
} from './types.ts';

const SKIPPABLE_CHAPTER_REGEX = /intro|outro|sponsor|\bad\b|patreon|merch|plush|credits/i;
const BRACKETED_CUE_REGEX =
  /\[[^\]]+\]|\((?:laughter|laughing|laughs?|music|applause|cheering|clapping|sighs?|chuckles?|coughing|inaudible|crosstalk|beeps?|sfx|sound\s*effects?)\)|[♫♪]/i;
const SENTENCE_END_REGEX = /[.?!]["'”’)\]]*$/;
const CAPITALIZED_START_REGEX = /^["'“‘(\[]*[A-Z]/;

const TWO_MATCH_PREFERRED_FEATURES = new Set<DeterministicFeature>([
  'trap-a',
  'goose-front',
  'thought-cure',
  'weak-forms',
]);

export interface CandidateClip {
  startSegIdx: number;
  endSegIdx: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  chapter: string;
  text: string;
  isCleanBoundary: boolean;
  tokens: WordToken[];
  detection: DetectionResult;
}

export interface ProcessTranscriptResult {
  output: OutputTranscriptFile;
  unknownWordCounts: Map<string, number>;
  candidateCount: number;
  usedFallbackMerging: boolean;
}

export function buildOutputSegments(raw: RawTranscriptFile): OutputSegment[] {
  const src = raw.transcription ?? [];
  return src.map((seg, idx) => {
    const startSec = Number(seg.startSec) || 0;
    let endSec: number;
    if (idx < src.length - 1) {
      const nextStart = Number(src[idx + 1].startSec) || startSec + 1;
      endSec = Math.max(startSec + 1, nextStart);
    } else {
      endSec = startSec + 6;
    }
    return {
      startSec,
      endSec,
      text: seg.text,
    };
  });
}

export function buildOutputChapters(raw: RawTranscriptFile): OutputChapter[] {
  const chapters = (raw.chapters ?? []).map((c) => ({
    title: c.title,
    startSec: Number(c.startSec) || 0,
  }));
  chapters.sort((a, b) => a.startSec - b.startSec);
  return chapters;
}

export function resolveChapterTitle(
  startSec: number,
  chapters: readonly OutputChapter[],
): string {
  let latest = '';
  for (const ch of chapters) {
    if (ch.startSec <= startSec) {
      latest = ch.title;
    } else {
      break;
    }
  }
  return latest;
}

function normalizeClipText(rawText: string): string {
  return rawText.replace(/\s+/g, ' ').trim();
}

function hasThreeConsecutiveRepeatedWords(tokens: readonly WordToken[]): boolean {
  for (let i = 0; i <= tokens.length - 3; i++) {
    const a = tokens[i].normalized;
    if (!a) continue;
    if (a === tokens[i + 1].normalized && a === tokens[i + 2].normalized) {
      return true;
    }
  }
  return false;
}

function digitsAndSymbolsRatio(text: string): number {
  const nonSpace = text.replace(/\s+/g, '');
  if (nonSpace.length === 0) return 1;
  let count = 0;
  for (const ch of nonSpace) {
    // Count digits and non-letter symbols (excluding normal prose punctuation)
    if (/[0-9]/.test(ch) || !/[a-zA-Z'’‘.,?!;:\-"“”()]/.test(ch)) {
      count++;
    }
  }
  return count / nonSpace.length;
}

export function isNoisyCandidate(
  candidate: CandidateClip,
  applyChapterSkipFilter: boolean,
): boolean {
  const { durationSec, chapter, text, tokens, detection } = candidate;

  // Duration under 3s or over 14s
  if (durationSec < 3 || durationSec > 14) return true;

  // Word count under 5 or over 26
  const wordCount = tokens.length;
  if (wordCount < 5 || wordCount > 26) return true;

  // Skippable chapter (ignored if video has no non-skipped chapters)
  if (applyChapterSkipFilter && chapter && SKIPPABLE_CHAPTER_REGEX.test(chapter)) {
    return true;
  }

  // Bracketed / sound cues
  if (BRACKETED_CUE_REGEX.test(text)) return true;

  // 3+ consecutive repeated words ("Hi. Hi. Hi.", "Magnets. Magnets. Magnets.")
  if (hasThreeConsecutiveRepeatedWords(tokens)) return true;

  // Over 25% digits/symbols
  if (digitsAndSymbolsRatio(text) > 0.25) return true;

  // Over 30% out-of-dictionary tokens
  if (
    detection.totalWordCount > 0 &&
    detection.unknownWords.length / detection.totalWordCount > 0.3
  ) {
    return true;
  }

  return false;
}

function generateCandidates(
  segments: readonly OutputSegment[],
  chapters: readonly OutputChapter[],
  dict: BritishIpaDictionary,
  applyChapterSkipFilter: boolean,
  mode: 'clean' | 'fallback',
): CandidateClip[] {
  const chapterStarts = new Set<number>(chapters.map((c) => c.startSec));
  const segChapters = segments.map((s) => resolveChapterTitle(s.startSec, chapters));
  const isChapterStartSeg = (i: number): boolean =>
    chapterStarts.has(segments[i].startSec) || (i > 0 && segChapters[i] !== segChapters[i - 1]);

  const candidates: CandidateClip[] = [];
  const seenSpan = new Set<string>();

  for (let i = 0; i < segments.length; i++) {
    const startText = normalizeClipText(segments[i].text);
    if (!startText) continue;

    if (mode === 'clean') {
      const startsClean =
        i === 0 ||
        isChapterStartSeg(i) ||
        SENTENCE_END_REGEX.test(normalizeClipText(segments[i - 1].text));
      if (!startsClean) continue;
    } else {
      if (!CAPITALIZED_START_REGEX.test(startText)) continue;
    }

    const startSec = segments[i].startSec;
    const chapter = segChapters[i];
    const parts: string[] = [];

    for (let j = i; j < segments.length; j++) {
      // Do not merge across chapter boundaries
      if (j > i && isChapterStartSeg(j)) break;

      const endSec = segments[j].endSec;
      const durationSec = endSec - startSec;
      const maxDuration = mode === 'clean' ? 14 : 12;
      if (durationSec > maxDuration) break;

      parts.push(segments[j].text.trim());
      const segText = normalizeClipText(segments[j].text);
      const endsSentence = SENTENCE_END_REGEX.test(segText);

      if (mode === 'clean') {
        if (endsSentence) {
          if (durationSec >= 3) {
            const spanKey = `${startSec}_${endSec}`;
            if (!seenSpan.has(spanKey)) {
              const text = normalizeClipText(parts.join(' '));
              const { tokens, detection } = detectPhoneticFeatures(text, dict);
              const cand: CandidateClip = {
                startSegIdx: i,
                endSegIdx: j,
                startSec,
                endSec,
                durationSec,
                chapter,
                text,
                isCleanBoundary: true,
                tokens,
                detection,
              };
              if (!isNoisyCandidate(cand, applyChapterSkipFilter)) {
                seenSpan.add(spanKey);
                candidates.push(cand);
              }
            }
            break;
          }
          // If duration < 3s, keep accumulating to merge with the following sentence up to 14s
        }
      } else {
        // Fallback for continuous unpunctuated captions: keep duration in 4..12s
        if (durationSec >= 4 && durationSec <= 12) {
          const spanKey = `${startSec}_${endSec}`;
          if (!seenSpan.has(spanKey)) {
            const text = normalizeClipText(parts.join(' '));
            const { tokens, detection } = detectPhoneticFeatures(text, dict);
            const cand: CandidateClip = {
              startSegIdx: i,
              endSegIdx: j,
              startSec,
              endSec,
              durationSec,
              chapter,
              text,
              isCleanBoundary: endsSentence,
              tokens,
              detection,
            };
            if (!isNoisyCandidate(cand, applyChapterSkipFilter)) {
              seenSpan.add(spanKey);
              candidates.push(cand);
            }
          }
          if (durationSec >= 7 || endsSentence) break;
        }
      }
    }
  }

  return candidates;
}

export function computeTargetClipCount(videoDurationSec: number): {
  min: number;
  target: number;
  max: number;
} {
  const mins = videoDurationSec / 60;
  if (videoDurationSec > 900) {
    // > 15 min: 20-30 clips
    const target = Math.min(30, Math.max(20, Math.round(mins * 0.95)));
    return { min: 20, target, max: 30 };
  }
  if (videoDurationSec >= 300) {
    // 5-15 min: 10-18 clips
    const target = Math.min(18, Math.max(10, Math.round(mins * 1.35)));
    return { min: 10, target, max: 18 };
  }
  // < 5 min: 5-10 clips
  const target = Math.min(10, Math.max(5, Math.round(mins * 2.2)));
  return { min: 5, target, max: 10 };
}

function scoreCandidateForFeature(
  cand: CandidateClip,
  feat: DeterministicFeature,
): number {
  const featMatches = cand.detection.matches[feat] ?? [];
  const matchCount = featMatches.length;
  if (matchCount === 0) return -Infinity;

  let score = 0;

  // 1. Feature match strength (strong preference for 2+ matches; dense clusters bonus)
  score += Math.min(matchCount, 5) * 14;
  if (matchCount >= 2) score += 16;
  if (matchCount >= 3) score += 8;

  if (feat === 'clusters') {
    const denseCount = cand.detection.denseClusterWords.length;
    score += Math.min(denseCount, 4) * 18;
    if (denseCount === 0) {
      // Simple sp-/st-/sk- only: penalize relative to dense 3-consonant/coda clusters
      score -= 12;
    }
  }

  // 2. Ideal duration (5-9 seconds)
  if (cand.durationSec >= 5 && cand.durationSec <= 9) {
    score += 18;
  } else if (cand.durationSec >= 4 && cand.durationSec <= 11) {
    score += 10;
  } else {
    score += 2;
  }

  // 3. Clean sentence boundaries
  if (cand.isCleanBoundary) score += 12;
  if (CAPITALIZED_START_REGEX.test(cand.text) && SENTENCE_END_REGEX.test(cand.text)) {
    score += 6;
  }

  // 4. Zero unknown words
  const unknownCount = cand.detection.unknownWords.length;
  if (unknownCount === 0) {
    score += 14;
  } else {
    score -= unknownCount * 6;
  }

  // 5. Ideal word count (8-20 words reads smoothly in one breath)
  const wc = cand.tokens.length;
  if (wc >= 8 && wc <= 20) score += 6;

  return score;
}

function violatesSpacing(
  cand: CandidateClip,
  selected: readonly { cand: CandidateClip; feat: DeterministicFeature }[],
  minGapSec: number,
): boolean {
  for (const s of selected) {
    // Enforce zero overlap AND minGapSec between [startSec, endSec] ranges
    if (cand.startSec < s.cand.endSec + minGapSec && s.cand.startSec < cand.endSec + minGapSec) {
      return true;
    }
  }
  return false;
}

export function selectBalancedClips(
  candidates: readonly CandidateClip[],
  videoId: string,
  videoDurationSec: number,
): OutputClip[] {
  if (candidates.length === 0) return [];

  const { target } = computeTargetClipCount(videoDurationSec);
  const minGapSec = videoDurationSec > 900 ? 20 : 0;

  // Precompute whether each 2-match-preferred feature has ANY 2+ match candidate in the whole video
  const minMatchesRequired = new Map<DeterministicFeature, number>();
  for (const feat of ROUND_ROBIN_FEATURE_ORDER) {
    if (TWO_MATCH_PREFERRED_FEATURES.has(feat)) {
      const hasTwoPlus = candidates.some((c) => (c.detection.matches[feat]?.length ?? 0) >= 2);
      minMatchesRequired.set(feat, hasTwoPlus ? 2 : 1);
    } else {
      minMatchesRequired.set(feat, 1);
    }
  }

  // Pre-sort qualifying candidates per feature (score desc, startSec asc, endSec asc)
  const rankedByFeat = new Map<
    DeterministicFeature,
    { cand: CandidateClip; score: number }[]
  >();
  for (const feat of ROUND_ROBIN_FEATURE_ORDER) {
    const req = minMatchesRequired.get(feat) ?? 1;
    const qualifying = candidates
      .filter((c) => (c.detection.matches[feat]?.length ?? 0) >= req)
      .map((c) => ({ cand: c, score: scoreCandidateForFeature(c, feat) }))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (a.cand.startSec !== b.cand.startSec) return a.cand.startSec - b.cand.startSec;
        return a.cand.endSec - b.cand.endSec;
      });
    rankedByFeat.set(feat, qualifying);
  }

  const selected: { cand: CandidateClip; feat: DeterministicFeature }[] = [];

  // Round-robin selection across all 10 features from rarest to most common
  while (selected.length < target) {
    let addedInPass = false;

    for (const feat of ROUND_ROBIN_FEATURE_ORDER) {
      if (selected.length >= target) break;

      const ranked = rankedByFeat.get(feat) ?? [];
      let bestPick: CandidateClip | null = null;
      let bestAdjustedScore = -Infinity;

      // Pick highest-scoring valid candidate, with a gentle temporal spread preference
      // so clips sample across the entire video rather than clustering in one region.
      for (const item of ranked) {
        if (violatesSpacing(item.cand, selected, minGapSec)) continue;

        let spreadBonus = 0;
        if (selected.length > 0 && videoDurationSec > 0) {
          let nearestDist = Infinity;
          for (const s of selected) {
            const d = Math.abs(item.cand.startSec - s.cand.startSec);
            if (d < nearestDist) nearestDist = d;
          }
          // Small tie-breaking spread boost (up to +5 pts) so high-quality clips still win
          spreadBonus = Math.min(5, (nearestDist / (videoDurationSec / Math.max(target, 1))) * 2.5);
        }

        const totalScore = item.score + spreadBonus;
        if (
          totalScore > bestAdjustedScore ||
          (totalScore === bestAdjustedScore &&
            bestPick &&
            item.cand.startSec < bestPick.startSec)
        ) {
          bestAdjustedScore = totalScore;
          bestPick = item.cand;
        }
      }

      if (bestPick) {
        selected.push({ cand: bestPick, feat });
        addedInPass = true;
      }
    }

    if (!addedInPass) break;
  }

  // Sort final clips by startSec ascending
  selected.sort((a, b) => a.cand.startSec - b.cand.startSec);

  return selected.map(({ cand, feat }) => ({
    id: `${videoId}_${cand.startSec}_${cand.endSec}`,
    startSec: cand.startSec,
    endSec: cand.endSec,
    chapter: cand.chapter,
    text: cand.text,
    primaryFeat: feat,
    matches: cand.detection.matches,
    triggerWords: deriveTriggerWords(feat, cand.tokens, cand.detection),
  }));
}

export function processTranscript(
  raw: RawTranscriptFile,
  dict: BritishIpaDictionary,
): ProcessTranscriptResult {
  const segments = buildOutputSegments(raw);
  const chapters = buildOutputChapters(raw);
  const speaker = raw.name ?? raw.speaker ?? '';

  // Count unknown words across all segments for run summary
  const unknownWordCounts = new Map<string, number>();
  for (const seg of segments) {
    const { detection } = detectPhoneticFeatures(seg.text, dict);
    for (const w of detection.unknownWords) {
      unknownWordCounts.set(w, (unknownWordCounts.get(w) ?? 0) + 1);
    }
  }

  // Determine whether chapter skip filter should be active
  // (Ignore filter if the video has no non-skipped chapters)
  const hasNonSkippedChapter =
    chapters.length > 0 && chapters.some((c) => !SKIPPABLE_CHAPTER_REGEX.test(c.title));
  const applyChapterSkipFilter = hasNonSkippedChapter;

  let candidates = generateCandidates(segments, chapters, dict, applyChapterSkipFilter, 'clean');
  let usedFallbackMerging = false;

  if (candidates.length < 10) {
    const fallbackCandidates = generateCandidates(
      segments,
      chapters,
      dict,
      applyChapterSkipFilter,
      'fallback',
    );
    // Combine clean + fallback without duplicating identical spans
    const seen = new Set(candidates.map((c) => `${c.startSec}_${c.endSec}`));
    for (const fc of fallbackCandidates) {
      const k = `${fc.startSec}_${fc.endSec}`;
      if (!seen.has(k)) {
        seen.add(k);
        candidates.push(fc);
      }
    }
    usedFallbackMerging = true;
  }

  const videoDurationSec =
    segments.length > 0 ? segments[segments.length - 1].endSec : 0;

  const clips = selectBalancedClips(candidates, raw.videoId, videoDurationSec);

  const output: OutputTranscriptFile = {
    schemaVersion: 1,
    videoId: raw.videoId,
    youtubeUrl: raw.youtubeUrl,
    speaker,
    chapters,
    clips,
    segments,
  };

  return {
    output,
    unknownWordCounts,
    candidateCount: candidates.length,
    usedFallbackMerging,
  };
}
