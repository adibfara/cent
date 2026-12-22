import { getCachedClipReferenceMap, saveClipReferenceMap } from '../db/actions';
import type {
  ClipAnalysisRecord,
  ClipReferenceMapRecord,
  ClipRubricScores,
  ReferenceDeliveryMap,
  ReferenceFunctionWord,
  ReferenceLinkingBoundary,
  ReferenceNotableFeature,
  SpeechAnalysisTip,
  SpeechTipConfidence,
  SpeechTipSeverity,
  VideoClip,
} from '../types/entities';
import { extractYouTubeId } from '../../shared/media/UnifiedClipPlayer';
import {
  DEFAULT_GEMINI_EVALUATION_MODEL,
  DEFAULT_GEMINI_MODEL,
} from './aiConfig';
import {
  encodeAudioBlobToBase64,
  GeminiAnalysisError,
  generateGeminiContentWithUsage,
  GEMINI_REQUEST_TIMEOUT_MS,
  MAX_INLINE_AUDIO_BYTES,
  normalizeGeminiAudioMime,
  requireGeminiApiKey,
  type GeminiAnalysisErrorCode,
  type GeminiUsageMetadata,
} from './geminiClient';
import {
  cleanSpeechText,
  CLIP_RUBRIC_SCHEMA,
  computeWeightedClipScore,
  parseClipRubric,
} from './speechRubric';

export {
  encodeAudioBlobToBase64,
  GeminiAnalysisError,
  GEMINI_REQUEST_TIMEOUT_MS,
  MAX_INLINE_AUDIO_BYTES,
  normalizeGeminiAudioMime,
};
export type { GeminiAnalysisErrorCode, GeminiUsageMetadata };

export const GEMINI_VIDEO_PADDING_SEC = 0.2;
export const REFERENCE_MAP_PROMPT_VERSION = 'v2';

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

export interface YouTubeAudioOnlyPart {
  fileData: {
    mimeType: 'video/*';
    fileUri: string;
  };
  mediaProcessing: 'STATIC';
  videoMetadata: {
    startOffset: string;
    endOffset: string;
    contentLayers: ['AUDIO'];
  };
}

/**
 * Builds the audio-only YouTube media Part in STATIC processing mode so Gemini
 * extracts strictly the clipped audio stream (~32 tokens/sec) with zero video frames.
 */
export function buildYouTubeAudioOnlyPart(clip: VideoClip): YouTubeAudioOnlyPart {
  const canonicalUrl = canonicalizeYouTubeUrl(clip.videoUrl);

  if (
    !Number.isFinite(clip.startSec) ||
    !Number.isFinite(clip.endSec) ||
    clip.endSec <= clip.startSec
  ) {
    throw new GeminiAnalysisError(
      'INVALID_TIMESTAMPS',
      'Clip start/end timestamps are invalid for comparison.',
    );
  }

  return {
    fileData: {
      mimeType: 'video/*',
      fileUri: canonicalUrl,
    },
    mediaProcessing: 'STATIC',
    videoMetadata: {
      // Add 0.2s buffer before and after lesson timestamps for cleaner clip boundaries
      startOffset: formatOffsetSec(Math.max(0, clip.startSec - GEMINI_VIDEO_PADDING_SEC)),
      endOffset: formatOffsetSec(clip.endSec + GEMINI_VIDEO_PADDING_SEC),
      contentLayers: ['AUDIO'],
    },
  };
}

export const REFERENCE_MAP_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['annotatedTranscript', 'functionWords', 'linkingBoundaries', 'notableFeatures'],
  properties: {
    annotatedTranscript: { type: 'STRING' },
    functionWords: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['word', 'context', 'form', 'heardAs'],
        properties: {
          word: { type: 'STRING' },
          context: { type: 'STRING' },
          form: { type: 'STRING', enum: ['strong', 'weak'] },
          heardAs: { type: 'STRING' },
        },
      },
    },
    linkingBoundaries: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['pair', 'status', 'heardAs'],
        properties: {
          pair: { type: 'STRING' },
          status: { type: 'STRING', enum: ['linked', 'paused', 'broken_no_link'] },
          heardAs: { type: 'STRING' },
        },
      },
    },
    notableFeatures: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['word', 'feature', 'heardAs'],
        properties: {
          word: { type: 'STRING' },
          feature: { type: 'STRING' },
          heardAs: { type: 'STRING' },
        },
      },
    },
  },
} as const;

export const ANALYSIS_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['audit', 'scores', 'verdict', 'nailed', 'tips'],
  propertyOrdering: ['audit', 'scores', 'verdict', 'nailed', 'tips'],
  properties: {
    audit: {
      type: 'OBJECT',
      required: ['speechValid', 'notes'],
      propertyOrdering: ['speechValid', 'notes'],
      properties: {
        speechValid: { type: 'BOOLEAN' },
        notes: {
          type: 'ARRAY',
          items: { type: 'STRING' },
        },
      },
    },
    scores: CLIP_RUBRIC_SCHEMA,
    verdict: { type: 'STRING' },
    nailed: { type: 'STRING', nullable: true },
    tips: {
      type: 'ARRAY',
      maxItems: 4,
      items: {
        type: 'OBJECT',
        required: ['word', 'speakerDid', 'youDid', 'fix', 'severity', 'confidence'],
        propertyOrdering: ['word', 'speakerDid', 'youDid', 'fix', 'severity', 'confidence'],
        properties: {
          word: { type: 'STRING' },
          speakerDid: { type: 'STRING' },
          youDid: { type: 'STRING' },
          fix: { type: 'STRING' },
          severity: { type: 'STRING', enum: ['major', 'minor'] },
          confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
        },
      },
    },
  },
} as const;

export function buildReferenceMapPrompt(transcript: string): string {
  const cleanTranscript = transcript.trim() || '(no transcript provided)';

  return [
    'You are a phonetician documenting the exact spoken delivery of the native Modern RP (Southern Standard British / SSB) speaker in the audio track of the attached YouTube clip.',
    '',
    'Listen directly to the actual audio track of the attached YouTube clip (NOT any auto-generated timestamped transcript text that may appear alongside it). Ignore background music, game audio, or sound effects — focus strictly on the speaker\'s voice.',
    '',
    `Exact transcript: "${cleanTranscript}"`,
    '',
    'Produce an objective Reference Delivery Map of what the speaker ACTUALLY produced in the audio (never assume textbook RP rules if the speaker spoke differently):',
    '',
    '1. annotatedTranscript:',
    '   Copy the exact transcript and insert " | " wherever the speaker audibly pauses, takes a breath, or makes a distinct phrase break.',
    '',
    '2. functionWords:',
    '   List every function word occurrence in the transcript (e.g. a, an, the, to, of, for, that, can, you, and, at, from, as, but, or, was, were, have, has, had, some, them, it, in, on) in order.',
    '   For each occurrence, record:',
    '   - word: the function word',
    '   - context: 2-4 surrounding words to disambiguate repeated words',
    '   - form: "strong" if spoken with a full/stressed vowel, or "weak" if audibly reduced (e.g. schwa /ə/ or clipped)',
    '   - heardAs: short phonetic + plain-English note of what you literally heard (e.g. "full /eɪ/ (\'ay\')" or "reduced /tə/ (\'tuh\')")',
    '',
    '3. linkingBoundaries:',
    '   List every word boundary in the transcript where an r-final word is followed by a vowel-initial word, or where an intrusive /r/ could occur between two vowels.',
    '   For each boundary, record:',
    '   - pair: the two words (e.g. "anchor is")',
    '   - status:',
    '     - "linked" ONLY if there is ZERO pause/breath between the words AND you genuinely hear an /r/ glide connecting them.',
    '     - "paused" if there is any audible pause, breath, or phrase break between them.',
    '     - "broken_no_link" if there is no long pause, yet the speaker did not glide an /r/ (e.g. used a glottal onset).',
    '   - heardAs: short plain-English note of the transition you heard.',
    '',
    '4. notableFeatures:',
    '   List 2 to 5 of the clearest, most audible Modern RP pronunciations the speaker hits in this clip (focus on high-impact markers such as GOAT /əʊ/, TRAP /a/, GOOSE fronting /ʉw/, LOT /ɒ/ vs THOUGHT /ɔː/, BATH/START /ɑː/, r-less NURSE /ɜː/, non-rhotic coda /r/, released vs glottal /t/, or dark/vocalized coda /l/).',
    '   For each item, record:',
    '   - word: exact word',
    '   - feature: short feature name (e.g. "GOAT vowel", "non-rhotic coda", "released /t/")',
    '   - heardAs: short phonetic + plain-English note of what you literally heard.',
    '',
    'Only document sounds you actually hear in the attached YouTube clip\'s audio. Never invent linking /r/ or weak forms from spelling alone.',
  ].join('\n');
}

export function buildSpeechComparisonPrompt(
  clip: VideoClip,
  referenceMap: ReferenceDeliveryMap,
): string {
  const transcript = clip.transcript?.trim() || '(no transcript provided)';

  return [
    'Evaluate Attachment 2 (the user\'s recording) for natural Modern RP (Southern Standard British / SSB) pronunciation, using Attachment 1 (the native reference audio) and its verified Reference Delivery Map below as ground truth.',
    '',
    'Ignore background music/SFX in Attachment 1 and mic quality, volume, room reverb, speaking speed, or calmer/less theatrical delivery in Attachment 2. Do NOT grade presenter energy or mimicry.',
    '',
    `Exact transcript: "${transcript}"`,
    '',
    'Verified Reference Delivery Map for Attachment 1:',
    JSON.stringify(referenceMap, null, 2),
    '',
    'Decision Rule — apply this to EVERY word and boundary in Attachment 2:',
    '1. Matches Attachment 1 / Reference Delivery Map -> PASS (even if it breaks textbook RP rules, e.g. a full/stressed function word, a released /t/, or a pause with no linking /r/).',
    '2. Differs from Attachment 1, but is still a natural Modern RP realization (e.g. a calmer cadence, slightly different pause placement, or valid dark /ɫ/ vs vocalized /l/) -> PASS (ignore).',
    '3. Differs from Attachment 1 AND produces a clearly audible non-Modern RP giveaway -> FLAG as a tip.',
    '',
    'Special Boundary & Weak-Form Constraints:',
    '- Pauses cancel linking /r/: ONLY flag a missing linking /r/ if the Reference Delivery Map marks that boundary as "linked" AND the user ran the words together with an audible non-SSB break (e.g. hard glottal stop). If either speaker paused, it is a PASS.',
    '- Weak forms are strictly per-occurrence: ONLY flag an overly strong function word if the Reference Delivery Map marks that exact occurrence as "weak" AND the user\'s version sounds noticeably unnatural/non-SSB.',
    '',
    'Phonetic Criteria (score each as an integer from 0 to 5):',
    '  0: Silent, unintelligible, or completely different sentence.',
    '  1: Major non-Modern RP habits throughout.',
    '  2: Frequent non-Modern RP giveaways on key words.',
    '  3: Recognizably Modern RP, with noticeable slips that break the illusion.',
    '  4: Mostly natural Modern RP; 1-2 subtle slips.',
    '  5: Natural, convincing Modern RP (even with a calmer or everyday tone).',
    '',
    'Criteria Definitions:',
    '1. vowels — GOAT /əʊ/ (central unrounded onset, not American /oʊ/ or flat /oː/), TRAP /a/, GOOSE fronting /ʉw/, LOT /ɒ/ vs THOUGHT /ɔː/, BATH/START /ɑː/, r-less NURSE /ɜː/, KIT vs FLEECE, and schwa /ə/ only on genuinely unstressed syllables.',
    '2. consonantsAndNonRhoticity — non-rhotic coda /r/ (dropped before consonants/pauses), avoiding American alveolar flap-T /ɾ/ (e.g. "better", "water" sounding like "d"), natural /t/ (never fault a released /t/ the speaker also released), dark /ɫ/ or vocalized /l/ in coda (flag clear/light /l/ in coda), aspirated /p,t,k/, clean consonant clusters.',
    '3. rhythmStressLinking — lexical stress, strong-vs-weak contrast, and word joins judged strictly by the Decision Rule against the Reference Delivery Map.',
    '4. intonation — natural, plausible Modern RP phrase contours and cadence (never penalize calm or neutral conversational delivery).',
    '',
    'Output Rules (strict — zero filler, zero cheerleading, zero generic praise):',
    '- First complete the `audit` object by checking Attachment 2 against Attachment 1 and the Reference Delivery Map before assigning `scores` or `tips`.',
    '- If Attachment 2 is silent, unintelligible, or a completely different sentence: set `audit.speechValid = false`, score 0 across all criteria, return `tips: []`, `nailed: null`, and state the problem plainly in `verdict`.',
    '- Tip-Score Consistency:',
    '  - If no `confidence: "high"` tips exist (and speech is valid), every criterion must score 4 or 5.',
    '  - Any criterion scoring 3 or below must have at least one `confidence: "high"` tip justifying the deduction.',
    '- `verdict`: 1 short plain-English sentence (max 18 words) naming the single biggest Modern RP giveaway or stating that it sounds natural. Never write "Great job", "Overall", or generic encouragement.',
    '- `nailed`: optional 1 short concrete phonetic detail the user executed well (max 10 words, e.g. "Clean non-rhotic ending on \'player\'"), or null if speech is invalid. No cheerleading.',
    '- `tips`: 0 to 4 audible Modern RP giveaways only (most noticeable first). Return [] rather than inventing nitpicks.',
    '  - `word`: exact word or short phrase where the accent slipped.',
    '  - `speakerDid`: concrete phonetic + plain-English note of what Attachment 1 literally produced (max 12 words, e.g. "Dropped /r/ cleanly: \'bet-uh\'").',
    '  - `youDid`: concrete phonetic + plain-English note of what Attachment 2 literally produced (max 12 words, e.g. "Curled tongue into American /r/: \'bet-er\'").',
    '  - `fix`: one concrete physical articulator cue (tongue, lips, jaw) to try next take (max 14 words; never vague advice like "sound more British").',
    '  - `severity`: "major" (clearly breaks Modern RP) or "minor" (subtle polish).',
    '  - `confidence`: "high" (unmistakably audible in both clips), "medium" (likely, slightly ambiguous), or "low" (uncertain). Be honest — put uncertain items in "medium" or "low" rather than forcing "high".',
  ].join('\n');
}

export interface ReferenceMapRequestBody {
  contents: Array<{
    role: 'user';
    parts: Array<YouTubeAudioOnlyPart | { text: string }>;
  }>;
  generationConfig: {
    temperature: number;
    responseMimeType: 'application/json';
    responseSchema: typeof REFERENCE_MAP_RESPONSE_SCHEMA;
  };
}

export function buildReferenceMapRequestBody(clip: VideoClip): ReferenceMapRequestBody {
  return {
    contents: [
      {
        role: 'user',
        parts: [
          buildYouTubeAudioOnlyPart(clip),
          { text: buildReferenceMapPrompt(clip.transcript ?? '') },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: REFERENCE_MAP_RESPONSE_SCHEMA,
    },
  };
}

export interface GeminiRequestBody {
  contents: Array<{
    role: 'user';
    parts: Array<
      | YouTubeAudioOnlyPart
      | { inlineData: { mimeType: string; data: string } }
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
  referenceMap: ReferenceDeliveryMap;
  audioBase64: string;
  audioMimeType: string;
}): GeminiRequestBody {
  const { clip, referenceMap, audioBase64, audioMimeType } = params;

  return {
    contents: [
      {
        role: 'user',
        parts: [
          buildYouTubeAudioOnlyPart(clip),
          {
            inlineData: {
              mimeType: normalizeGeminiAudioMime(audioMimeType),
              data: audioBase64,
            },
          },
          {
            text: buildSpeechComparisonPrompt(clip, referenceMap),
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

export function parseReferenceDeliveryMapJson(rawJsonText: string): ReferenceDeliveryMap {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw new GeminiAnalysisError(
      'INVALID_RESPONSE',
      'Gemini returned unreadable Reference Delivery Map JSON. Please retry.',
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new GeminiAnalysisError(
      'INVALID_RESPONSE',
      'Gemini returned an unexpected Reference Delivery Map format.',
    );
  }

  const obj = parsed as Record<string, unknown>;
  const annotatedTranscript = cleanSpeechText(obj.annotatedTranscript);

  const functionWords: ReferenceFunctionWord[] = [];
  if (Array.isArray(obj.functionWords)) {
    for (const item of obj.functionWords) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const word = cleanSpeechText(entry.word);
      const context = cleanSpeechText(entry.context);
      const form = entry.form === 'strong' ? 'strong' : entry.form === 'weak' ? 'weak' : null;
      const heardAs = cleanSpeechText(entry.heardAs);
      if (!word || !form) continue;
      functionWords.push({ word, context, form, heardAs });
    }
  }

  const linkingBoundaries: ReferenceLinkingBoundary[] = [];
  if (Array.isArray(obj.linkingBoundaries)) {
    for (const item of obj.linkingBoundaries) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const pair = cleanSpeechText(entry.pair);
      const status =
        entry.status === 'linked' ||
        entry.status === 'paused' ||
        entry.status === 'broken_no_link'
          ? entry.status
          : null;
      const heardAs = cleanSpeechText(entry.heardAs);
      if (!pair || !status) continue;
      linkingBoundaries.push({ pair, status, heardAs });
    }
  }

  const notableFeatures: ReferenceNotableFeature[] = [];
  if (Array.isArray(obj.notableFeatures)) {
    for (const item of obj.notableFeatures) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const word = cleanSpeechText(entry.word);
      const feature = cleanSpeechText(entry.feature);
      const heardAs = cleanSpeechText(entry.heardAs);
      if (!word || !feature) continue;
      notableFeatures.push({ word, feature, heardAs });
    }
  }

  return {
    annotatedTranscript,
    functionWords,
    linkingBoundaries,
    notableFeatures,
  };
}

export interface SpeechEvaluationAudit {
  speechValid: boolean;
  notes: string[];
}

export interface ParsedGeminiAnalysis {
  audit: SpeechEvaluationAudit;
  overallScore: number;
  rubric: ClipRubricScores;
  verdict: string;
  nailed: string | null;
  tips: SpeechAnalysisTip[];
}

export function parseGeminiAnalysisJson(rawJsonText: string): ParsedGeminiAnalysis {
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

  const rawAudit =
    obj.audit && typeof obj.audit === 'object' ? (obj.audit as Record<string, unknown>) : null;
  const audit: SpeechEvaluationAudit = {
    speechValid: typeof rawAudit?.speechValid === 'boolean' ? rawAudit.speechValid : true,
    notes: Array.isArray(rawAudit?.notes)
      ? rawAudit.notes.map((n) => cleanSpeechText(n)).filter(Boolean)
      : [],
  };

  const verdict = cleanSpeechText(obj.verdict, 'Comparison complete.');

  if (!audit.speechValid) {
    return {
      audit,
      overallScore: 0,
      rubric: {
        vowels: 0,
        consonantsAndNonRhoticity: 0,
        rhythmStressLinking: 0,
        intonation: 0,
      },
      verdict,
      nailed: null,
      tips: [],
    };
  }

  const rubric = parseClipRubric(obj.scores);
  const overallScore = computeWeightedClipScore(rubric);
  const nailedRaw = typeof obj.nailed === 'string' ? cleanSpeechText(obj.nailed) : '';
  const nailed = nailedRaw || null;

  const rawTips = Array.isArray(obj.tips) ? obj.tips : [];
  const parsedTips: SpeechAnalysisTip[] = [];
  for (const item of rawTips) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const word = cleanSpeechText(t.word);
    const speakerDid = cleanSpeechText(t.speakerDid);
    const youDid = cleanSpeechText(t.youDid);
    const fix = cleanSpeechText(t.fix);
    if (!word && !fix) continue;
    const severity: SpeechTipSeverity = t.severity === 'major' ? 'major' : 'minor';
    const confidence: SpeechTipConfidence =
      t.confidence === 'high' || t.confidence === 'low' ? t.confidence : 'medium';
    parsedTips.push({
      word: word || 'General',
      speakerDid,
      youDid,
      fix,
      severity,
      confidence,
    });
  }

  // Sort major tips before minor (preserving relative order within each severity), cap at 4
  parsedTips.sort(
    (a, b) => (a.severity === 'major' ? 0 : 1) - (b.severity === 'major' ? 0 : 1),
  );
  const tips = parsedTips.slice(0, 4);

  return { audit, overallScore, rubric, verdict, nailed, tips };
}

export interface ReferenceMapCacheStore {
  get(clipId: string, promptVersion: string): Promise<ClipReferenceMapRecord | undefined>;
  put(record: ClipReferenceMapRecord): Promise<void>;
}

const defaultReferenceMapStore: ReferenceMapCacheStore = {
  get: getCachedClipReferenceMap,
  put: saveClipReferenceMap,
};

function logUsageMetadata(
  passLabel: 'Pass 1 (Reference Map)' | 'Pass 2 (Evaluation)',
  clip: VideoClip,
  usageMetadata: GeminiUsageMetadata | undefined,
): void {
  if (!usageMetadata) return;
  const clipDurationSec = Math.round((clip.endSec - clip.startSec + GEMINI_VIDEO_PADDING_SEC * 2) * 10) / 10;
  console.info(`[geminiSpeechAnalyzer] ${passLabel} usageMetadata`, {
    clipId: clip.id,
    clipDurationSec,
    promptTokenCount: usageMetadata.promptTokenCount,
    candidatesTokenCount: usageMetadata.candidatesTokenCount,
    totalTokenCount: usageMetadata.totalTokenCount,
    promptTokensDetails: usageMetadata.promptTokensDetails,
  });
}

const REF_MAP_REFUSAL_RE = /^\s*(?:no audio|audio unavailable|cannot hear|unable to hear|no spoken audio)/i;

/**
 * Detects when Gemini intermittently fails to attend to the YouTube clip's audio
 * track and writes a refusal message into `annotatedTranscript` with empty lists.
 */
export function isReferenceMapRefusal(map: ReferenceDeliveryMap): boolean {
  const emptyLists =
    map.functionWords.length === 0 &&
    map.linkingBoundaries.length === 0 &&
    map.notableFeatures.length === 0;
  return emptyLists && REF_MAP_REFUSAL_RE.test(map.annotatedTranscript);
}

export async function getOrCreateReferenceDeliveryMap(params: {
  clip: VideoClip;
  apiKey: string;
  modelId?: string;
  promptVersion?: string;
  forceRefresh?: boolean;
  referenceMapStore?: ReferenceMapCacheStore;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  referenceMap: ReferenceDeliveryMap;
  fromCache: boolean;
  usageMetadata?: GeminiUsageMetadata;
}> {
  const {
    clip,
    apiKey,
    modelId = DEFAULT_GEMINI_MODEL,
    promptVersion = REFERENCE_MAP_PROMPT_VERSION,
    forceRefresh = false,
    referenceMapStore = defaultReferenceMapStore,
    signal,
    fetchImpl = fetch,
  } = params;

  const trimmedTranscript = clip.transcript?.trim() ?? '';
  if (!forceRefresh) {
    const cached = await referenceMapStore.get(clip.id, promptVersion);
    if (
      cached &&
      cached.referenceMap &&
      !isReferenceMapRefusal(cached.referenceMap) &&
      (!cached.transcript || cached.transcript === trimmedTranscript)
    ) {
      return {
        referenceMap: cached.referenceMap,
        fromCache: true,
      };
    }
  }

  const trimmedKey = requireGeminiApiKey(apiKey);
  const trimmedModel = modelId.trim() || DEFAULT_GEMINI_MODEL;
  const body = buildReferenceMapRequestBody(clip);

  // Retry once if Gemini intermittently reports audio unavailable for a YouTube clip
  let lastUsage: GeminiUsageMetadata | undefined;
  let referenceMap: ReferenceDeliveryMap | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await generateGeminiContentWithUsage({
      apiKey: trimmedKey,
      modelId: trimmedModel,
      body,
      signal,
      fetchImpl,
      youtubeVideo: true,
    });

    logUsageMetadata('Pass 1 (Reference Map)', clip, response.usageMetadata);
    lastUsage = response.usageMetadata;

    const parsed = parseReferenceDeliveryMapJson(response.text);
    if (!isReferenceMapRefusal(parsed)) {
      referenceMap = parsed;
      break;
    }
  }

  if (!referenceMap) {
    throw new GeminiAnalysisError(
      'INVALID_RESPONSE',
      'Gemini could not read the audio track for this YouTube clip. Please retry.',
    );
  }

  const now = Date.now();

  // Upsert on (clipId, promptVersion) to handle concurrent requests gracefully
  await referenceMapStore.put({
    clipId: clip.id,
    promptVersion,
    transcript: trimmedTranscript,
    modelId: trimmedModel,
    referenceMap,
    createdAt: now,
    updatedAt: now,
  });

  return {
    referenceMap,
    fromCache: false,
    usageMetadata: lastUsage,
  };
}

export async function analyzeRecordingWithGemini(params: {
  clip: VideoClip;
  audioBlob: Blob;
  audioMimeType: string;
  apiKey: string;
  /** Model used for Pass 1 (Reference Delivery Map from the clip audio). */
  modelId?: string;
  /** Model used for Pass 2 (evaluating the user's recording against the reference). */
  evaluationModelId?: string;
  promptVersion?: string;
  referenceMapStore?: ReferenceMapCacheStore;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ClipAnalysisRecord> {
  const {
    clip,
    audioBlob,
    audioMimeType,
    apiKey,
    modelId = DEFAULT_GEMINI_MODEL,
    evaluationModelId = DEFAULT_GEMINI_EVALUATION_MODEL,
    promptVersion = REFERENCE_MAP_PROMPT_VERSION,
    referenceMapStore = defaultReferenceMapStore,
    signal,
    fetchImpl = fetch,
  } = params;

  const trimmedKey = requireGeminiApiKey(apiKey);
  const trimmedModel = modelId.trim() || DEFAULT_GEMINI_MODEL;
  const trimmedEvaluationModel =
    evaluationModelId.trim() || DEFAULT_GEMINI_EVALUATION_MODEL;

  // Validate URL, timestamps, and user audio before calling Gemini
  buildYouTubeAudioOnlyPart(clip);
  const audioBase64 = await encodeAudioBlobToBase64(audioBlob);

  // Pass 1: Lazy-cached Reference Delivery Map for this (clipId, promptVersion)
  const { referenceMap } = await getOrCreateReferenceDeliveryMap({
    clip,
    apiKey: trimmedKey,
    modelId: trimmedModel,
    promptVersion,
    referenceMapStore,
    signal,
    fetchImpl,
  });

  // Pass 2: Hybrid evaluation comparing user audio against reference audio + verified map
  const body = buildGeminiRequestBody({
    clip,
    referenceMap,
    audioBase64,
    audioMimeType,
  });

  const response = await generateGeminiContentWithUsage({
    apiKey: trimmedKey,
    modelId: trimmedEvaluationModel,
    body,
    signal,
    fetchImpl,
    youtubeVideo: true,
  });

  logUsageMetadata('Pass 2 (Evaluation)', clip, response.usageMetadata);

  const parsed = parseGeminiAnalysisJson(response.text);

  if (parsed.audit.notes.length > 0 || !parsed.audit.speechValid) {
    console.debug('[geminiSpeechAnalyzer] Pass 2 audit', {
      clipId: clip.id,
      audit: parsed.audit,
    });
  }

  const now = Date.now();

  // Strip internal `audit` from the persisted/UI ClipAnalysisRecord
  return {
    id: `anl-${now}-${Math.random().toString(36).slice(2, 7)}`,
    clipId: clip.id,
    transcript: clip.transcript?.trim() ?? '',
    modelId: trimmedEvaluationModel,
    overallScore: parsed.overallScore,
    rubric: parsed.rubric,
    verdict: parsed.verdict,
    nailed: parsed.nailed,
    tips: parsed.tips,
    createdAt: now,
  };
}
