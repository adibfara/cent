import type { DictionaryIndex } from '../dictionary/dictionaryService';
import type {
  ClipAnalysisRecord,
  SpeechAnalysisTip,
  SpeechRubricScores,
  VideoClip,
} from '../types/entities';
import { FEATURE_META } from '../types/taxonomy';
import { extractYouTubeId } from '../../shared/media/UnifiedClipPlayer';
import { DEFAULT_GEMINI_MODEL } from './aiConfig';
import {
  encodeAudioBlobToBase64,
  GeminiAnalysisError,
  generateGeminiContent,
  GEMINI_REQUEST_TIMEOUT_MS,
  MAX_INLINE_AUDIO_BYTES,
  normalizeGeminiAudioMime,
  requireGeminiApiKey,
  type GeminiAnalysisErrorCode,
} from './geminiClient';
import {
  cleanSpeechText,
  parseSpeechRubric,
  SPEECH_RUBRIC_SCHEMA,
  sumSpeechRubric,
} from './speechRubric';

export {
  encodeAudioBlobToBase64,
  GeminiAnalysisError,
  GEMINI_REQUEST_TIMEOUT_MS,
  MAX_INLINE_AUDIO_BYTES,
  normalizeGeminiAudioMime,
};
export type { GeminiAnalysisErrorCode };

export const GEMINI_VIDEO_PADDING_SEC = 0.2;

export function canonicalizeYouTubeUrl(videoUrl: string): string {
  const ytId = extractYouTubeId(videoUrl);
  if (!ytId) {
    throw new GeminiAnalysisError(
      'UNSUPPORTED_VIDEO_URL',
      'Only public YouTube clip links can be compared with Gemini right now.',
    );
  }
  return `https://www.youtube.com/watch?v=${ytId}`;
}

/** Formats seconds into a Gemini duration offset string (e.g. 162 -> "162s", 162.5 -> "162.5s"). */
export function formatOffsetSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) {
    throw new GeminiAnalysisError(
      'INVALID_TIMESTAMPS',
      'Clip timestamps are invalid for analysis.',
    );
  }
  const rounded = Math.round(sec * 1000) / 1000;
  return `${rounded}s`;
}

export const ANALYSIS_RESPONSE_SCHEMA = {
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
          speakerDid: { type: 'STRING' },
          youDid: { type: 'STRING' },
          fix: { type: 'STRING' },
        },
        required: ['word', 'speakerDid', 'youDid', 'fix'],
      },
    },
  },
  required: ['rubric', 'verdict', 'tips'],
} as const;

export function buildSpeechComparisonPrompt(
  clip: VideoClip,
  _dictIndex?: DictionaryIndex | null,
): string {
  const transcript = clip.transcript?.trim() || '(no transcript provided)';
  const featMeta = FEATURE_META[clip.primaryFeat];
  const targetLabel = featMeta ? featMeta.label : clip.primaryFeat;

  const lines = [
    'Evaluate Attachment 2 (the user audio recording) for natural Modern RP (Southern Standard British / SSB) pronunciation, using the speaker in Attachment 1 (the YouTube video segment) strictly as a real-audio Modern RP pronunciation reference.',
    '',
    'CRITICAL — Audit the actual audio of BOTH clips before judging (never fall back on generic textbook RP rules):',
    '- First listen carefully to what the video speaker in Attachment 1 ACTUALLY produces on each word — their real vowel qualities, consonant releases, and which words they stress or articulate strongly.',
    '- Real native speakers frequently stress or use strong/full forms on words that textbooks assume are reduced (e.g. emphasised, contrastive, demonstrative, or clause-initial function words like "to", "that", "for", "of", "can", "you", "and" spoken with full vowels instead of schwa; clearly released /t/ instead of glottal /ʔ/; or un-elided consonants).',
    '- NEVER claim the video speaker reduced a word to schwa /ə/, glottalised a /t/, dropped a syllable, or linked across a pause unless you genuinely heard them do so in Attachment 1.',
    '- If the video speaker stressed a word or used a strong/full pronunciation and the user matched it, that is CORRECT — never penalise it or advise reducing/weakening it.',
    '- PAUSES CANCEL LINKING /r/: a linking or intrusive /r/ exists only where the speaker ran two words together with NO pause, breath, or phrase break between them AND you actually heard the glide. Spelling alone (an r-final word before a vowel-initial word) is never evidence of linking. If Attachment 1 paused — even briefly — between the words, there is no linking /r/ to copy, and the user pausing at the same boundary is a MATCH, not a slip. The same applies across commas and emphatic phrase breaks. (e.g. a pause after "anchor" before "is", or after "familiar" before "or", is not missing linking /r/.)',
    '- WEAK FORMS ARE PER-OCCURRENCE, AUDIO ONLY: expect a weak/reduced form (schwa /ə/, weak "a", "to", "of", "for", "that", "can", "you", "and") only where Attachment 1 audibly used it on that exact occurrence. Presenters often articulate phrase-initial or emphasised function words with a full vowel while setting up a phrase (e.g. full "a" /eɪ/ in "if a hook …") — if Attachment 1 said it full and the user matched it, that is CORRECT. If you are unsure which form Attachment 1 used, omit the tip; never default to the textbook weak form.',
    '- Presenters chunk speech for the camera: they pause mid-sentence, slow down, and articulate phrase-initial words fully. That chunking is the reference delivery in Attachment 1 — a user who paused or used a full form at the same place is matching it. Normal differences in pause length, pacing, or calmness between takes are not pronunciation slips.',
    '- Do NOT grade mimicry or performance style: ignore show-host/presenter energy, excitement, dramatic pitch swings, speaking speed, volume, voice timbre, and mic quality. A calmer, everyday tone in natural Modern RP (including other equally natural Modern RP stress/reduction choices) deserves full marks.',
    '',
    `Exact transcript: "${transcript}"`,
    `Lesson focus tag (context only — do NOT assume the video speaker applied this feature to every matching word; verify from Attachment 1 audio; in particular a linking-r tag does not mean every r-final word was linked, since many boundaries are paused and unlinked in real delivery): ${targetLabel}`,
    '',
    'Score each of the 5 criteria strictly from 0 to 20 (consistent rubric across attempts):',
    '  0-5: Major drift / clear non-SSB habit throughout.',
    '  6-10: Inconsistent; noticeable non-SSB giveaways on key words.',
    '  11-15: Mostly natural Modern RP; 1-2 minor slips.',
    '  16-20: Natural, convincing Modern RP (even with a calmer or different personal tone).',
    '',
    'Criteria:',
    '1. vowels — TRAP /a/, GOOSE fronting /ʉw/, THOUGHT-CURE /oː/, schwa /ə/ (only on genuinely unstressed syllables), KIT vs FLEECE, pre-fortis clipping.',
    '2. consonantsAndNonRhoticity — non-rhotic coda /r/ (dropped before a pause or consonant; only a linking /r/ where Attachment 1 actually ran into a following vowel with no pause), dark /ɫ/, natural /t/ realization (only expect glottal /ʔ/ where natural or actually used by the speaker — never fault a released /t/ the speaker also released), aspirated /p,t,k/, clean clusters without extra vowels.',
    '3. stressAndWeakForms — accurate lexical stress and natural strong-vs-weak contrast judged occurrence-by-occurrence against Attachment 1: a weak form is expected ONLY where the speaker audibly used one on that exact word; a strong/full form matching the speaker (stressed, demonstrative, clause/phrase-initial, or emphasised words, including typically-weak words spoken with a full vowel) scores full marks — never advise reducing it, and never fault a full vowel the speaker also used.',
    '4. linkingAndRhythm — judge each word boundary against Attachment 1: linking/intrusive /r/ and smooth joins count only where the speaker actually joined the words with no pause, breath, or phrase break. A pause/breath/comma break in either recording removes any linking-/r/ expectation at that boundary, and pausing there is not a slip. Only fault a missing link if the speaker audibly glided through that boundary and the user audibly broke it (e.g. a glottal stop) at the same place.',
    '5. intonation — plausible, natural Modern RP cadence and phrase-end contours (do NOT penalise a neutral, conversational tone vs. excited or show-host delivery).',
    '',
    'Output rules (strict — zero filler, zero cheerleading, zero fluff):',
    '- verdict: 1 short, plain-English sentence (max 18 words) naming the single biggest Modern RP giveaway or confirming it sounds natural.',
    '- Do not write "Great job", "Overall", or generic encouragement. Skip trivial style/energy differences.',
    '- tips: 0 to 4 clearly audible, highest-impact Modern RP giveaways only (ordered most noticeable first). If pronunciation already sounds natural Modern RP with no clear slips, return an empty array [] rather than inventing a textbook nitpick.',
    '  - Audit-first, then verification gate for EVERY tip: silently audit word by word before writing any tip — for every r-final + vowel boundary note pause-vs-glide in Attachment 1 and in Attachment 2, and for every function word note strong-vs-weak in both. Then verify directly from the audio that (1) Attachment 1 genuinely produced what you write in speakerDid, (2) Attachment 2 audibly differed in youDid, and (3) the user version is an actual non-SSB giveaway (not matching the speaker\'s real pause, stress, or strong/weak form at that occurrence, and not a valid Modern RP variant). For a linking-/r/ tip, (1) additionally requires no pause in Attachment 1 and an audible glide; for a weak-form tip, (1) requires Attachment 1 to have audibly weakened that exact word. If uncertain, omit the tip.',
    '  - Never write speakerDid claims you did not hear, such as "smoothly connected with a clear linking /r/", "glided directly through", or "quick unstressed schwa" — if you cannot point to that sound in Attachment 1, omit the tip.',
    '  - word: the exact word or short phrase where the accent slipped.',
    '  - speakerDid: brief plain-English note of what you literally heard the video speaker pronounce on this word (max 10 words).',
    '  - youDid: brief plain-English note of what you literally heard the user pronounce on this word (max 10 words).',
    '  - fix: one concrete physical/mouth cue to try next take (max 14 words).',
    '- If the user audio is silent, unintelligible, or a completely different sentence, score low across criteria and state that plainly in verdict.',
    '- Judge solely from the audio you actually hear; never invent differences or cite generic RP rules that contradict the video.',
  ];

  return lines.join('\n');
}

export interface GeminiRequestBody {
  contents: Array<{
    role: 'user';
    parts: Array<
      | {
          fileData: { mimeType: string; fileUri: string };
          videoMetadata: { startOffset: string; endOffset: string };
        }
      | {
          inlineData: { mimeType: string; data: string };
        }
      | { text: string }
    >;
  }>;
  generationConfig: {
    temperature: number;
    responseMimeType: 'application/json';
    responseSchema: typeof ANALYSIS_RESPONSE_SCHEMA;
  };
}

export function buildGeminiRequestBody(params: {
  clip: VideoClip;
  audioBase64: string;
  audioMimeType: string;
  dictIndex?: DictionaryIndex | null;
}): GeminiRequestBody {
  const { clip, audioBase64, audioMimeType, dictIndex = null } = params;
  const canonicalUrl = canonicalizeYouTubeUrl(clip.videoUrl);

  if (!Number.isFinite(clip.startSec) || !Number.isFinite(clip.endSec) || clip.endSec <= clip.startSec) {
    throw new GeminiAnalysisError(
      'INVALID_TIMESTAMPS',
      'Clip start/end timestamps are invalid for comparison.',
    );
  }

  return {
    contents: [
      {
        role: 'user',
        parts: [
          {
            fileData: {
              mimeType: 'video/*',
              fileUri: canonicalUrl,
            },
            videoMetadata: {
              // Add 0.2s buffer before and after lesson timestamps for cleaner clip boundaries
              startOffset: formatOffsetSec(Math.max(0, clip.startSec - GEMINI_VIDEO_PADDING_SEC)),
              endOffset: formatOffsetSec(clip.endSec + GEMINI_VIDEO_PADDING_SEC),
            },
          },
          {
            inlineData: {
              mimeType: normalizeGeminiAudioMime(audioMimeType),
              data: audioBase64,
            },
          },
          {
            text: buildSpeechComparisonPrompt(clip, dictIndex),
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: ANALYSIS_RESPONSE_SCHEMA,
    },
  };
}

export function parseGeminiAnalysisJson(rawJsonText: string): {
  overallScore: number;
  rubric: SpeechRubricScores;
  verdict: string;
  tips: SpeechAnalysisTip[];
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
  const verdict = cleanSpeechText(obj.verdict, 'Comparison complete.');

  const rawTips = Array.isArray(obj.tips) ? obj.tips : [];
  const tips: SpeechAnalysisTip[] = [];
  for (const item of rawTips.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const word = cleanSpeechText(t.word);
    const speakerDid = cleanSpeechText(t.speakerDid);
    const youDid = cleanSpeechText(t.youDid);
    const fix = cleanSpeechText(t.fix);
    if (!word && !fix) continue;
    tips.push({
      word: word || 'General',
      speakerDid,
      youDid,
      fix,
    });
  }

  return { overallScore, rubric, verdict, tips };
}

export async function analyzeRecordingWithGemini(params: {
  clip: VideoClip;
  audioBlob: Blob;
  audioMimeType: string;
  apiKey: string;
  modelId?: string;
  dictIndex?: DictionaryIndex | null;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ClipAnalysisRecord> {
  const {
    clip,
    audioBlob,
    audioMimeType,
    apiKey,
    modelId = DEFAULT_GEMINI_MODEL,
    dictIndex = null,
    signal,
    fetchImpl = fetch,
  } = params;

  const trimmedKey = requireGeminiApiKey(apiKey);
  const trimmedModel = modelId.trim() || DEFAULT_GEMINI_MODEL;

  // Validate URL & timestamps before encoding audio
  canonicalizeYouTubeUrl(clip.videoUrl);
  const audioBase64 = await encodeAudioBlobToBase64(audioBlob);
  const body = buildGeminiRequestBody({
    clip,
    audioBase64,
    audioMimeType,
    dictIndex,
  });

  const textPart = await generateGeminiContent({
    apiKey: trimmedKey,
    modelId: trimmedModel,
    body,
    signal,
    fetchImpl,
    youtubeVideo: true,
  });

  const parsed = parseGeminiAnalysisJson(textPart);
  const now = Date.now();

  return {
    id: `anl-${now}-${Math.random().toString(36).slice(2, 7)}`,
    clipId: clip.id,
    transcript: clip.transcript?.trim() ?? '',
    modelId: trimmedModel,
    overallScore: parsed.overallScore,
    rubric: parsed.rubric,
    verdict: parsed.verdict,
    tips: parsed.tips,
    createdAt: now,
  };
}
