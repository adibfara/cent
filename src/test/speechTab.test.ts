import { describe, expect, it } from 'vitest';
import { buildDictionaryIndex } from '../core/dictionary/dictionaryService';
import { buildSpeechTabSegments, splitOrthographicSyllables } from '../core/notation/speechTab';

const TEST_DICT = buildDictionaryIndex([
  'tall\t/tˈɔːl/',
  'fast\t/fˈɑːst/',
  'about\t/ɐbˈaʊt/',
  'platform\t/plˈætfɔːm/',
  'control\t/kəntrˈəʊl/',
  'simple\t/sˈɪmpəl/',
  'apple\t/ˈæpl̩/',
  'tea\t/tˈiː/',
  'coffee\t/kˈɒfi/',
].join('\n'));

describe('Deterministic Speech Tab Engine', () => {
  it('splits orthographic syllables cleanly and aligns primary stress from en_UK.txt', () => {
    expect(splitOrthographicSyllables('about').length).toBe(2);
    expect(splitOrthographicSyllables('platform').length).toBe(2);
    expect(splitOrthographicSyllables('control').length).toBe(2);

    const segs = buildSpeechTabSegments({
      text: 'I think about platform control.',
      matches: {
        'glottal-t': ['about', 'platform'],
        aspiration: ['platform', 'control'],
      },
      activeFeat: 'aspiration',
      mode: 'rhythm',
      dictIndex: TEST_DICT,
    });

    const words = segs.filter((s) => s.kind === 'word');
    const about = words.find((w) => w.normalized === 'about')!;
    expect(about.stressSpan).toEqual({ kind: 'syllable', start: 1, end: 5 });

    const platform = words.find((w) => w.normalized === 'platform')!;
    expect(platform.stressSpan).toEqual({ kind: 'syllable', start: 0, end: 4 });
    expect(platform.cues).toEqual([{ feature: 'aspiration', pos: 1, symbol: 'ʰ' }]);

    const control = words.find((w) => w.normalized === 'control')!;
    expect(control.stressSpan).toEqual({ kind: 'syllable', start: 3, end: 7 });
    expect(control.cues).toEqual([{ feature: 'aspiration', pos: 4, symbol: 'ʰ' }]);
  });

  it('dims weak forms including or/you mid-clause while excluding clause-final & prevocalic the/to', () => {
    const segs = buildSpeechTabSegments({
      text: 'Tea or coffee? Do you know the apple and to you.',
      matches: {},
      activeFeat: 'weak-forms',
      mode: 'rhythm',
      dictIndex: TEST_DICT,
    });

    const words = segs.filter((s) => s.kind === 'word');
    expect(words.find((w) => w.normalized === 'or')?.isWeakForm).toBe(true);
    expect(words[4]?.normalized).toBe('you');
    expect(words[4]?.isWeakForm).toBe(true);
    // Prevocalic 'the' before 'apple' is NOT weak form
    expect(words.find((w) => w.normalized === 'the')?.isWeakForm).toBe(false);
    // 'and' and 'to' mid-clause ARE weak forms
    expect(words.find((w) => w.normalized === 'and')?.isWeakForm).toBe(true);
    expect(words.find((w) => w.normalized === 'to')?.isWeakForm).toBe(true);
    // Clause-final 'you' before '.' is NOT weak form
    expect(words[words.length - 1]?.normalized).toBe('you');
    expect(words[words.length - 1]?.isWeakForm).toBe(false);
  });

  it('applies active-only cues in Rhythm mode and all 4 cues in Full Cues mode', () => {
    const matches = {
      'dark-l': ['tall'],
      aspiration: ['tall'],
      clipping: ['fast', 'about'],
      'glottal-t': ['about'],
    };

    const rhythmSegs = buildSpeechTabSegments({
      text: 'tall fast about',
      matches,
      activeFeat: 'clipping',
      mode: 'rhythm',
      dictIndex: TEST_DICT,
    });

    const rhythmTall = rhythmSegs.find((s) => s.kind === 'word' && s.normalized === 'tall');
    const rhythmFast = rhythmSegs.find((s) => s.kind === 'word' && s.normalized === 'fast');
    expect(rhythmTall?.kind === 'word' && rhythmTall.cues).toEqual([]);
    expect(rhythmFast?.kind === 'word' && rhythmFast.cues).toEqual([
      { feature: 'clipping', pos: 2, symbol: '¦' },
    ]);

    const fullSegs = buildSpeechTabSegments({
      text: 'tall fast about',
      matches,
      activeFeat: 'clipping',
      mode: 'full',
      dictIndex: TEST_DICT,
    });

    const fullTall = fullSegs.find((s) => s.kind === 'word' && s.normalized === 'tall');
    const fullAbout = fullSegs.find((s) => s.kind === 'word' && s.normalized === 'about');
    expect(fullTall?.kind === 'word' && fullTall.cues.map((c) => c.symbol)).toEqual(['ʰ', 'ɫ']);
    expect(fullAbout?.kind === 'word' && fullAbout.cues.map((c) => c.symbol)).toEqual(['¦', 'ʔ']);
  });
});
