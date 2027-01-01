import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import {
  DEFAULT_GEMINI_EVALUATION_MODEL,
  DEFAULT_GEMINI_MODEL,
  GEMINI_API_KEY_STORAGE_KEY,
  GEMINI_EVALUATION_MODEL_ID_STORAGE_KEY,
  GEMINI_MODEL_ID_STORAGE_KEY,
  LOCAL_SCORER_ENABLED_STORAGE_KEY,
  LOCAL_SCORER_URL_STORAGE_KEY,
  getAiConfig,
  setAiConfig,
} from '../core/ai/aiConfig';
import { AuthContext, type AuthContextValue } from '../core/auth/AuthProvider';
import { computeAverageBestScore, saveClipAnalysis } from '../core/db/actions';
import { db } from '../core/db/database';
import { createInitialSrs } from '../core/srs/scheduler';
import { localDataStore, mergeSnapshots } from '../core/storage/localDataStore';
import { getTranscriptClips } from '../core/transcripts/transcriptLoader';
import type { ClipAnalysisRecord, VideoClip } from '../core/types/entities';
import { AccountSyncModal } from '../features/account/AccountSyncModal';
import { HomeScreen } from '../features/home/HomeScreen';
import { LibraryScreen } from '../features/library/LibraryScreen';
import { ClipPracticeCard } from '../features/session/ClipPracticeCard';
import { SpeechAnalysisPanel } from '../features/session/SpeechAnalysisPanel';

function makeClip(id = '0m60QbT85Tc_162_169'): VideoClip {
  return {
    id,
    source: 'transcript',
    videoUrl: 'https://www.youtube.com/watch?v=0m60QbT85Tc&t=10s',
    videoId: '0m60QbT85Tc',
    startSec: 162,
    endSec: 169,
    speaker: 'Mark',
    transcript: 'We could move a game into a different medium.',
    primaryFeat: 'dark-l',
    srs: createInitialSrs(0),
    createdAt: 0,
    updatedAt: 0,
  };
}

function makeAnalysis(overrides: Partial<ClipAnalysisRecord> = {}): ClipAnalysisRecord {
  return {
    id: `anl-${Math.random().toString(36).slice(2, 8)}`,
    clipId: '0m60QbT85Tc_162_169',
    transcript: 'We could move a game into a different medium.',
    modelId: DEFAULT_GEMINI_MODEL,
    overallScore: 80,
    rubric: {
      vowels: 4,
      consonantsAndNonRhoticity: 4,
      rhythmStressLinking: 4,
      intonation: 4,
    },
    verdict: 'Tight rhythm; soften the final L.',
    nailed: 'Clean non-rhotic ending on different',
    tips: [
      {
        word: 'medium',
        speakerDid: 'Smooth weak ending',
        youDid: 'Stressed the final vowel',
        fix: 'Relax the final syllable to schwa.',
        severity: 'minor',
        confidence: 'high',
      },
    ],
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

function makeAuthStub(): AuthContextValue {
  return {
    user: null,
    loading: false,
    isConfigured: false,
    authError: null,
    syncState: {
      status: 'offline',
      lastSyncedAt: null,
      errorMessage: null,
      pendingConflict: null,
      isConnected: false,
    },
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    syncNow: vi.fn(),
    resolveConflict: vi.fn(),
    clearAuthError: vi.fn(),
  };
}

beforeEach(async () => {
  cleanup();
  window.localStorage.clear();
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Speech Analysis Persistence, Profile Settings, History Pager & Home Avg', () => {
  it('persists all analyses, tracks best score safely, and round-trips via LocalDataStore & mergeSnapshots', async () => {
    const first = makeAnalysis({ id: 'a1', clipId: 'c1', overallScore: 86, createdAt: 1000 });
    const second = makeAnalysis({ id: 'a2', clipId: 'c1', overallScore: 72, createdAt: 2000 });
    const other = makeAnalysis({ id: 'a3', clipId: 'c2', overallScore: 90, createdAt: 3000 });

    await saveClipAnalysis(first);
    const bestAfterSecond = await saveClipAnalysis(second);
    await saveClipAnalysis(other);

    // Lower second attempt must NOT reduce bestScore
    expect(bestAfterSecond.bestScore).toBe(86);
    expect(bestAfterSecond.bestAnalysisId).toBe('a1');
    expect(bestAfterSecond.attemptsCount).toBe(2);

    const avgAll = computeAverageBestScore(await db.clipBestScores.toArray());
    expect(avgAll).toEqual({ average: 88, attemptedCount: 2 });

    const avgFiltered = computeAverageBestScore(
      await db.clipBestScores.toArray(),
      new Set(['c1']),
    );
    expect(avgFiltered).toEqual({ average: 86, attemptedCount: 1 });

    // Round-trip through LocalDataStore snapshot
    const snapshot = await localDataStore.readSnapshot();
    expect(snapshot.clipAnalyses).toHaveLength(3);
    expect(snapshot.clipBestScores).toHaveLength(2);

    await db.delete();
    await db.open();
    await localDataStore.writeSnapshot(snapshot);
    expect(await db.clipAnalyses.count()).toBe(3);
    expect((await db.clipBestScores.get('c1'))?.bestScore).toBe(86);

    // Merge snapshot takes higher best score and unions analyses
    const remote = {
      ...snapshot,
      clipAnalyses: [makeAnalysis({ id: 'a4', clipId: 'c1', overallScore: 94, createdAt: 4000 })],
      clipBestScores: [
        { clipId: 'c1', bestScore: 94, bestAnalysisId: 'a4', attemptsCount: 1, updatedAt: 4000 },
      ],
    };
    const merged = mergeSnapshots(snapshot, remote);
    expect(merged.clipAnalyses).toHaveLength(4);
    const mergedC1 = merged.clipBestScores?.find((b) => b.clipId === 'c1');
    expect(mergedC1?.bestScore).toBe(94);
    expect(mergedC1?.attemptsCount).toBe(3);
  });

  it('lets the user configure Gemini API key and model ID inside the profile dialog (localStorage only)', async () => {
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={makeAuthStub()}>
        <AccountSyncModal open={true} onClose={vi.fn()} />
      </AuthContext.Provider>,
    );

    expect(screen.getByText(/Speech Analysis & Models/i)).toBeInTheDocument();
    const keyInput = screen.getByLabelText(/Gemini API Key/i);
    const modelInput = screen.getByLabelText(/^Model ID$/i);
    const evaluationModelInput = screen.getByLabelText(/Evaluation Model ID/i);
    expect(modelInput).toHaveValue('gemini-flash-latest');
    expect(evaluationModelInput).toHaveValue(DEFAULT_GEMINI_EVALUATION_MODEL);
    expect(evaluationModelInput).toHaveValue('gemini-helium');

    await user.type(keyInput, 'AIzaTestLocalKey');
    await user.clear(modelInput);
    await user.type(modelInput, 'gemini-custom-model');
    await user.clear(evaluationModelInput);
    await user.type(evaluationModelInput, 'gemini-custom-eval-model');
    await user.click(screen.getByRole('button', { name: /Save AI Settings/i }));

    expect(window.localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY)).toBe('AIzaTestLocalKey');
    expect(window.localStorage.getItem(GEMINI_MODEL_ID_STORAGE_KEY)).toBe('gemini-custom-model');
    expect(window.localStorage.getItem(GEMINI_EVALUATION_MODEL_ID_STORAGE_KEY)).toBe(
      'gemini-custom-eval-model',
    );
    expect(getAiConfig().apiKey).toBe('AIzaTestLocalKey');
    expect(getAiConfig().modelId).toBe('gemini-custom-model');
    expect(getAiConfig().evaluationModelId).toBe('gemini-custom-eval-model');

    // Verify API key is NEVER included in synced snapshots
    const snapshot = await localDataStore.readSnapshot();
    expect(JSON.stringify(snapshot)).not.toContain('AIzaTestLocalKey');
  });

  it('prompts for API key on first try, runs analysis after saving, and pages through persisted history', async () => {
    const user = userEvent.setup();
    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);
    playSpy.mockClear();
    const clip = makeClip();
    const take = {
      blob: new Blob(['mock-audio'], { type: 'audio/webm' }),
      mimeType: 'audio/webm;codecs=opus',
      durationSec: 4,
      url: 'blob:take-1',
    };

    // Pre-seed an older analysis so we can verify history paging after new analysis completes
    await saveClipAnalysis(
      makeAnalysis({
        id: 'old-1',
        clipId: clip.id,
        overallScore: 65,
        verdict: 'Older attempt verdict.',
        createdAt: 1000,
      }),
    );

    const fetchMock = vi
      .fn()
      // Pass 1: Reference Delivery Map
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        annotatedTranscript: 'We could move a game | into a different medium.',
                        functionWords: [
                          {
                            word: 'could',
                            context: 'We could move',
                            form: 'weak',
                            heardAs: 'reduced /kəd/',
                          },
                        ],
                        linkingBoundaries: [],
                        notableFeatures: [
                          {
                            word: 'different',
                            feature: 'elided middle syllable',
                            heardAs: '2 syllables: dif-ruhnt',
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 380 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      // Pass 2: Hybrid Evaluation
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        audit: {
                          speechValid: true,
                          notes: ['SECRET_INTERNAL_AUDIT_NOTE'],
                        },
                        scores: {
                          vowels: 4, // 24
                          consonantsAndNonRhoticity: 4, // 24
                          rhythmStressLinking: 5, // 25
                          intonation: 4, // 12 -> 85
                        },
                        verdict: 'Newer attempt verdict.',
                        nailed: 'Crisp weak form on could',
                        tips: [
                          {
                            word: 'medium',
                            speakerDid: 'Relaxed ending',
                            youDid: 'Tense ending',
                            fix: 'Soften the final vowel.',
                            severity: 'minor',
                            confidence: 'high',
                          },
                          {
                            word: 'weak-a',
                            speakerDid: 'Weak a',
                            youDid: 'Strong a',
                            fix: 'Relax the vowel.',
                            severity: 'major',
                            confidence: 'medium',
                          },
                          {
                            word: 'different',
                            speakerDid: '2 syllables',
                            youDid: '3 syllables',
                            fix: 'Drop the middle vowel.',
                            severity: 'major',
                            confidence: 'high',
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 820 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    // Disabled when no recording exists
    const { rerender, unmount } = render(
      <SpeechAnalysisPanel
        clip={clip}
        lastTake={null}
        isRecording={false}
        elapsedSec={0}
        dictIndex={null}
        onStartRecording={vi.fn()}
        onStopRecording={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /AI Analyze/i })).toBeDisabled();
    expect(await screen.findByText('Older attempt verdict.')).toBeInTheDocument();

    // Enabled once a recording exists; clicking without API key opens modal
    rerender(
      <SpeechAnalysisPanel
        clip={clip}
        lastTake={take}
        isRecording={false}
        elapsedSec={4}
        dictIndex={null}
        onStartRecording={vi.fn()}
        onStopRecording={vi.fn()}
      />,
    );
    const analyzeBtn = screen.getByRole('button', { name: /AI Analyze/i });
    expect(analyzeBtn).toBeEnabled();
    await user.click(analyzeBtn);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Gemini API Key/i), 'AIzaFromPopup');
    await user.click(screen.getByRole('button', { name: /Save AI Settings/i }));

    // Automatically runs two-pass analysis and shows newer verdict + nailed + 4-axis rubric + tips
    expect(await screen.findByText('Newer attempt verdict.')).toBeInTheDocument();
    expect(playSpy).toHaveBeenCalledTimes(1);
    const playedAudio = playSpy.mock.instances[0] as unknown as HTMLAudioElement;
    expect(playedAudio.src).toContain('ready.mp3');
    expect(screen.getByText('85')).toBeInTheDocument();
    expect(await screen.findByText('Best 85')).toBeInTheDocument();
    expect(screen.getByText('Crisp weak form on could')).toBeInTheDocument();
    expect(screen.getByText('5/5')).toBeInTheDocument();
    expect(screen.getByText('Drop the middle vowel.')).toBeInTheDocument();
    expect(screen.getByText('Relax the vowel.')).toBeInTheDocument();
    expect(screen.getAllByText('Major')).toHaveLength(2);
    expect(screen.getByText('Minor')).toBeInTheDocument();
    // Internal audit notes must never render in UI
    expect(screen.queryByText(/SECRET_INTERNAL_AUDIT_NOTE/)).not.toBeInTheDocument();
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(await db.clipReferenceMaps.count()).toBe(1);

    // Page left to older verdict
    await user.click(screen.getByRole('button', { name: /Older analysis/i }));
    expect(screen.getByText('Older attempt verdict.')).toBeInTheDocument();
    expect(screen.getByText('1 / 2')).toBeInTheDocument();

    // Simulate app restart (unmount + remount) and confirm history persists
    unmount();
    render(
      <SpeechAnalysisPanel
        clip={clip}
        lastTake={null}
        isRecording={false}
        elapsedSec={0}
        dictIndex={null}
        onStartRecording={vi.fn()}
        onStopRecording={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText('Newer attempt verdict.')).toBeInTheDocument();
    });
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
  });

  it('plays success.mp3 instead of ready.mp3 when a card evaluation scores >= 90', async () => {
    const user = userEvent.setup();
    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);
    playSpy.mockClear();
    window.localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, 'AIzaHighScoreKey');

    const clip = makeClip('high-score-clip');
    const take = {
      blob: new Blob(['mock-audio'], { type: 'audio/webm' }),
      mimeType: 'audio/webm;codecs=opus',
      durationSec: 4,
      url: 'blob:take-high-score',
    };

    const fetchMock = vi
      .fn()
      // Pass 1: Reference Delivery Map
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        annotatedTranscript: 'We could move a game | into a different medium.',
                        functionWords: [],
                        linkingBoundaries: [],
                        notableFeatures: [],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 300 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      // Pass 2: Hybrid Evaluation -> 30 + 30 + 15 + 15 = 90
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        audit: { speechValid: true, notes: [] },
                        scores: {
                          vowels: 5,
                          consonantsAndNonRhoticity: 5,
                          rhythmStressLinking: 3,
                          intonation: 5,
                        },
                        verdict: 'Natural Modern RP delivery.',
                        nailed: 'Clean vowels and non-rhoticity',
                        tips: [],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 700 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <SpeechAnalysisPanel
        clip={clip}
        lastTake={take}
        isRecording={false}
        elapsedSec={4}
        dictIndex={null}
        onStartRecording={vi.fn()}
        onStopRecording={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /AI Analyze/i }));

    expect(await screen.findByText('Natural Modern RP delivery.')).toBeInTheDocument();
    expect(screen.getByText('90')).toBeInTheDocument();
    expect(playSpy).toHaveBeenCalledTimes(1);
    const playedAudio = playSpy.mock.instances[0] as unknown as HTMLAudioElement;
    expect(playedAudio.src).toContain('success.mp3');
    expect(playedAudio.src).not.toContain('ready.mp3');
  });

  it('displays the average of best scores (attempted visible clips only) on HomeScreen', async () => {
    const visibleSample = getTranscriptClips().slice(0, 2);
    expect(visibleSample).toHaveLength(2);

    await saveClipAnalysis(
      makeAnalysis({ id: 'h1', clipId: visibleSample[0].id, overallScore: 80, createdAt: 1000 }),
    );
    await saveClipAnalysis(
      makeAnalysis({ id: 'h2', clipId: visibleSample[0].id, overallScore: 60, createdAt: 2000 }),
    );
    await saveClipAnalysis(
      makeAnalysis({ id: 'h3', clipId: visibleSample[1].id, overallScore: 90, createdAt: 3000 }),
    );

    render(
      <MemoryRouter>
        <HomeScreen />
      </MemoryRouter>,
    );

    // Best scores are 80 and 90 -> avg 85 across 2 analyzed clips
    const avgScore = await screen.findByText('85%');
    expect(avgScore).toBeInTheDocument();
    expect(avgScore.closest('div')).toHaveClass('text-[var(--rate-clean)]');
  });

  it('shows AI-analyzed cards with trend graph in Library Accents tab and opens single-card practice popup', async () => {
    const user = userEvent.setup();
    const clip = getTranscriptClips()[0];

    await saveClipAnalysis(
      makeAnalysis({
        id: 'lib-1',
        clipId: clip.id,
        overallScore: 68,
        verdict: 'First library verdict.',
        createdAt: 1000,
      }),
    );
    await saveClipAnalysis(
      makeAnalysis({
        id: 'lib-2',
        clipId: clip.id,
        overallScore: 84,
        verdict: 'Second library verdict.',
        createdAt: 2000,
      }),
    );

    render(
      <MemoryRouter>
        <LibraryScreen />
      </MemoryRouter>,
    );

    const accentsTab = await screen.findByRole('button', { name: /Accents \(1\)/i });
    await user.click(accentsTab);

    expect(await screen.findByText('Second library verdict.')).toBeInTheDocument();
    expect(screen.getByText('Best 84')).toBeInTheDocument();
    expect(screen.getByLabelText(/Score trend across attempts/i)).toBeInTheDocument();

    // Open single-card practice popup
    await user.click(screen.getByRole('button', { name: /^Practice$/i }));
    const dialog = await screen.findByRole('dialog', { name: /^Practice$/i });
    expect(dialog).toBeInTheDocument();
    expect(await within(dialog).findByRole('button', { name: /^Clean$/i })).toBeInTheDocument();
  });

  it('defaults ClipPracticeCard to Video tab, fetches Pass 1 via top-right ghost button when uncached, and shows cached map on reload', async () => {
    const user = userEvent.setup();
    const clip = makeClip('video-tab-clip');
    window.localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, 'AIzaVideoTabTestKey');

    const pass1Map = {
      annotatedTranscript: 'We could move a game | into a different medium.',
      functionWords: [
        { word: 'could', context: 'We could move', form: 'weak', heardAs: 'reduced /kəd/' },
        { word: 'into', context: 'game into a', form: 'strong', heardAs: 'full /ˈɪntʉ/' },
      ],
      linkingBoundaries: [
        { pair: 'move a', status: 'paused', heardAs: 'brief breath after game' },
      ],
      notableFeatures: [
        { word: 'different', feature: 'elided middle vowel', heardAs: '2 syllables: dif-ruhnt' },
      ],
    };

    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify(pass1Map) }] } }],
              usageMetadata: { promptTokenCount: 310 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(new Response('', { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<ClipPracticeCard clip={clip} onRate={vi.fn()} />);

    // Video tab is first and active by default; Rhythm is the fourth tab
    const modeGroup = screen.getByRole('group', { name: /Speech Tab display mode/i });
    const tabs = within(modeGroup).getAllByRole('button');
    expect(tabs.map((t) => t.textContent)).toEqual(['Video', 'Plain', 'Cues', 'Rhythm']);
    expect(tabs[0]).toHaveAttribute('aria-pressed', 'true');

    // Uncached: shows Plain Lens text + small top-right ghost button
    expect(screen.getByText(/Click any word for IPA & examples/i)).toBeInTheDocument();
    const ghostBtn = screen.getByRole('button', { name: /Analyze video delivery/i });
    expect(ghostBtn).toBeInTheDocument();

    // Clicking the ghost button runs Pass 1 and updates the Video tab with the cached map
    await user.click(ghostBtn);

    expect(await screen.findByText(/Speaker Features/i)).toBeInTheDocument();
    expect(screen.getByText(/elided middle vowel/i)).toBeInTheDocument();
    expect(screen.getByText(/Paused/i)).toBeInTheDocument();
    expect(screen.getByText(/full \/ˈɪntʉ\//i)).toBeInTheDocument();
    // AI button stays present on Video tab so the user can re-run anytime
    expect(screen.getByRole('button', { name: /Analyze video delivery/i })).toBeInTheDocument();
    const geminiCalls = () =>
      fetchMock.mock.calls.filter(([u]) => String(u).includes('generativelanguage.googleapis.com'));
    expect(geminiCalls()).toHaveLength(1);
    expect(await db.clipReferenceMaps.count()).toBe(1);

    // Remounting reuses the cached delivery map immediately with zero additional API calls
    unmount();
    render(<ClipPracticeCard clip={clip} onRate={vi.fn()} />);
    expect(await screen.findByText(/Speaker Features/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Analyze video delivery/i })).toBeInTheDocument();
    expect(geminiCalls()).toHaveLength(1);

    // Clicking the button again force-refreshes Pass 1
    await user.click(screen.getByRole('button', { name: /Analyze video delivery/i }));
    await waitFor(() => expect(geminiCalls()).toHaveLength(2));
  });

  it('orders the AI Speech Analysis score area after the transcription tabs section in mobile DOM flow', async () => {
    const clip = makeClip('mobile-order-clip');
    await saveClipAnalysis(
      makeAnalysis({
        id: 'mobile-order-1',
        clipId: clip.id,
        overallScore: 84,
        verdict: 'Clear Modern RP rhythm.',
        createdAt: 2000,
      }),
    );

    render(<ClipPracticeCard clip={clip} onRate={vi.fn()} />);

    const tabsGroup = screen.getByRole('group', { name: /Speech Tab display mode/i });
    const scoreSection = await screen.findByLabelText('AI Speech Analysis');

    // In DOM order (and therefore mobile single-column stacking), score area follows transcription tabs
    expect(
      tabsGroup.compareDocumentPosition(scoreSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Desktop lg grid placement still keeps score under left column and transcription in right column
    const scoreContainer = scoreSection.parentElement;
    expect(scoreContainer).toHaveClass('lg:col-start-1', 'lg:row-start-2');
  });

  it('persists Enable local model only toggle and Local Scorer URL in AccountSyncModal', async () => {
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={makeAuthStub()}>
        <AccountSyncModal open={true} onClose={vi.fn()} />
      </AuthContext.Provider>,
    );

    const toggle = screen.getByRole('switch', { name: /Enable local model only/i });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    const urlInput = screen.getByLabelText(/Local Scorer URL/i);
    await user.clear(urlInput);
    await user.type(urlInput, 'http://127.0.0.1:9001');
    await user.click(screen.getByRole('button', { name: /Save AI Settings/i }));

    expect(window.localStorage.getItem(LOCAL_SCORER_ENABLED_STORAGE_KEY)).toBe('true');
    expect(window.localStorage.getItem(LOCAL_SCORER_URL_STORAGE_KEY)).toBe('http://127.0.0.1:9001');
    expect(getAiConfig().useLocalScorer).toBe(true);
    expect(getAiConfig().localScorerUrl).toBe('http://127.0.0.1:9001');
  });

  it('uses the local Modern RP scoring API when useLocalScorer is true with no Gemini API key', async () => {
    const user = userEvent.setup();
    setAiConfig({ useLocalScorer: true, localScorerUrl: 'http://127.0.0.1:8000', apiKey: '' });

    const clip = makeClip('local-rp-clip');
    const take = {
      blob: new Blob(['mock-local-audio'], { type: 'audio/webm' }),
      mimeType: 'audio/webm;codecs=opus',
      durationSec: 4,
      url: 'blob:local-take-1',
    };

    const localResponse = {
      overallScore: 82,
      subscores: {
        phonemeAccuracy: 84,
        featureChecks: 76,
        prosodyRhythm: 85,
        completeness: 92,
      },
      gatekeeper: {
        capped: false,
        capValue: null,
        reason: null,
        rawOverallScore: 82,
        phonemeCoverage: 0.94,
        wordCoverage: 1.0,
      },
      words: [
        {
          word: 'move',
          index: 2,
          score: 88,
          gopScore: -1.1,
          startSec: 0.4,
          endSec: 0.8,
          expectedIpa: 'mʉːv',
          decodedIpa: 'mʉːv',
          features: ['goose-front'],
          isTriggerWord: false,
          phonemes: [],
        },
        {
          word: 'game',
          index: 4,
          score: 65,
          gopScore: -2.4,
          startSec: 1.0,
          endSec: 1.4,
          expectedIpa: 'ɡeɪm',
          decodedIpa: 'ɡem',
          features: ['dark-l'],
          isTriggerWord: true,
          phonemes: [],
        },
      ],
      features: [
        {
          feature: 'dark-l',
          score: 76,
          weight: 1,
          isPrimary: true,
          passed: false,
          checks: [
            {
              word: 'game',
              wordIndex: 4,
              score: 65,
              passed: false,
              isTriggerWord: true,
              method: 'gop',
              metrics: {},
            },
          ],
        },
        {
          feature: 'goose-front',
          score: 90,
          weight: 0.5,
          isPrimary: false,
          passed: true,
          checks: [
            {
              word: 'move',
              wordIndex: 2,
              score: 88,
              passed: true,
              isTriggerWord: false,
              method: 'gop',
              metrics: {},
            },
          ],
        },
      ],
      hints: [
        {
          feature: 'dark-l',
          word: 'game',
          severity: 'minor',
          message: 'Retract the tongue dorsum on the coda /l/.',
        },
      ],
      debug: {
        device: 'cuda',
        totalMs: 412,
        refCacheHit: true,
        vadVoicedSec: 3.1,
        rawGop: -1.5,
        refGop: -1.2,
        f0Dtw: 0.18,
        f0Corr: 0.86,
        decodedIpa: 'mʉːv ɡem',
      },
    };

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(localResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <SpeechAnalysisPanel
        clip={clip}
        lastTake={take}
        isRecording={false}
        elapsedSec={4}
        dictIndex={null}
        onStartRecording={vi.fn()}
        onStopRecording={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /AI Analyze/i }));

    // Must NOT open Gemini API key modal
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Must call POST http://127.0.0.1:8000/score ONCE with FormData(audio, clip)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8000/score');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    const body = init.body as FormData;
    expect(body.get('audio')).toBeTruthy();
    expect(typeof body.get('clip')).toBe('string');

    // Renders local score, 4 subscores, collapsible feature checks & word alignment
    expect(await screen.findByText('82')).toBeInTheDocument();
    expect(screen.getByText('Local RP')).toBeInTheDocument();
    expect(screen.getByText('Phonemes')).toBeInTheDocument();
    expect(screen.getByText('RP Features')).toBeInTheDocument();
    expect(screen.getByText('Prosody')).toBeInTheDocument();
    expect(screen.getByText('Complete')).toBeInTheDocument();

    // Collapsed by default: yellow/red items stay visible, green-only items are inside aria-hidden collapsible container
    expect(screen.getAllByText(/Dark L/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('game').length).toBeGreaterThanOrEqual(1);
    const hiddenCleanReason = screen.getByText('Matched target RP cleanly.');
    expect(hiddenCleanReason.closest('[aria-hidden="true"]')).not.toBeNull();

    // Expand both collapsible sections to reveal green items
    const showAllButtons = screen.getAllByRole('button', { name: /Show all \(2\)/i });
    expect(showAllButtons).toHaveLength(2);
    await user.click(showAllButtons[0]);
    await user.click(showAllButtons[1]);

    expect(screen.getAllByText('move').length).toBeGreaterThanOrEqual(1);
    expect(hiddenCleanReason.closest('[aria-hidden="true"]')).toBeNull();

    expect(screen.getAllByText('Retract the tongue dorsum on the coda /l/.').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Debug metrics')).toBeInTheDocument();

    // Result is persisted to IndexedDB
    expect(await db.clipAnalyses.count()).toBe(1);
  });
});
