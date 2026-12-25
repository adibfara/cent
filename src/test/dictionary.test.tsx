import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppContent } from '../App';
import { db } from '../core/db/database';
import {
  buildDictionaryIndex,
  lookupWord,
  resetDictionaryCacheForTests,
  searchSuggestions,
  setDictionaryDataForTests,
  transcribeTextToIpa,
} from '../core/dictionary/dictionaryService';
import { analyzeWordForModernSsb } from '../core/dictionary/ssbAnalyzer';
import { findSpokenExamples, getCorpusIndex } from '../core/dictionary/corpusIndex';
import { resetBootPromiseForTests } from '../core/seed/seedDatabase';
import { WordQuickPopover } from '../features/dictionary/WordQuickPopover';
import { resetYouGlishLoaderForTests } from '../features/dictionary/YouGlishUkPlayer';
import { ThemeProvider } from '../theme/ThemeProvider';

const SAMPLE_EN_UK = [
  'the\t/ðə, ði/',
  'trap\t/tɹˈæp/',
  'goose\t/ɡˈuːs/',
  'cure\t/kjˈʊə/',
  'better\t/bˈɛtɐ/',
  'world\t/wˈɜːld/',
  'fast\t/fˈɑːst/',
  'jump\t/dʒˈʌmp/',
  'jumps\t/dʒˈʌmps/',
  'jumping\t/dʒˈʌmpɪŋ/',
  'tall\t/tˈɔːl/',
  'car\t/kˈɑː/',
  'cat\t/kˈæt/',
  'school\t/skˈuːl/',
  'xylophone\t/zˈaɪləfəʊn/',
].join('\n');

function renderApp(initialEntries = ['/dictionary']) {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={initialEntries}>
        <AppContent />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(async () => {
  cleanup();
  resetBootPromiseForTests();
  resetDictionaryCacheForTests();
  resetYouGlishLoaderForTests();
  setDictionaryDataForTests(SAMPLE_EN_UK, {
    customword: '/kˈʌstəm/',
  });
  await db.delete();
  await db.open();
});

afterEach(() => {
  delete window.YG;
  resetYouGlishLoaderForTests();
});

describe('Modern RP Dictionary & SSB Breakdown', () => {
  it('1. Parses comma-separated UK IPA variants and prioritizes custom-ipa.json overrides', () => {
    const index = buildDictionaryIndex(SAMPLE_EN_UK, {
      fast: '/fˈaːst/',
      customword: '/kˈʌstəm/',
    });

    const theEntry = lookupWord(index, 'the');
    expect(theEntry?.variants).toEqual(['/ðə/', '/ði/']);

    const fastEntry = lookupWord(index, 'fast');
    expect(fastEntry?.variants).toEqual(['/fˈaːst/']);
    expect(fastEntry?.source).toBe('custom');

    const customEntry = lookupWord(index, 'customword');
    expect(customEntry?.variants).toEqual(['/kˈʌstəm/']);
  });

  it('2. Computes Modern SSB symbol notes, weak-form reminders, and feature chips in isolation', () => {
    const trap = analyzeWordForModernSsb('cat', ['/kˈæt/']);
    expect(trap.symbolNotes.some((n) => n.symbol.includes('æ'))).toBe(true);
    expect(trap.features.map((f) => f.feature)).toEqual(
      expect.arrayContaining(['trap-a', 'aspiration', 'glottal-t']),
    );

    const goose = analyzeWordForModernSsb('goose', ['/ɡˈuːs/']);
    expect(goose.symbolNotes.some((n) => n.symbol.includes('uː'))).toBe(true);
    expect(goose.features.map((f) => f.feature)).toContain('goose-front');

    const cure = analyzeWordForModernSsb('cure', ['/kjˈʊə/']);
    expect(cure.symbolNotes.some((n) => n.symbol.includes('ʊə'))).toBe(true);
    expect(cure.features.map((f) => f.feature)).toContain('thought-cure');

    const better = analyzeWordForModernSsb('better', ['/bˈɛtɐ/']);
    expect(better.symbolNotes.some((n) => n.symbol.includes('ɐ'))).toBe(true);
    expect(better.symbolNotes.some((n) => n.symbol.includes('Final -r'))).toBe(true);

    const the = analyzeWordForModernSsb('the', ['/ðə/', '/ði/']);
    expect(the.weakFormNote).toMatch(/\/ði\//);
    expect(the.features.map((f) => f.feature)).toContain('weak-forms');

    const school = analyzeWordForModernSsb('school', ['/skˈuːl/']);
    expect(school.features.map((f) => f.feature)).toEqual(
      expect.arrayContaining(['clusters', 'dark-l', 'goose-front']),
    );
  });

  it('3. Search autocomplete prioritizes exact match and words with spoken clips in transcripts', () => {
    const index = buildDictionaryIndex(SAMPLE_EN_UK);
    const corpus = getCorpusIndex();
    const results = searchSuggestions(index, 'jump', corpus.counts, 15);

    expect(results[0].word).toBe('jump');
    expect(results.some((r) => r.word === 'jumps' && r.clipCount > 0)).toBe(true);
  });

  it('4. Dictionary screen displays IPA, SSB breakdown, + Log Slip, spoken examples, inflections, and inline player', async () => {
    const user = userEvent.setup();
    renderApp(['/dictionary']);

    const searchInput = await screen.findByLabelText(/Search dictionary/i);
    await user.type(searchInput, 'jump');

    const listbox = await screen.findByRole('listbox', { name: /Dictionary suggestions/i });
    expect(listbox).toBeInTheDocument();

    // Select 'jump'
    await user.click(screen.getByRole('option', { name: /^jump\b/i }));

    expect(await screen.findByRole('heading', { name: /^jump$/i })).toBeInTheDocument();
    expect(screen.getByText('/dʒˈʌmp/')).toBeInTheDocument();

    // Log slip 1-click -> shows pluralized count next to the word and allows logging multiple times
    const main = screen.getByRole('main');
    await user.click(
      within(main).getByRole('button', { name: /\+ Log Slip/i }),
    );
    expect(await within(main).findByText(/^1 slip$/i)).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByText(/^1 slip$/i)).toBeInTheDocument();

    await user.click(
      within(main).getByRole('button', { name: /\+ Log Slip/i }),
    );
    expect(await within(main).findByText(/^2 slips$/i)).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByText(/^2 slips$/i)).toBeInTheDocument();
    expect(screen.queryByText(/In Slip Log/i)).not.toBeInTheDocument();

    // Toggle inflections (e.g. jumps / jumping from transcripts)
    const inflectionsToggle = screen.getByRole('checkbox', { name: /Include inflections/i });
    await user.click(inflectionsToggle);

    // Open single inline player on first example
    const playBtns = await screen.findAllByRole('button', { name: /^Play$/i });
    expect(playBtns.length).toBeGreaterThan(0);
    await user.click(playBtns[0]);
    expect(await screen.findByRole('button', { name: /0\.75x/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Close Player/i })).toBeInTheDocument();
  });

  it('5. Shows quiet empty state when word is in en_UK.txt but has zero spoken transcript matches', async () => {
    const user = userEvent.setup();
    renderApp(['/dictionary']);

    const searchInput = await screen.findByLabelText(/Search dictionary/i);
    await user.type(searchInput, 'xylophone');
    await user.click(await screen.findByRole('option', { name: /xylophone/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /xylophone/i })).toBeInTheDocument();
    });
    expect(screen.getByText('/zˈaɪləfəʊn/')).toBeInTheDocument();
    expect(screen.getByText(/No spoken clips in your videos yet/i)).toBeInTheDocument();
  });

  it('5b. Debounces typed words into results, caps suggestions to 5 scrollable rows, and dismisses on outside click', async () => {
    const user = userEvent.setup();
    renderApp(['/dictionary']);

    const searchInput = await screen.findByLabelText(/Search dictionary/i);
    await user.type(searchInput, 'world');

    // The result is shown after the debounce without selecting a suggestion.
    const worldHeading = await screen.findByRole('heading', { name: /^world$/i });
    expect(worldHeading).toBeInTheDocument();

    const listbox = screen.getByRole('listbox', { name: /Dictionary suggestions/i });
    expect(listbox).toHaveClass('max-h-[202px]');
    expect(listbox).toHaveClass('overflow-y-auto');

    // Clicking the page in general (not just an option) dismisses the suggestions.
    await user.click(worldHeading);
    expect(
      screen.queryByRole('listbox', { name: /Dictionary suggestions/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^world$/i })).toBeInTheDocument();
  });

  it('6. Transcribes full sentences to IPA including punctuation, contractions, and hyphenated compounds', () => {
    const index = buildDictionaryIndex(SAMPLE_EN_UK);
    const ipa = transcribeTextToIpa(index, "You've got tall-fast jumps, ok!");
    expect(ipa).toBe('/jˈuːv got tˈɔːl-fˈɑːst dʒˈʌmps, əʊkˈeɪ!/');
  });

  it('7. Looks up possessives and regular -s, -ed, -ing inflections cleanly', () => {
    const index = buildDictionaryIndex([
      'cat\t/kˈæt/',
      'jump\t/dʒˈʌmp/',
      'save\t/sˈeɪv/',
      'stop\t/stˈɒp/',
      'try\t/trˈaɪ/',
      'make\t/mˈeɪk/',
      'run\t/rˈʌn/',
    ].join('\n'));

    expect(lookupWord(index, "cat's")?.variants).toEqual(['/kˈæt/']);
    expect(lookupWord(index, 'cats')?.variants).toEqual(['/kˈæt/']);
    expect(lookupWord(index, 'tries')?.variants).toEqual(['/trˈaɪ/']);
    expect(lookupWord(index, 'jumped')?.variants).toEqual(['/dʒˈʌmp/']);
    expect(lookupWord(index, 'saved')?.variants).toEqual(['/sˈeɪv/']);
    expect(lookupWord(index, 'stopped')?.variants).toEqual(['/stˈɒp/']);
    expect(lookupWord(index, 'tried')?.variants).toEqual(['/trˈaɪ/']);
    expect(lookupWord(index, 'making')?.variants).toEqual(['/mˈeɪk/']);
    expect(lookupWord(index, 'running')?.variants).toEqual(['/rˈʌn/']);
  });

  it('8. WordQuickPopover formats singular (1 clip) vs plural (N clips) accurately', async () => {
    const corpus = getCorpusIndex();
    const oneClipWord = Array.from(corpus.counts.entries()).find(([, c]) => c === 1)?.[0];
    const multiClipEntry = Array.from(corpus.counts.entries()).find(([, c]) => c === 2)
      ?? Array.from(corpus.counts.entries()).find(([, c]) => c > 1);
    expect(oneClipWord).toBeTruthy();
    expect(multiClipEntry).toBeTruthy();

    const { rerender } = render(
      <ThemeProvider>
        <MemoryRouter>
          <WordQuickPopover word={oneClipWord!} onClose={() => {}} />
        </MemoryRouter>
      </ThemeProvider>,
    );

    expect(
      await screen.findByRole('button', { name: /Open in Dictionary \(1 clip\)/i }),
    ).toBeInTheDocument();

    rerender(
      <ThemeProvider>
        <MemoryRouter>
          <WordQuickPopover word={multiClipEntry![0]} onClose={() => {}} />
        </MemoryRouter>
      </ThemeProvider>,
    );

    expect(
      await screen.findByRole('button', {
        name: new RegExp(`Open in Dictionary \\(${multiClipEntry![1]} clips\\)`, 'i'),
      }),
    ).toBeInTheDocument();
  });

  it('9. Collapses spoken examples to 5 by default and toggles expand/collapse', async () => {
    const user = userEvent.setup();
    const corpus = getCorpusIndex();
    const candidate =
      Array.from(corpus.counts.keys()).find((w) => findSpokenExamples(w).exact.length > 5) ??
      'the';
    const totalExact = findSpokenExamples(candidate).exact.length;
    expect(totalExact).toBeGreaterThan(5);

    renderApp([`/dictionary?word=${encodeURIComponent(candidate)}`]);

    expect(
      await screen.findByRole('heading', { name: new RegExp(`^${candidate}$`, 'i') }),
    ).toBeInTheDocument();

    const initialPlayButtons = screen.getAllByRole('button', { name: /^Play$/i });
    expect(initialPlayButtons).toHaveLength(5);

    const expandBtn = screen.getByRole('button', {
      name: new RegExp(`Show all ${totalExact} examples \\(${totalExact - 5} more\\)`, 'i'),
    });
    await user.click(expandBtn);

    expect(screen.getAllByRole('button', { name: /^Play$/i })).toHaveLength(totalExact);
    const collapseBtn = screen.getByRole('button', { name: /Show fewer \(top 5\)/i });
    await user.click(collapseBtn);

    expect(screen.getAllByRole('button', { name: /^Play$/i })).toHaveLength(5);
  });

  it('10. Renders YouGlish UK Accent player above spoken examples and wires controls to YG.Widget', async () => {
    const user = userEvent.setup();

    interface CapturedYGOpts {
      components?: number;
      autoStart?: number;
      events?: {
        onFetchDone?: (ev: { totalResult?: number }) => void;
        onVideoChange?: (ev: { trackNumber?: number }) => void;
        onPlayerStateChange?: (ev: { state?: number }) => void;
        onSpeedChange?: (ev: { speed?: number }) => void;
      };
    }

    const captured: { opts?: CapturedYGOpts } = {};

    const spies = {
      fetch: vi.fn(),
      next: vi.fn(),
      previous: vi.fn(),
      replay: vi.fn(),
      play: vi.fn(),
      pause: vi.fn(),
      move: vi.fn(),
      setSpeed: vi.fn(),
      close: vi.fn(),
    };

    class FakeYGWidget {
      constructor(_el: HTMLElement | string, opts: CapturedYGOpts) {
        captured.opts = opts;
      }
      fetch = spies.fetch;
      next = spies.next;
      previous = spies.previous;
      replay = spies.replay;
      play = spies.play;
      pause = spies.pause;
      move = spies.move;
      setSpeed = spies.setSpeed;
      close = spies.close;
    }

    window.YG = {
      Widget: FakeYGWidget as unknown as NonNullable<typeof window.YG>['Widget'],
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
    };

    renderApp(['/dictionary?word=world']);

    const ygHeading = await screen.findByRole('heading', { name: /YouGlish · UK Accent/i });
    const examplesHeading = screen.getByRole('heading', {
      name: /Spoken Examples from Your Videos/i,
    });

    // YouGlish UK Accent card must appear above Spoken Examples in DOM order
    expect(
      ygHeading.compareDocumentPosition(examplesHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await waitFor(() => {
      expect(spies.fetch).toHaveBeenCalledWith('world', 'english', 'uk');
    });

    expect(captured.opts?.autoStart).toBe(0);
    // components must include Caption (8) and All Captions (8192)
    expect((captured.opts?.components ?? 0) & 8).toBe(8);
    expect((captured.opts?.components ?? 0) & 8192).toBe(8192);

    act(() => {
      captured.opts?.events?.onFetchDone?.({ totalResult: 12 });
      captured.opts?.events?.onVideoChange?.({ trackNumber: 1 });
    });

    expect(await screen.findByText('1 / 12')).toBeInTheDocument();

    const prevBtn = screen.getByRole('button', { name: /Previous YouGlish clip/i });
    const nextBtn = screen.getByRole('button', { name: /Next YouGlish clip/i });
    const repeatBtn = screen.getByRole('button', { name: /Repeat YouGlish clip/i });
    const rewindBtn = screen.getByRole('button', { name: /Rewind YouGlish 5 seconds/i });
    const playBtn = screen.getByRole('button', { name: /Play YouGlish clip/i });
    const slowBtn = screen.getByRole('button', { name: /YouGlish speed 0\.75/i });

    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();
    expect(spies.play).not.toHaveBeenCalled();

    await user.click(nextBtn);
    expect(spies.next).toHaveBeenCalledTimes(1);

    // Moving to the next clip starts playing it automatically.
    act(() => {
      captured.opts?.events?.onVideoChange?.({ trackNumber: 2 });
    });
    expect(await screen.findByText('2 / 12')).toBeInTheDocument();
    expect(spies.play).toHaveBeenCalledTimes(1);

    await user.click(repeatBtn);
    await user.click(rewindBtn);
    await user.click(playBtn);
    await user.click(slowBtn);

    expect(spies.replay).toHaveBeenCalledTimes(1);
    expect(spies.move).toHaveBeenCalledWith(-5);
    expect(spies.play).toHaveBeenCalledTimes(2);
    expect(spies.setSpeed).toHaveBeenCalledWith(0.75);

    expect(prevBtn).toBeEnabled();
    await user.click(prevBtn);
    expect(spies.previous).toHaveBeenCalledTimes(1);
  });
});
