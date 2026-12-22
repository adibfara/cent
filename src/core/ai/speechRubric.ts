import type { ClipRubricScores, SpeechRubricScores } from '../types/entities';

export const SPEECH_RUBRIC_SCHEMA = {
  type: 'OBJECT',
  properties: {
    vowels: { type: 'INTEGER' },
    consonantsAndNonRhoticity: { type: 'INTEGER' },
    stressAndWeakForms: { type: 'INTEGER' },
    linkingAndRhythm: { type: 'INTEGER' },
    intonation: { type: 'INTEGER' },
  },
  required: [
    'vowels',
    'consonantsAndNonRhoticity',
    'stressAndWeakForms',
    'linkingAndRhythm',
    'intonation',
  ],
} as const;

export const CLIP_RUBRIC_WEIGHTS = {
  vowels: 30,
  consonantsAndNonRhoticity: 30,
  rhythmStressLinking: 25,
  intonation: 15,
} as const;

export const CLIP_RUBRIC_SCHEMA = {
  type: 'OBJECT',
  required: ['vowels', 'consonantsAndNonRhoticity', 'rhythmStressLinking', 'intonation'],
  properties: {
    vowels: { type: 'INTEGER', minimum: 0, maximum: 5 },
    consonantsAndNonRhoticity: { type: 'INTEGER', minimum: 0, maximum: 5 },
    rhythmStressLinking: { type: 'INTEGER', minimum: 0, maximum: 5 },
    intonation: { type: 'INTEGER', minimum: 0, maximum: 5 },
  },
} as const;

export function clampRubricAxis(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(20, Math.round(n)));
}

export function clampClipRubricAxis(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(5, Math.round(n)));
}

export function cleanSpeechText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : fallback;
}

export function parseSpeechRubric(raw: unknown): SpeechRubricScores {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    vowels: clampRubricAxis(obj.vowels),
    consonantsAndNonRhoticity: clampRubricAxis(obj.consonantsAndNonRhoticity),
    stressAndWeakForms: clampRubricAxis(obj.stressAndWeakForms),
    linkingAndRhythm: clampRubricAxis(obj.linkingAndRhythm),
    intonation: clampRubricAxis(obj.intonation),
  };
}

export function sumSpeechRubric(rubric: SpeechRubricScores): number {
  return (
    rubric.vowels +
    rubric.consonantsAndNonRhoticity +
    rubric.stressAndWeakForms +
    rubric.linkingAndRhythm +
    rubric.intonation
  );
}

export function parseClipRubric(raw: unknown): ClipRubricScores {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    vowels: clampClipRubricAxis(obj.vowels),
    consonantsAndNonRhoticity: clampClipRubricAxis(obj.consonantsAndNonRhoticity),
    rhythmStressLinking: clampClipRubricAxis(obj.rhythmStressLinking),
    intonation: clampClipRubricAxis(obj.intonation),
  };
}

/**
 * Normalizes both new 4-axis (0–5) clip rubrics and legacy 5-axis (0–20) records
 * stored prior to the two-pass upgrade so historical attempts render cleanly.
 */
export function normalizeClipRubric(raw: unknown): ClipRubricScores {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if ('rhythmStressLinking' in obj) {
    return parseClipRubric(obj);
  }
  const legacy = parseSpeechRubric(obj);
  return {
    vowels: clampClipRubricAxis(legacy.vowels / 4),
    consonantsAndNonRhoticity: clampClipRubricAxis(legacy.consonantsAndNonRhoticity / 4),
    rhythmStressLinking: clampClipRubricAxis(
      ((legacy.stressAndWeakForms + legacy.linkingAndRhythm) / 2) / 4,
    ),
    intonation: clampClipRubricAxis(legacy.intonation / 4),
  };
}

export function computeWeightedClipScore(rubric: ClipRubricScores): number {
  const sum =
    (clampClipRubricAxis(rubric.vowels) / 5) * CLIP_RUBRIC_WEIGHTS.vowels +
    (clampClipRubricAxis(rubric.consonantsAndNonRhoticity) / 5) *
      CLIP_RUBRIC_WEIGHTS.consonantsAndNonRhoticity +
    (clampClipRubricAxis(rubric.rhythmStressLinking) / 5) *
      CLIP_RUBRIC_WEIGHTS.rhythmStressLinking +
    (clampClipRubricAxis(rubric.intonation) / 5) * CLIP_RUBRIC_WEIGHTS.intonation;
  return Math.round(sum);
}
