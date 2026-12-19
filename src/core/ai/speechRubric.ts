import type { SpeechRubricScores } from '../types/entities';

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

export function clampRubricAxis(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(20, Math.round(n)));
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
