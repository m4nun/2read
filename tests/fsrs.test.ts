import { describe, it, expect } from 'vitest';
import {
  createInitialFSRS,
  scheduleFSRS,
  previewIntervals,
  prioritizeReviewQueue,
  isFreshContextEligible,
} from '../shared/fsrs';
import type { FSRSState, Lexeme, WordStatus } from '../shared/types';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const MINUTE = 60_000;

function makeState(overrides: Partial<FSRSState> = {}): FSRSState {
  return {
    stability: 10,
    difficulty: 5,
    dueAt: NOW,
    reps: 2,
    lapses: 0,
    state: 2,
    lastReviewAt: NOW - DAY,
    ...overrides,
  };
}

let seq = 0;
function makeLexeme(overrides: Partial<Lexeme> = {}): Lexeme {
  seq += 1;
  const base: Lexeme = {
    id: `lex-${seq}`,
    term: `term${seq}`,
    lemma: `term${seq}`,
    status: 'LEARNING',
    lookupCount: 0,
    contextualDefinition: 'a contextual definition',
    simpleEnglish: 'a simple gloss',
    nativeGloss: 'คำแปล',
    nativeLang: 'th',
    exampleSentence: 'An example sentence.',
    fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - MINUTE },
    masteredAt: null,
    createdAt: NOW - 10 * DAY,
    updatedAt: NOW - DAY,
  };
  return { ...base, ...overrides };
}

describe('createInitialFSRS', () => {
  it('creates a brand-new card due immediately', () => {
    expect(createInitialFSRS(NOW)).toEqual({
      stability: 0,
      difficulty: 5,
      dueAt: NOW,
      reps: 0,
      lapses: 0,
      state: 0,
      lastReviewAt: null,
    });
  });

  it('uses the supplied clock for dueAt', () => {
    expect(createInitialFSRS(NOW + 12_345).dueAt).toBe(NOW + 12_345);
  });
});

describe('scheduleFSRS — new cards', () => {
  it('Again schedules a 5-minute learning step', () => {
    const out = scheduleFSRS(createInitialFSRS(NOW), 1, NOW);
    expect(out.nextState.state).toBe(1);
    expect(out.nextState.reps).toBe(1);
    expect(out.nextState.lapses).toBe(0);
    expect(out.nextState.dueAt).toBe(NOW + 5 * MINUTE);
    expect(out.intervalDays).toBe(0);
    expect(out.graduatedToKnown).toBe(false);
  });

  it('Hard schedules a 15-minute learning step', () => {
    const out = scheduleFSRS(createInitialFSRS(NOW), 2, NOW);
    expect(out.nextState.state).toBe(1);
    expect(out.nextState.dueAt).toBe(NOW + 15 * MINUTE);
    expect(out.intervalDays).toBe(0);
    expect(out.graduatedToKnown).toBe(false);
  });

  it('Good sends a new card straight to review (~3 days)', () => {
    const out = scheduleFSRS(createInitialFSRS(NOW), 3, NOW);
    expect(out.nextState.state).toBe(2);
    expect(out.intervalDays).toBe(3);
    expect(out.nextState.dueAt).toBe(NOW + 3 * DAY);
    expect(out.graduatedToKnown).toBe(false);
  });

  it('Easy sends a new card straight to review (~16 days)', () => {
    const out = scheduleFSRS(createInitialFSRS(NOW), 4, NOW);
    expect(out.nextState.state).toBe(2);
    expect(out.intervalDays).toBe(16);
    expect(out.nextState.dueAt).toBe(NOW + 16 * DAY);
  });

  it('seeds difficulty and stability from the rating weight', () => {
    const again = scheduleFSRS(createInitialFSRS(NOW), 1, NOW);
    const easy = scheduleFSRS(createInitialFSRS(NOW), 4, NOW);
    expect(again.nextState.stability).toBeCloseTo(0.4026, 3);
    expect(easy.nextState.stability).toBeCloseTo(15.6911, 3);
    expect(again.nextState.difficulty).toBeGreaterThan(easy.nextState.difficulty);
  });

  it('always stamps lastReviewAt with the review clock', () => {
    const out = scheduleFSRS(createInitialFSRS(NOW), 3, NOW);
    expect(out.nextState.lastReviewAt).toBe(NOW);
    expect(out.nextState.dueAt).toBeGreaterThan(NOW);
  });
});

describe('scheduleFSRS — review cards', () => {
  it('Hard, Good and Easy produce increasing intervals', () => {
    const base = makeState();
    const hard = scheduleFSRS(base, 2, NOW);
    const good = scheduleFSRS(base, 3, NOW);
    const easy = scheduleFSRS(base, 4, NOW);

    expect(hard.intervalDays).toBeGreaterThan(0);
    expect(hard.intervalDays).toBeLessThan(good.intervalDays);
    expect(good.intervalDays).toBeLessThan(easy.intervalDays);
    expect(hard.nextState.state).toBe(2);
    expect(good.nextState.state).toBe(2);
    expect(easy.nextState.state).toBe(2);
    expect(hard.graduatedToKnown).toBe(false);
  });

  it('Again records a lapse, shortens stability and enters relearning', () => {
    const out = scheduleFSRS(makeState({ lapses: 1, stability: 10 }), 1, NOW);
    expect(out.nextState.lapses).toBe(2);
    expect(out.nextState.state).toBe(3);
    expect(out.nextState.stability).toBeLessThan(10);
    expect(out.intervalDays).toBe(0);
    expect(out.nextState.dueAt).toBe(NOW + 10 * MINUTE);
    expect(out.graduatedToKnown).toBe(false);
  });

  it('increments reps on every review', () => {
    expect(scheduleFSRS(makeState({ reps: 5 }), 3, NOW).nextState.reps).toBe(6);
    expect(scheduleFSRS(makeState({ reps: 0 }), 1, NOW).nextState.reps).toBe(1);
  });

  it('treats a state-0 card as new even when other fields are populated', () => {
    const out = scheduleFSRS(
      makeState({ state: 0, stability: 0, reps: 0, lastReviewAt: null }),
      3,
      NOW
    );
    expect(out.nextState.state).toBe(2);
    expect(out.nextState.reps).toBe(1);
    expect(out.intervalDays).toBe(3);
  });
});

describe('scheduleFSRS — graduation to KNOWN', () => {
  it('graduates after a third Good rep with stability >= 14', () => {
    const out = scheduleFSRS(
      makeState({ stability: 14, reps: 2, lastReviewAt: NOW }),
      3,
      NOW
    );
    expect(out.nextState.reps).toBe(3);
    expect(out.nextState.state).toBe(2);
    expect(out.nextState.stability).toBeGreaterThanOrEqual(14);
    expect(out.graduatedToKnown).toBe(true);
  });

  it('also graduates on Easy once the thresholds are met', () => {
    const out = scheduleFSRS(
      makeState({ stability: 14, reps: 2, lastReviewAt: NOW }),
      4,
      NOW
    );
    expect(out.graduatedToKnown).toBe(true);
  });

  it('does not graduate below the stability threshold', () => {
    const out = scheduleFSRS(
      makeState({ stability: 13.9, reps: 2, lastReviewAt: NOW }),
      3,
      NOW
    );
    expect(out.nextState.stability).toBeLessThan(14);
    expect(out.graduatedToKnown).toBe(false);
  });

  it('does not graduate with fewer than 3 reps', () => {
    const out = scheduleFSRS(
      makeState({ stability: 20, reps: 1, lastReviewAt: NOW }),
      3,
      NOW
    );
    expect(out.nextState.reps).toBe(2);
    expect(out.graduatedToKnown).toBe(false);
  });

  it('never graduates on Again or Hard', () => {
    const again = scheduleFSRS(
      makeState({ stability: 30, reps: 5, lastReviewAt: NOW }),
      1,
      NOW
    );
    const hard = scheduleFSRS(
      makeState({ stability: 30, reps: 5, lastReviewAt: NOW }),
      2,
      NOW
    );
    expect(again.graduatedToKnown).toBe(false);
    expect(hard.graduatedToKnown).toBe(false);
  });

  it('does not graduate a card that lapsed into relearning', () => {
    const out = scheduleFSRS(
      makeState({ stability: 30, reps: 4, state: 3, lastReviewAt: NOW }),
      1,
      NOW
    );
    expect(out.nextState.state).toBe(3);
    expect(out.graduatedToKnown).toBe(false);
  });
});

describe('previewIntervals', () => {
  it('shows the exact stepped previews for a new card', () => {
    expect(previewIntervals(createInitialFSRS(NOW), NOW)).toEqual({
      1: '5m',
      2: '15m',
      3: '3d',
      4: '16d',
    });
  });

  it('shows day-scale intervals for a mature review card', () => {
    const preview = previewIntervals(makeState(), NOW);
    expect(preview[1]).toMatch(/^(\d+\.\d|\d+)(m|h|d|mo)$/);
    expect(preview[3]).toMatch(/^\d+d$/);
    expect(Number.parseInt(preview[3], 10)).toBeGreaterThan(1);
  });

  it('returns a string for all four ratings', () => {
    const preview = previewIntervals(makeState({ stability: 0, state: 0 }), NOW);
    for (const rating of [1, 2, 3, 4] as const) {
      expect(typeof preview[rating]).toBe('string');
      expect(preview[rating].length).toBeGreaterThan(0);
    }
  });

  it('caps very long intervals at one year', () => {
    const preview = previewIntervals(
      makeState({ stability: 10_000, lastReviewAt: NOW }),
      NOW
    );
    expect(preview[4]).toBe('12.2mo');
  });
});

describe('prioritizeReviewQueue', () => {
  it('ranks Repeat Offenders ahead of ordinary due cards', () => {
    const ordinary = makeLexeme({ lookupCount: 0, fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - 5 * DAY } });
    const repeat = makeLexeme({ lookupCount: 3, fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - DAY } });
    const repeatSmall = makeLexeme({ lookupCount: 2, fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - 3 * DAY } });

    const queue = prioritizeReviewQueue([ordinary, repeat, repeatSmall], 15, NOW);
    expect(queue.map((l) => l.id)).toEqual([repeat.id, repeatSmall.id, ordinary.id]);
  });

  it('filters out UNKNOWN words and cards that are not yet due', () => {
    const due = makeLexeme({ fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - MINUTE } });
    const future = makeLexeme({ fsrs: { ...createInitialFSRS(NOW), dueAt: NOW + DAY } });
    const unknown = makeLexeme({
      status: 'UNKNOWN',
      fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - DAY },
    });

    const queue = prioritizeReviewQueue([due, future, unknown], 15, NOW);
    expect(queue.map((l) => l.id)).toEqual([due.id]);
  });

  it('includes KNOWN cards that are due for maintenance review', () => {
    const known = makeLexeme({
      status: 'KNOWN' as WordStatus,
      fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - DAY },
    });
    expect(prioritizeReviewQueue([known], 15, NOW)).toHaveLength(1);
  });

  it('orders equal priority by earliest due date', () => {
    const later = makeLexeme({ lookupCount: 1, fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - DAY } });
    const earlier = makeLexeme({ lookupCount: 1, fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - 4 * DAY } });
    const queue = prioritizeReviewQueue([later, earlier], 15, NOW);
    expect(queue.map((l) => l.id)).toEqual([earlier.id, later.id]);
  });

  it('enforces the daily cap', () => {
    const cards = Array.from({ length: 20 }, () =>
      makeLexeme({ fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - DAY } })
    );
    expect(prioritizeReviewQueue(cards, 10, NOW)).toHaveLength(10);
    expect(prioritizeReviewQueue(cards, 15, NOW)).toHaveLength(15);
    expect(prioritizeReviewQueue(cards, 20, NOW)).toHaveLength(20);
  });

  it('clamps the cap to the 5–30 range', () => {
    const cards = Array.from({ length: 40 }, () =>
      makeLexeme({ fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - DAY } })
    );
    expect(prioritizeReviewQueue(cards, 2, NOW)).toHaveLength(5);
    expect(prioritizeReviewQueue(cards, 100, NOW)).toHaveLength(30);
  });

  it('defaults to a 15-card queue', () => {
    const cards = Array.from({ length: 20 }, () =>
      makeLexeme({ fsrs: { ...createInitialFSRS(NOW), dueAt: NOW - DAY } })
    );
    expect(prioritizeReviewQueue(cards, undefined, NOW)).toHaveLength(15);
  });

  it('returns an empty queue when nothing is due', () => {
    const future = makeLexeme({ fsrs: { ...createInitialFSRS(NOW), dueAt: NOW + DAY } });
    expect(prioritizeReviewQueue([future], 15, NOW)).toEqual([]);
    expect(prioritizeReviewQueue([], 15, NOW)).toEqual([]);
  });

  it('does not mutate the caller’s input order', () => {
    const first = makeLexeme({ lookupCount: 0 });
    const second = makeLexeme({ lookupCount: 4 });
    const input = [first, second];
    prioritizeReviewQueue(input, 15, NOW);
    expect(input.map((l) => l.id)).toEqual([first.id, second.id]);
  });
});

describe('isFreshContextEligible', () => {
  it('is eligible at exactly 3 reps and 7 days of stability', () => {
    expect(isFreshContextEligible(makeState({ reps: 3, stability: 7 }))).toBe(true);
  });

  it('is not eligible with fewer than 3 reps', () => {
    expect(isFreshContextEligible(makeState({ reps: 2, stability: 20 }))).toBe(false);
  });

  it('is not eligible below 7 days of stability', () => {
    expect(isFreshContextEligible(makeState({ reps: 3, stability: 6.99 }))).toBe(false);
  });

  it('stays eligible for mature cards', () => {
    expect(isFreshContextEligible(makeState({ reps: 9, stability: 120 }))).toBe(true);
  });
});
