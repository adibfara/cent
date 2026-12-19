import type {
  FreeSpeechAnalysisRecord,
  FreeSpeechAnalysisTip,
  SpeechRubricScores,
} from '../types/entities';
import { DEFAULT_GEMINI_MODEL } from './aiConfig';
import {
  buildInlineAudioPart,
  GeminiAnalysisError,
  generateGeminiContent,
  requireGeminiApiKey,
} from './geminiClient';
import {
  cleanSpeechText,
  parseSpeechRubric,
  SPEECH_RUBRIC_SCHEMA,
  sumSpeechRubric,
} from './speechRubric';

export const FREE_SPEECH_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    rubric: SPEECH_RUBRIC_SCHEMA,
    verdict: { type: 'STRING' },
    tips: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          word: { type: 'STRING' },
          youDid: { type: 'STRING' },
          fix: { type: 'STRING' },
        },
        required: ['word', 'youDid', 'fix'],
      },
    },
  },
  required: ['rubric', 'verdict', 'tips'],
} as const;

export function buildFreeSpeechAnalysisPrompt(transcript: string): string {
  const exactTranscript = transcript.trim();

  return [
    'Evaluate Attachment 1 (the user’s voice recording) for natural Modern RP (Southern Standard British / SSB) pronunciation.',
    'Score the user’s pronunciation based on natural Modern RP. The user has read the transcription below and is saying it aloud.',
    '',
    'CRITICAL — Judge from the actual audio you hear (never fall back on generic textbook RP rules):',
    '- Use the transcript only to identify the words the user intended to say. The transcript may be typed or AI-generated and may contain mistakes.',
    '- First listen carefully to what the user ACTUALLY says — their real vowel qualities, consonant releases, linking, and which words they stress or articulate strongly.',
    '- If the audio is silent, unintelligible, or clearly a different sentence from the transcript, state that plainly in the verdict and score low across criteria.',
    '- Do NOT grade performance style: ignore energy, excitement, dramatic pitch swings, speaking speed, volume, voice timbre, and mic quality. A calm, conversational, everyday Modern RP delivery deserves full marks.',
    '- Do NOT penalise valid Modern RP variants or natural strong/full forms. Real speakers often stress or use strong vowels on emphasised, contrastive, demonstrative, or clause-initial function words; only flag stress/weak forms when they sound genuinely non-SSB.',
    '',
    `Exact transcript: "${exactTranscript}"`,
    '',
    'Score each of the 5 criteria strictly from 0 to 20 (consistent rubric across attempts):',
    '  0-5: Major drift / clear non-SSB habit throughout.',
    '  6-10: Inconsistent; noticeable non-SSB giveaways on key words.',
    '  11-15: Mostly natural Modern RP; 1-2 minor slips.',
    '  16-20: Natural, convincing Modern RP (even with a calmer or different personal tone).',
    '',
    'Criteria:',
    '1. vowels — TRAP /a/, GOOSE fronting /ʉw/, THOUGHT-CURE /oː/, schwa /ə/ (only on genuinely unstressed syllables), KIT vs FLEECE, pre-fortis clipping.',
    '2. consonantsAndNonRhoticity — non-rhotic coda /r/, dark /ɫ/, natural /t/ realization (a released /t/ and a glottal /ʔ/ can both be valid where natural), aspirated /p,t,k/, clean clusters without extra vowels.',
    '3. stressAndWeakForms — accurate lexical stress and natural strong-vs-weak contrast: reduce genuinely unstressed function words where natural, while respecting strong/full vowels on stressed, demonstrative, clause-initial, or emphasised words.',
    '4. linkingAndRhythm — natural linking/intrusive /r/ (where no pause occurs), smooth word joins, natural stress-timed flow.',
    '5. intonation — plausible, natural Modern RP cadence and phrase-end contours (do NOT penalise a neutral, conversational tone).',
    '',
    'Output rules (strict — zero filler, zero cheerleading, zero fluff):',
    '- verdict: 1 short, plain-English sentence (max 18 words) naming the single biggest Modern RP giveaway or confirming it sounds natural.',
    '- Do not write "Great job", "Overall", or generic encouragement.',
    '- tips: 0 to 4 clearly audible, highest-impact Modern RP giveaways only (ordered most noticeable first). If pronunciation already sounds natural Modern RP with no clear slips, return an empty array [] rather than inventing a textbook nitpick.',
    '  - Verification gate for EVERY tip: before including a word, verify directly from the audio that the user genuinely produced what you write in youDid and that it is an actual non-SSB giveaway (not a valid Modern RP variant). If uncertain, omit the tip.',
    '  - word: the exact word or short phrase where the accent slipped.',
    '  - youDid: brief plain-English note of what you literally heard the user pronounce on this word (max 10 words).',
    '  - fix: one concrete physical/mouth cue to try next take (max 14 words).',
    '- Judge solely from the audio you actually hear; never invent differences or cite generic RP rules that contradict the recording.',
  ].join('\n');
}

export function parseFreeSpeechAnalysisJson(rawJsonText: string): {
  overallScore: number;
  rubric: SpeechRubricScores;
  verdict: string;
  tips: FreeSpeechAnalysisTip[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw new GeminiAnalysisError(
      'INVALID_RESPONSE',
      'Gemini returned unreadable JSON. Please retry.',
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new GeminiAnalysisError(
      'INVALID_RESPONSE',
      'Gemini returned an unexpected response format.',
    );
  }

  const obj = parsed as Record<string, unknown>;
  const rubric = parseSpeechRubric(obj.rubric);
  const overallScore = sumSpeechRubric(rubric);
  const verdict = cleanSpeechText(obj.verdict, 'Free Speech analysis complete.');

  const rawTips = Array.isArray(obj.tips) ? obj.tips : [];
  const tips: FreeSpeechAnalysisTip[] = [];
  for (const item of rawTips.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const word = cleanSpeechText(t.word);
    const youDid = cleanSpeechText(t.youDid);
    const fix = cleanSpeechText(t.fix);
    if (!word && !fix) continue;
    tips.push({
      word: word || 'General',
      youDid,
      fix,
    });
  }

  return { overallScore, rubric, verdict, tips };
}

export async function analyzeFreeSpeechWithGemini(params: {
  transcript: string;
  audioBlob: Blob;
  audioMimeType: string;
  apiKey: string;
  modelId?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<FreeSpeechAnalysisRecord> {
  const {
    transcript,
    audioBlob,
    audioMimeType,
    apiKey,
    modelId = DEFAULT_GEMINI_MODEL,
    signal,
    fetchImpl = fetch,
  } = params;

  const trimmedTranscript = transcript.trim();
  if (!trimmedTranscript) {
    throw new GeminiAnalysisError(
      'INVALID_TRANSCRIPT',
      'Add a transcript of what you said before analyzing.',
    );
  }

  const trimmedKey = requireGeminiApiKey(apiKey);
  const trimmedModel = modelId.trim() || DEFAULT_GEMINI_MODEL;
  const audioPart = await buildInlineAudioPart(audioBlob, audioMimeType);

  const body = {
    contents: [
      {
        role: 'user',
        parts: [audioPart, { text: buildFreeSpeechAnalysisPrompt(trimmedTranscript) }],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: FREE_SPEECH_RESPONSE_SCHEMA,
    },
  };

  const textPart = await generateGeminiContent({
    apiKey: trimmedKey,
    modelId: trimmedModel,
    body,
    signal,
    fetchImpl,
  });

  const parsed = parseFreeSpeechAnalysisJson(textPart);
  const now = Date.now();

  return {
    id: `fsa-${now}-${Math.random().toString(36).slice(2, 7)}`,
    transcript: trimmedTranscript,
    modelId: trimmedModel,
    overallScore: parsed.overallScore,
    rubric: parsed.rubric,
    verdict: parsed.verdict,
    tips: parsed.tips,
    createdAt: now,
  };
}
