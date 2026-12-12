import { describe, it, expect } from 'vitest';
import {
  normalizeLemma,
  buildClozeSentence,
  computeComprehensionScore,
  extractSentenceAtOffset,
} from '../shared/text';

describe('normalizeLemma', () => {
  it('lowercases and trims surrounding noise', () => {
    expect(normalizeLemma('  Running  ')).toBe('runn');
    expect(normalizeLemma('“Hello,”')).toBe('hello');
    expect(normalizeLemma('...Entrenched!')).toBe('entrench');
  });

  it('keeps multi-word phrases intact and normalized', () => {
    expect(normalizeLemma('  Give   Up  ')).toBe('give up');
    expect(normalizeLemma('Running late')).toBe('running late');
  });

  it('returns an empty string for empty or punctuation-only input', () => {
    expect(normalizeLemma('')).toBe('');
    expect(normalizeLemma('   ')).toBe('');
    expect(normalizeLemma('!!!')).toBe('');
  });

  it('converts -ies plurals to -y', () => {
    expect(normalizeLemma('stories')).toBe('story');
    expect(normalizeLemma('anxieties')).toBe('anxiety');
  });

  it('strips -ing from longer words', () => {
    expect(normalizeLemma('studying')).toBe('study');
    expect(normalizeLemma('walking')).toBe('walk');
  });

  it('strips -ed but preserves words ending in -eed', () => {
    expect(normalizeLemma('watched')).toBe('watch');
    expect(normalizeLemma('indeed')).toBe('indeed');
  });

  it('handles -es plurals after sibilants', () => {
    expect(normalizeLemma('boxes')).toBe('box');
    expect(normalizeLemma('watches')).toBe('watch');
  });

  it('strips a simple plural -s but preserves -ss', () => {
    expect(normalizeLemma('makes')).toBe('make');
    expect(normalizeLemma('business')).toBe('business');
    expect(normalizeLemma('class')).toBe('class');
  });

  it('leaves short words and unchanged forms alone', () => {
    expect(normalizeLemma('cat')).toBe('cat');
    expect(normalizeLemma('read')).toBe('read');
    expect(normalizeLemma('children')).toBe('children');
  });
});

describe('buildClozeSentence', () => {
  it('masks an exact word with a blank', () => {
    expect(
      buildClozeSentence(
        'Central banks raise interest rates to cool down entrenched inflation.',
        'entrenched'
      )
    ).toBe('Central banks raise interest rates to cool down _______ inflation.');
  });

  it('matches terms case-insensitively', () => {
    expect(buildClozeSentence('Inflation is stubborn.', 'Inflation')).toBe(
      '_______ is stubborn.'
    );
    expect(buildClozeSentence('Inflation is stubborn.', 'inflation')).toBe(
      '_______ is stubborn.'
    );
  });

  it('masks a multi-word phrase as a single blank', () => {
    expect(buildClozeSentence('They decided to give up the plan entirely.', 'give up')).toBe(
      'They decided to _______ the plan entirely.'
    );
  });

  it('falls back to stems for inflected forms', () => {
    expect(buildClozeSentence('She was running through the park.', 'run')).toBe(
      'She was _______ through the park.'
    );
  });

  it('normalizes whitespace before masking', () => {
    expect(buildClozeSentence('  Hello    world  ', 'world')).toBe('Hello _______');
  });

  it('only masks the first occurrence', () => {
    expect(buildClozeSentence('The term repeats: term after term.', 'term')).toBe(
      'The _______ repeats: term after term.'
    );
  });

  it('appends a blank when the term cannot be found', () => {
    expect(buildClozeSentence('A short sentence.', 'elephant')).toBe(
      'A short sentence. [_______]'
    );
  });

  it('does not throw on regex metacharacters in the term', () => {
    const result = buildClozeSentence('Use C++ for speed.', 'C++');
    expect(result).toBe('Use C++ for speed. [_______]');
  });

  it('returns empty input unchanged', () => {
    expect(buildClozeSentence('', 'word')).toBe('');
    expect(buildClozeSentence('Sentence.', '')).toBe('Sentence.');
  });
});

describe('computeComprehensionScore', () => {
  it('returns a perfect score for empty text', () => {
    expect(computeComprehensionScore('', new Set(), new Set())).toEqual({
      totalWords: 0,
      uniqueWords: 0,
      knownPercentage: 100,
      learningMatches: 0,
      unknownHardWords: [],
    });
  });

  it('counts stopwords as known and reports unknown words', () => {
    const score = computeComprehensionScore(
      'The feline rested on the carpet.',
      new Set(),
      new Set()
    );
    expect(score.totalWords).toBe(6);
    expect(score.knownPercentage).toBe(50);
    expect(score.learningMatches).toBe(0);
    expect(score.unknownHardWords).toEqual(['feline', 'rested', 'carpet']);
    expect(score.uniqueWords).toBe(5);
  });

  it('credits known lemmas for inflected forms', () => {
    const score = computeComprehensionScore(
      'Reading stories quickly.',
      new Set(['read', 'story']),
      new Set()
    );
    expect(score.totalWords).toBe(3);
    expect(score.knownPercentage).toBe(67);
    expect(score.unknownHardWords).toEqual(['quickly']);
  });

  it('tracks learning matches without counting them as known', () => {
    const score = computeComprehensionScore(
      'The luminous horizon was luminous again.',
      new Set(),
      new Set(['luminous'])
    );
    expect(score.totalWords).toBe(6);
    expect(score.learningMatches).toBe(2);
    expect(score.knownPercentage).toBe(50);
    expect(score.unknownHardWords).toEqual(['horizon']);
  });

  it('treats learning status as higher priority than known status', () => {
    const score = computeComprehensionScore(
      'The luminous glow.',
      new Set(['luminous']),
      new Set(['luminous'])
    );
    expect(score.learningMatches).toBe(1);
    expect(score.knownPercentage).toBe(33);
    expect(score.unknownHardWords).toEqual(['glow']);
  });

  it('counts short words as known regardless of the bank', () => {
    const score = computeComprehensionScore('The zzz and qqq.', new Set(), new Set());
    expect(score.knownPercentage).toBe(100);
    expect(score.unknownHardWords).toEqual([]);
  });

  it('matches known words case-insensitively', () => {
    const score = computeComprehensionScore(
      'The entrenched bureaucracy persisted.',
      new Set(['entrenched']),
      new Set()
    );
    expect(score.unknownHardWords).toEqual(['bureaucracy', 'persisted']);
    expect(score.knownPercentage).toBe(50);
  });

  it('reports at most 12 hard words, most frequent first', () => {
    const tokens = [
      'abalone',
      'barnacle',
      'cormorant',
      'dromedary',
      'eucalyptus',
      'flamingo',
      'gargantuan',
      'hieroglyph',
      'incandescent',
      'jackrabbit',
      'kaleidoscope',
      'labyrinth',
      'mammoth',
      'nectarine',
    ];
    const text = tokens
      .map((token, i) => Array.from({ length: tokens.length - i }, () => token).join(' '))
      .join(' ');

    const score = computeComprehensionScore(text, new Set(), new Set());
    expect(score.unknownHardWords).toHaveLength(12);
    expect(score.unknownHardWords[0]).toBe('abalone');
    expect(score.unknownHardWords).not.toContain('mammoth');
    expect(score.unknownHardWords).not.toContain('nectarine');
    expect(score.knownPercentage).toBe(0);
  });

  it('counts every occurrence toward totalWords', () => {
    const score = computeComprehensionScore('glow glow glow', new Set(['glow']), new Set());
    expect(score.totalWords).toBe(3);
    expect(score.uniqueWords).toBe(1);
    expect(score.knownPercentage).toBe(100);
  });
});

describe('extractSentenceAtOffset', () => {
  it('returns an empty string for empty input', () => {
    expect(extractSentenceAtOffset('', 0)).toBe('');
    expect(extractSentenceAtOffset('   ', 10)).toBe('');
  });

  it('returns the whole cleaned paragraph when it is short', () => {
    expect(extractSentenceAtOffset('  Hello   world.  Again  here. ', 0)).toBe(
      'Hello world. Again here.'
    );
  });

  const first =
    'The first sentence is deliberately padded with a good number of extra words so that the paragraph grows well beyond the early-return threshold for testing.';
  const second =
    'The second sentence carries the particular word we want to locate inside this longer paragraph of sample prose.';
  const third =
    'A third sentence closes things out with even more padding and enough words to keep the total comfortably long.';
  const paragraph = `${first} ${second} ${third}`;

  it('extracts the sentence surrounding a mid-paragraph offset', () => {
    const offset = paragraph.indexOf('particular');
    expect(extractSentenceAtOffset(paragraph, offset)).toBe(second);
  });

  it('extracts the first sentence from offset zero', () => {
    expect(extractSentenceAtOffset(paragraph, 0)).toBe(first);
  });

  it('extracts the final sentence near the end', () => {
    const offset = paragraph.indexOf('comfortably');
    expect(extractSentenceAtOffset(paragraph, offset)).toBe(third);
  });

  it('clamps out-of-range offsets safely', () => {
    expect(extractSentenceAtOffset(paragraph, 99_999)).toBe(third);
    expect(extractSentenceAtOffset(paragraph, -500)).toBe(first);
  });
});
