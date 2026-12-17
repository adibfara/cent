import { beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
import { getCorpusIndex } from '../core/dictionary/corpusIndex';
import { resetBootPromiseForTests } from '../core/seed/seedDatabase';
import { WordQuickPopover } from '../features/dictionary/WordQuickPopover';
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
  setDictionaryDataForTests(SAMPLE_EN_UK, {
    customword: '/kˈʌstəm/',
  });
  await db.delete();
  await db.open();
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

    const searchInput = await screen.findByLabelText(/Search Modern RP dictionary/i);
    await user.type(searchInput, 'jump');

    const listbox = await screen.findByRole('listbox', { name: /Dictionary suggestions/i });
    expect(listbox).toBeInTheDocument();

    // Select 'jump'
    await user.click(screen.getByRole('option', { name: /^jump\b/i }));

    expect(await screen.findByRole('heading', { name: /^jump$/i })).toBeInTheDocument();
    expect(screen.getByText('/dʒˈʌmp/')).toBeInTheDocument();

    // Log slip 1-click -> updates to 'In Slip Log'
    await user.click(
      within(screen.getByRole('main')).getByRole('button', { name: /\+ Log Slip/i }),
    );
    expect(await screen.findByText(/In Slip Log/i)).toBeInTheDocument();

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

    const searchInput = await screen.findByLabelText(/Search Modern RP dictionary/i);
    await user.type(searchInput, 'xylophone');
    await user.click(await screen.findByRole('option', { name: /xylophone/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /xylophone/i })).toBeInTheDocument();
    });
    expect(screen.getByText('/zˈaɪləfəʊn/')).toBeInTheDocument();
    expect(screen.getByText(/No spoken clips in your videos yet/i)).toBeInTheDocument();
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
});
