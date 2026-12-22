import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANALYSIS_RESPONSE_SCHEMA,
  analyzeRecordingWithGemini,
  buildGeminiRequestBody,
  buildReferenceMapPrompt,
  buildReferenceMapRequestBody,
  buildSpeechComparisonPrompt,
  buildYouTubeAudioOnlyPart,
  canonicalizeYouTubeUrl,
  formatOffsetSec,
  GeminiAnalysisError,
  getOrCreateReferenceDeliveryMap,
  isReferenceMapRefusal,
  normalizeGeminiAudioMime,
  parseGeminiAnalysisJson,
  parseReferenceDeliveryMapJson,
  REFERENCE_MAP_PROMPT_VERSION,
  REFERENCE_MAP_RESPONSE_SCHEMA,
} from '../core/ai/geminiSpeechAnalyzer';
import { computeWeightedClipScore, normalizeClipRubric } from '../core/ai/speechRubric';
import { saveClipTranscriptOverride } from '../core/db/actions';
import { db } from '../core/db/database';
import { createInitialSrs } from '../core/srs/scheduler';
import type { ReferenceDeliveryMap, VideoClip } from '../core/types/entities';

function makeClip(overrides: Partial<VideoClip> = {}): VideoClip {
  return {
    id: '0m60QbT85Tc_162_169',
    source: 'transcript',
    videoUrl: 'https://www.youtube.com/watch?v=0m60QbT85Tc&t=10s',
    videoId: '0m60QbT85Tc',
    startSec: 162,
    endSec: 169,
    speaker: 'Mark',
    transcript: 'We could move a game into a different medium.',
    primaryFeat: 'dark-l',
    matches: { 'weak-forms': ['could', 'a'], 'dark-l': ['world'] },
    srs: createInitialSrs(0),
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function makeReferenceMap(overrides: Partial<ReferenceDeliveryMap> = {}): ReferenceDeliveryMap {
  return {
    annotatedTranscript: 'We could move a game | into a different medium.',
    functionWords: [
      { word: 'could', context: 'We could move', form: 'weak', heardAs: 'reduced /kəd/' },
      { word: 'a', context: 'move a game', form: 'weak', heardAs: 'reduced /ə/' },
    ],
    linkingBoundaries: [
      { pair: 'move a', status: 'paused', heardAs: 'brief breath before a' },
    ],
    notableFeatures: [
      { word: 'move', feature: 'GOOSE fronting', heardAs: 'fronted /mʉwv/' },
      { word: 'different', feature: 'released /t/', heardAs: 'crisp final /t/' },
    ],
    ...overrides,
  };
}

function makeJsonResponse(payload: unknown, usageMetadata?: Record<string, unknown>) {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              { text: 'internal reasoning...', thought: true },
              { text: JSON.stringify(payload) },
            ],
          },
        },
      ],
      ...(usageMetadata ? { usageMetadata } : {}),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('geminiSpeechAnalyzer (two-pass cached Modern RP evaluator)', () => {
  it('canonicalizes YouTube URLs and strips query timestamps like &t=10s', () => {
    expect(canonicalizeYouTubeUrl('https://www.youtube.com/watch?v=0m60QbT85Tc&t=10s')).toBe(
      'https://www.youtube.com/watch?v=0m60QbT85Tc',
    );
    expect(canonicalizeYouTubeUrl('https://youtu.be/abc123XYZ?si=foo')).toBe(
      'https://www.youtube.com/watch?v=abc123XYZ',
    );
    expect(() => canonicalizeYouTubeUrl('https://example.com/clip.mp4')).toThrowError(
      GeminiAnalysisError,
    );
  });

  it('formats unpadded offset seconds and normalizes audio MIME types', () => {
    expect(formatOffsetSec(162)).toBe('162s');
    expect(formatOffsetSec(162.5)).toBe('162.5s');
    expect(formatOffsetSec(0)).toBe('0s');
    expect(() => formatOffsetSec(-1)).toThrowError(GeminiAnalysisError);

    expect(normalizeGeminiAudioMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeGeminiAudioMime('audio/mp4')).toBe('audio/mp4');
    expect(normalizeGeminiAudioMime('audio/ogg;codecs=opus')).toBe('audio/ogg');
    expect(normalizeGeminiAudioMime('audio/x-m4a')).toBe('audio/m4a');
  });

  it('builds STATIC audio-only YouTube parts with 0.2s padding for both Pass 1 and Pass 2', () => {
    const clip = makeClip({ startSec: 162, endSec: 169 });
    const ytPart = buildYouTubeAudioOnlyPart(clip);

    expect(ytPart).toEqual({
      fileData: {
        mimeType: 'video/*',
        fileUri: 'https://www.youtube.com/watch?v=0m60QbT85Tc',
      },
      mediaProcessing: 'STATIC',
      videoMetadata: {
        startOffset: '161.8s',
        endOffset: '169.2s',
        contentLayers: ['AUDIO'],
      },
    });

    // Clamps startOffset at 0s when clip starts near 0
    const earlyPart = buildYouTubeAudioOnlyPart(makeClip({ startSec: 0.1, endSec: 3 }));
    expect(earlyPart.videoMetadata).toEqual({
      startOffset: '0s',
      endOffset: '3.2s',
      contentLayers: ['AUDIO'],
    });

    // Pass 1 body: Attachment 1 (audio-only YouTube) + prompt
    const pass1Body = buildReferenceMapRequestBody(clip);
    expect(pass1Body.contents[0].parts).toHaveLength(2);
    expect(pass1Body.contents[0].parts[0]).toEqual(ytPart);
    expect(pass1Body.generationConfig.responseSchema).toEqual(REFERENCE_MAP_RESPONSE_SCHEMA);

    // Pass 2 body: Attachment 1 (audio-only YouTube) + Attachment 2 (user audio) + prompt
    const refMap = makeReferenceMap();
    const pass2Body = buildGeminiRequestBody({
      clip,
      referenceMap: refMap,
      audioBase64: 'ZmFrZQ==',
      audioMimeType: 'audio/webm;codecs=opus',
    });
    expect(pass2Body.contents[0].parts).toHaveLength(3);
    expect(pass2Body.contents[0].parts[0]).toEqual(ytPart);
    expect(pass2Body.contents[0].parts[1]).toEqual({
      inlineData: { mimeType: 'audio/webm', data: 'ZmFrZQ==' },
    });
    expect(pass2Body.generationConfig.responseMimeType).toBe('application/json');
    expect(pass2Body.generationConfig.responseSchema).toEqual(ANALYSIS_RESPONSE_SCHEMA);
  });

  it('completely excludes targetLabel and lesson focus tags from both Pass 1 and Pass 2 prompts', () => {
    const clip = makeClip({
      transcript: 'That single sentence makes the game sound interesting and unique.',
      primaryFeat: 'weak-forms',
    });
    const refMap = makeReferenceMap();

    const pass1Prompt = buildReferenceMapPrompt(clip.transcript!);
    const pass2Prompt = buildSpeechComparisonPrompt(clip, refMap);

    expect(pass1Prompt).toContain(clip.transcript!);
    expect(pass1Prompt).not.toContain('Lesson focus');
    expect(pass1Prompt).not.toContain('Weak Forms');
    expect(pass1Prompt).not.toContain('Dark L');

    expect(pass2Prompt).toContain(clip.transcript!);
    expect(pass2Prompt).toContain(refMap.annotatedTranscript);
    expect(pass2Prompt).not.toContain('Lesson focus');
    expect(pass2Prompt).not.toContain('Weak Forms');
    expect(pass2Prompt).not.toContain('Dark L');
    expect(pass2Prompt).toContain('Decision Rule');
    expect(pass2Prompt).toContain('Do NOT grade presenter energy or mimicry');
  });

  it('enforces propertyOrdering in Pass 2 schema so audit precedes scores, verdict, nailed, and tips', () => {
    expect(ANALYSIS_RESPONSE_SCHEMA.propertyOrdering).toEqual([
      'audit',
      'scores',
      'verdict',
      'nailed',
      'tips',
    ]);
    expect(ANALYSIS_RESPONSE_SCHEMA.properties.audit.propertyOrdering).toEqual([
      'speechValid',
      'notes',
    ]);
    expect(ANALYSIS_RESPONSE_SCHEMA.properties.tips.maxItems).toBe(4);
    expect(ANALYSIS_RESPONSE_SCHEMA.properties.tips.items.propertyOrdering).toEqual([
      'word',
      'speakerDid',
      'youDid',
      'fix',
      'severity',
      'confidence',
    ]);
    expect(ANALYSIS_RESPONSE_SCHEMA.properties.nailed.nullable).toBe(true);
  });

  it('computes weighted 0-100 scores (30/30/25/15), keeps all confidence levels, and sorts major before minor', () => {
    expect(
      computeWeightedClipScore({
        vowels: 5,
        consonantsAndNonRhoticity: 5,
        rhythmStressLinking: 5,
        intonation: 5,
      }),
    ).toBe(100);
    expect(
      computeWeightedClipScore({
        vowels: 4, // 24
        consonantsAndNonRhoticity: 3, // 18
        rhythmStressLinking: 5, // 25
        intonation: 4, // 12 -> total 79
      }),
    ).toBe(79);

    const parsed = parseGeminiAnalysisJson(
      JSON.stringify({
        audit: {
          speechValid: true,
          notes: ['User curled /r/ on better', 'Slightly bright coda /l/ on world'],
        },
        scores: {
          vowels: 7, // clamped to 5 -> 30
          consonantsAndNonRhoticity: -2, // clamped to 0 -> 0
          rhythmStressLinking: 3.6, // rounded to 4 -> 20
          intonation: 4, // 12 -> total 62
        },
        verdict: '  Curled coda /r/ on better broke the Modern RP feel.  ',
        nailed: '  Clean GOAT vowel on move  ',
        tips: [
          {
            word: 'medium',
            speakerDid: 'Weak schwa ending',
            youDid: 'Slightly tense vowel',
            fix: 'Relax jaw at the end.',
            severity: 'minor',
            confidence: 'high',
          },
          {
            word: 'maybe-slip',
            speakerDid: 'Soft /t/',
            youDid: 'Unclear',
            fix: 'Keep it light.',
            severity: 'major',
            confidence: 'medium',
          },
          {
            word: 'better',
            speakerDid: 'Dropped /r/: "bet-uh"',
            youDid: 'Curled American /r/: "bet-er"',
            fix: 'Keep tongue flat on the ending vowel.',
            severity: 'major',
            confidence: 'high',
          },
          {
            word: 'guess-slip',
            speakerDid: 'Weak to',
            youDid: 'Full to',
            fix: 'Reduce to schwa.',
            severity: 'minor',
            confidence: 'low',
          },
          {
            word: 'world',
            speakerDid: 'Dark coda /l/',
            youDid: 'Bright light /l/',
            fix: 'Pull tongue back toward "oo" on the L.',
            severity: 'major',
            confidence: 'high',
          },
          {
            word: 'could',
            speakerDid: 'Weak /kəd/',
            youDid: 'Heavy /kʊd/',
            fix: 'Shorten vowel to a quick schwa.',
            severity: 'minor',
            confidence: 'high',
          },
          {
            word: 'fifth-high-tip',
            speakerDid: 'Short vowel',
            youDid: 'Long vowel',
            fix: 'Clip the vowel shorter.',
            severity: 'minor',
            confidence: 'high', // 5th+ tip -> capped at 4
          },
        ],
      }),
    );

    expect(parsed.rubric).toEqual({
      vowels: 5,
      consonantsAndNonRhoticity: 0,
      rhythmStressLinking: 4,
      intonation: 4,
    });
    expect(parsed.overallScore).toBe(62);
    expect(parsed.verdict).toBe('Curled coda /r/ on better broke the Modern RP feel.');
    expect(parsed.nailed).toBe('Clean GOAT vowel on move');
    expect(parsed.audit.speechValid).toBe(true);
    expect(parsed.tips).toHaveLength(4);
    // Major tips sorted before minor, preserving relative order
    expect(parsed.tips.map((t) => `${t.severity}:${t.word}`)).toEqual([
      'major:maybe-slip',
      'major:better',
      'major:world',
      'minor:medium',
    ]);
    expect(parsed.tips.map((t) => t.confidence)).toEqual([
      'medium',
      'high',
      'high',
      'high',
    ]);
  });

  it('zeroes scores and strips tips/nailed when audit.speechValid is false', () => {
    const parsed = parseGeminiAnalysisJson(
      JSON.stringify({
        audit: { speechValid: false, notes: ['Recording was silent.'] },
        scores: {
          vowels: 3,
          consonantsAndNonRhoticity: 3,
          rhythmStressLinking: 3,
          intonation: 3,
        },
        verdict: 'Recording was silent.',
        nailed: 'Good try',
        tips: [
          {
            word: 'move',
            speakerDid: 'Spoken clearly',
            youDid: 'Silent',
            fix: 'Speak closer to mic.',
            severity: 'major',
            confidence: 'high',
          },
        ],
      }),
    );

    expect(parsed.overallScore).toBe(0);
    expect(parsed.rubric).toEqual({
      vowels: 0,
      consonantsAndNonRhoticity: 0,
      rhythmStressLinking: 0,
      intonation: 0,
    });
    expect(parsed.nailed).toBeNull();
    expect(parsed.tips).toEqual([]);
  });

  it('normalizes legacy 5-axis 0-20 rubrics into 4-axis 0-5 rubrics cleanly', () => {
    expect(
      normalizeClipRubric({
        vowels: 16,
        consonantsAndNonRhoticity: 12,
        stressAndWeakForms: 20,
        linkingAndRhythm: 12,
        intonation: 20,
      }),
    ).toEqual({
      vowels: 4,
      consonantsAndNonRhoticity: 3,
      rhythmStressLinking: 4,
      intonation: 5,
    });
  });

  it('parses Reference Delivery Map JSON safely', () => {
    const map = makeReferenceMap();
    const parsed = parseReferenceDeliveryMapJson(JSON.stringify(map));
    expect(parsed).toEqual(map);
  });

  it('runs Pass 1 on cache miss, caches in DB by (clipId, promptVersion), and reuses cache on subsequent attempts', async () => {
    const clip = makeClip();
    const refMap = makeReferenceMap();

    const pass2Payload = {
      audit: { speechValid: true, notes: ['Internal audit note should never leak to UI'] },
      scores: {
        vowels: 4, // 24
        consonantsAndNonRhoticity: 4, // 24
        rhythmStressLinking: 5, // 25
        intonation: 4, // 12 -> 85
      },
      verdict: 'Natural rhythm; darken the final L on world.',
      nailed: 'Clean weak forms on could and a',
      tips: [
        {
          word: 'world',
          speakerDid: 'Dark retracted coda /l/',
          youDid: 'Bright light /l/',
          fix: 'Pull tongue back like "oo" before the L.',
          severity: 'major',
          confidence: 'high',
        },
        {
          word: 'medium',
          speakerDid: 'Unstressed ending',
          youDid: 'Slightly long',
          fix: 'Relax ending.',
          severity: 'minor',
          confidence: 'medium',
        },
      ],
    };

    const fetchMock = vi
      .fn()
      // 1st attempt: Pass 1 (cache miss)
      .mockResolvedValueOnce(makeJsonResponse(refMap, { promptTokenCount: 410 }))
      // 1st attempt: Pass 2
      .mockResolvedValueOnce(makeJsonResponse(pass2Payload, { promptTokenCount: 890 }))
      // 2nd attempt: Pass 2 ONLY (Pass 1 cache hit!)
      .mockResolvedValueOnce(makeJsonResponse(pass2Payload, { promptTokenCount: 895 }))
      // 3rd attempt with bumped promptVersion: Pass 1 (new version miss) + Pass 2
      .mockResolvedValueOnce(makeJsonResponse(refMap, { promptTokenCount: 412 }))
      .mockResolvedValueOnce(makeJsonResponse(pass2Payload, { promptTokenCount: 890 }));

    // Attempt 1 (cache miss -> 2 Gemini calls)
    const first = await analyzeRecordingWithGemini({
      clip,
      audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
      audioMimeType: 'audio/webm;codecs=opus',
      apiKey: 'test-key-123',
      modelId: 'gemini-helium',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [pass1Url, pass1Init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(pass1Url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent',
    );
    expect((pass1Init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key-123');
    const pass1Sent = JSON.parse(String(pass1Init.body));
    expect(pass1Sent.contents[0].parts[0].mediaProcessing).toBe('STATIC');
    expect(pass1Sent.contents[0].parts[0].videoMetadata.contentLayers).toEqual(['AUDIO']);

    const cachedRow = await db.clipReferenceMaps.get([clip.id, REFERENCE_MAP_PROMPT_VERSION]);
    expect(cachedRow?.referenceMap).toEqual(refMap);

    // Audit stripped from returned ClipAnalysisRecord; medium-confidence tip kept
    expect('audit' in first).toBe(false);
    expect(first.overallScore).toBe(85);
    expect(first.nailed).toBe('Clean weak forms on could and a');
    expect(first.tips).toHaveLength(2);
    expect(first.tips[0].word).toBe('world');
    expect(first.tips[0].severity).toBe('major');
    expect(first.tips[1].word).toBe('medium');
    expect(first.tips[1].confidence).toBe('medium');

    // Attempt 2 (cache hit -> only 1 additional Gemini call = 3 total)
    const second = await analyzeRecordingWithGemini({
      clip,
      audioBlob: new Blob(['def'], { type: 'audio/webm' }),
      audioMimeType: 'audio/webm',
      apiKey: 'test-key-123',
      modelId: 'gemini-helium',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(second.overallScore).toBe(85);

    // Attempt 3 with a new promptVersion -> invalidates old cache, runs Pass 1 + Pass 2 (= 5 total)
    await analyzeRecordingWithGemini({
      clip,
      audioBlob: new Blob(['ghi'], { type: 'audio/webm' }),
      audioMimeType: 'audio/webm',
      apiKey: 'test-key-123',
      modelId: 'gemini-helium',
      promptVersion: 'v3',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(await db.clipReferenceMaps.get([clip.id, 'v3'])).toBeDefined();

    // Editing the clip's transcript invalidates cached reference maps for that clip
    await saveClipTranscriptOverride(clip, 'Updated transcript text.');
    expect(await db.clipReferenceMaps.where('clipId').equals(clip.id).count()).toBe(0);
  });

  it('handles concurrent Pass 1 requests gracefully via upsert on (clipId, promptVersion)', async () => {
    const clip = makeClip({ id: 'concurrent-clip' });
    const refMap = makeReferenceMap();
    const pass2Payload = {
      audit: { speechValid: true, notes: [] },
      scores: {
        vowels: 5,
        consonantsAndNonRhoticity: 5,
        rhythmStressLinking: 5,
        intonation: 5,
      },
      verdict: 'Sounds natural Modern RP throughout.',
      nailed: 'Clean non-rhotic endings',
      tips: [],
    };

    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      const parsed = JSON.parse(String(init.body));
      const isPass1 = parsed.contents[0].parts.length === 2;
      return Promise.resolve(makeJsonResponse(isPass1 ? refMap : pass2Payload));
    });

    const [a, b] = await Promise.all([
      analyzeRecordingWithGemini({
        clip,
        audioBlob: new Blob(['one'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'key',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
      analyzeRecordingWithGemini({
        clip,
        audioBlob: new Blob(['two'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'key',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ]);

    expect(a.overallScore).toBe(100);
    expect(b.overallScore).toBe(100);
    expect(await db.clipReferenceMaps.count()).toBe(1);
  });

  it('detects Audio unavailable refusals, retries once, and never caches refusal rows', async () => {
    const clip = makeClip({ id: 'refusal-clip' });
    const refusalMap: ReferenceDeliveryMap = {
      annotatedTranscript: 'Audio unavailable: no audio or video track is attached to this prompt.',
      functionWords: [],
      linkingBoundaries: [],
      notableFeatures: [],
    };
    const validMap = makeReferenceMap();

    expect(isReferenceMapRefusal(refusalMap)).toBe(true);
    expect(isReferenceMapRefusal(validMap)).toBe(false);

    // First attempt refuses, second succeeds -> retries and caches only the valid map
    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce(makeJsonResponse(refusalMap))
      .mockResolvedValueOnce(makeJsonResponse(validMap));

    const res = await getOrCreateReferenceDeliveryMap({
      clip,
      apiKey: 'key',
      fetchImpl: retryFetch as unknown as typeof fetch,
    });
    expect(retryFetch).toHaveBeenCalledTimes(2);
    expect(res.referenceMap).toEqual(validMap);
    expect((await db.clipReferenceMaps.get([clip.id, REFERENCE_MAP_PROMPT_VERSION]))?.referenceMap).toEqual(
      validMap,
    );

    // Both attempts refuse -> throws INVALID_RESPONSE and leaves cache clean
    const badClip = makeClip({ id: 'always-refuse-clip' });
    const failFetch = vi
      .fn()
      .mockResolvedValueOnce(makeJsonResponse(refusalMap))
      .mockResolvedValueOnce(makeJsonResponse(refusalMap));

    await expect(
      getOrCreateReferenceDeliveryMap({
        clip: badClip,
        apiKey: 'key',
        fetchImpl: failFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(failFetch).toHaveBeenCalledTimes(2);
    expect(await db.clipReferenceMaps.get([badClip.id, REFERENCE_MAP_PROMPT_VERSION])).toBeUndefined();
  });

  it('uses modelId for Pass 1 and evaluationModelId (default gemini-helium) for Pass 2', async () => {
    const clip = makeClip({ id: 'split-model-clip' });
    const refMap = makeReferenceMap();
    const pass2Payload = {
      audit: { speechValid: true, notes: [] },
      scores: {
        vowels: 5,
        consonantsAndNonRhoticity: 5,
        rhythmStressLinking: 5,
        intonation: 5,
      },
      verdict: 'Sounds natural Modern RP throughout.',
      nailed: null,
      tips: [],
    };

    // Pass 1 -> modelId, Pass 2 -> default evaluation model (gemini-helium)
    const defaultEvalFetch = vi
      .fn()
      .mockResolvedValueOnce(makeJsonResponse(refMap))
      .mockResolvedValueOnce(makeJsonResponse(pass2Payload));
    const withDefaultEval = await analyzeRecordingWithGemini({
      clip,
      audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
      audioMimeType: 'audio/webm',
      apiKey: 'key',
      modelId: 'gemini-flash-latest',
      fetchImpl: defaultEvalFetch as unknown as typeof fetch,
    });
    const [p1Url] = defaultEvalFetch.mock.calls[0] as [string];
    const [p2Url] = defaultEvalFetch.mock.calls[1] as [string];
    expect(p1Url).toContain('/models/gemini-flash-latest:generateContent');
    expect(p2Url).toContain('/models/gemini-helium:generateContent');
    expect(withDefaultEval.modelId).toBe('gemini-helium');

    // Explicit evaluationModelId overrides the default for Pass 2 only
    const clip2 = makeClip({ id: 'split-model-clip-2' });
    const customEvalFetch = vi
      .fn()
      .mockResolvedValueOnce(makeJsonResponse(refMap))
      .mockResolvedValueOnce(makeJsonResponse(pass2Payload));
    const withCustomEval = await analyzeRecordingWithGemini({
      clip: clip2,
      audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
      audioMimeType: 'audio/webm',
      apiKey: 'key',
      modelId: 'gemini-flash-latest',
      evaluationModelId: 'gemini-eval-custom',
      fetchImpl: customEvalFetch as unknown as typeof fetch,
    });
    const [c1Url] = customEvalFetch.mock.calls[0] as [string];
    const [c2Url] = customEvalFetch.mock.calls[1] as [string];
    expect(c1Url).toContain('/models/gemini-flash-latest:generateContent');
    expect(c2Url).toContain('/models/gemini-eval-custom:generateContent');
    expect(withCustomEval.modelId).toBe('gemini-eval-custom');
  });

  it('maps missing key, auth errors, private videos, and invalid models to typed errors', async () => {
    await expect(
      analyzeRecordingWithGemini({
        clip: makeClip(),
        audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: '',
      }),
    ).rejects.toMatchObject({ code: 'MISSING_API_KEY', shouldPromptApiKey: true });

    const authFail = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'API key not valid.' } }), { status: 400 }),
    );
    await expect(
      analyzeRecordingWithGemini({
        clip: makeClip(),
        audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'bad-key',
        fetchImpl: authFail as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_API_KEY', shouldPromptApiKey: true });

    const videoFail = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'YouTube video is private.' } }), {
        status: 403,
      }),
    );
    await expect(
      analyzeRecordingWithGemini({
        clip: makeClip(),
        audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'good-key',
        fetchImpl: videoFail as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'VIDEO_UNAVAILABLE', shouldPromptApiKey: false });

    const modelFail = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Model not found' } }), { status: 404 }),
    );
    await expect(
      analyzeRecordingWithGemini({
        clip: makeClip(),
        audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'good-key',
        modelId: 'missing-model',
        fetchImpl: modelFail as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
  });
});
