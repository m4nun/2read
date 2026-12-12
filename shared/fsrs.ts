import type { FSRSRating, FSRSState, Lexeme } from './types';

/**
 * Pure, zero-dependency FSRS-5 implementation optimized for Cloudflare Workers & browsers.
 * Default weights from the FSRS-5 specification.
 */
const W = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575,
  0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
] as const;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const DECAY = -0.5;
const FACTOR = 19 / 81; // 0.9^(-1/DECAY) - 1
const REQUEST_RETENTION = 0.9;
const MAX_INTERVAL_DAYS = 365;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function createInitialFSRS(nowMs: number = Date.now()): FSRSState {
  return {
    stability: 0,
    difficulty: 5.0,
    dueAt: nowMs,
    reps: 0,
    lapses: 0,
    state: 0,
    lastReviewAt: null,
  };
}

export function computeRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0 || elapsedDays <= 0) return 1;
  return Math.pow(1 + FACTOR * (elapsedDays / stability), DECAY);
}

function nextIntervalDays(stability: number): number {
  const raw = (stability / FACTOR) * (Math.pow(REQUEST_RETENTION, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, MAX_INTERVAL_DAYS);
}

function initDifficulty(rating: FSRSRating): number {
  return clamp(W[4] - Math.exp(W[5] * (rating - 1)) + 1, 1, 10);
}

function initStability(rating: FSRSRating): number {
  return Math.max(0.1, W[rating - 1]);
}

function nextDifficulty(d: number, rating: FSRSRating): number {
  const delta = -W[6] * (rating - 3);
  const damped = d + delta * ((10 - d) / 9);
  const meanReverted = W[7] * initDifficulty(4) + (1 - W[7]) * damped;
  return clamp(meanReverted, 1, 10);
}

function nextRecallStability(d: number, s: number, r: number, rating: FSRSRating): number {
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  const inc =
    Math.exp(W[8]) *
    (11 - d) *
    Math.pow(s, -W[9]) *
    (Math.exp((1 - r) * W[10]) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (1 + inc));
}

function nextForgetStability(d: number, s: number, r: number): number {
  return Math.max(
    0.1,
    Math.min(
      s,
      W[11] *
        Math.pow(d, -W[12]) *
        (Math.pow(s + 1, W[13]) - 1) *
        Math.exp((1 - r) * W[14])
    )
  );
}

export interface ReviewOutcome {
  nextState: FSRSState;
  intervalDays: number;
  graduatedToKnown: boolean;
}

/**
 * Schedules the next FSRS state given a rating:
 * 1 = Again, 2 = Hard, 3 = Good, 4 = Easy
 */
export function scheduleFSRS(
  current: FSRSState,
  rating: FSRSRating,
  nowMs: number = Date.now()
): ReviewOutcome {
  const elapsedDays = current.lastReviewAt
    ? Math.max(0, (nowMs - current.lastReviewAt) / DAY_MS)
    : 0;

  let stability: number;
  let difficulty: number;
  let state: 0 | 1 | 2 | 3 = current.state;
  let lapses = current.lapses;
  const reps = current.reps + 1;
  let dueAt: number;
  let intervalDays = 0;

  if (current.state === 0 || current.stability <= 0) {
    // New card
    stability = initStability(rating);
    difficulty = initDifficulty(rating);
    if (rating === 1) {
      state = 1;
      dueAt = nowMs + 5 * MINUTE_MS;
    } else if (rating === 2) {
      state = 1;
      dueAt = nowMs + 15 * MINUTE_MS;
    } else {
      state = 2;
      intervalDays = nextIntervalDays(stability);
      dueAt = nowMs + intervalDays * DAY_MS;
    }
  } else {
    const r = computeRetrievability(elapsedDays, current.stability);
    difficulty = nextDifficulty(current.difficulty, rating);

    if (rating === 1) {
      lapses += 1;
      stability = nextForgetStability(difficulty, current.stability, r);
      state = 3;
      dueAt = nowMs + 10 * MINUTE_MS;
      intervalDays = 0;
    } else {
      stability = nextRecallStability(difficulty, current.stability, r, rating);
      state = 2;
      intervalDays = nextIntervalDays(stability);
      dueAt = nowMs + intervalDays * DAY_MS;
    }
  }

  // Graduate to KNOWN once stability >= 14 days and reps >= 3 with Good/Easy
  const graduatedToKnown =
    rating >= 3 && state === 2 && reps >= 3 && stability >= 14;

  return {
    nextState: {
      stability: Number(stability.toFixed(4)),
      difficulty: Number(difficulty.toFixed(4)),
      dueAt,
      reps,
      lapses,
      state,
      lastReviewAt: nowMs,
    },
    intervalDays,
    graduatedToKnown,
  };
}

/**
 * Preview human-readable intervals for the 4 FSRS rating buttons.
 */
export function previewIntervals(
  current: FSRSState,
  nowMs: number = Date.now()
): Record<FSRSRating, string> {
  const fmt = (rating: FSRSRating): string => {
    const out = scheduleFSRS(current, rating, nowMs);
    const diffMs = Math.max(0, out.nextState.dueAt - nowMs);
    if (diffMs < 3_600_000) return `${Math.max(1, Math.round(diffMs / 60_000))}m`;
    if (diffMs < DAY_MS) return `${Math.round(diffMs / 3_600_000)}h`;
    const days = Math.round(diffMs / DAY_MS);
    if (days >= 30) return `${(days / 30).toFixed(1)}mo`;
    return `${days}d`;
  };
  return { 1: fmt(1), 2: fmt(2), 3: fmt(3), 4: fmt(4) };
}

/**
 * Rank due lexemes for the 5-minute daily review queue (capped 10–15 cards).
 * Repeat Offenders (lookupCount >= 2) are boosted to the front.
 */
export function prioritizeReviewQueue(
  lexemes: Lexeme[],
  dailyCap: number = 15,
  nowMs: number = Date.now()
): Lexeme[] {
  const cap = clamp(dailyCap, 5, 30);
  const due = lexemes.filter(
    (l) => l.status !== 'UNKNOWN' && l.fsrs.dueAt <= nowMs
  );

  due.sort((a, b) => {
    const aRepeat = a.lookupCount >= 2 ? 1 : 0;
    const bRepeat = b.lookupCount >= 2 ? 1 : 0;
    if (aRepeat !== bRepeat) return bRepeat - aRepeat;
    if (a.lookupCount !== b.lookupCount) return b.lookupCount - a.lookupCount;
    return a.fsrs.dueAt - b.fsrs.dueAt;
  });

  return due.slice(0, cap);
}

/**
 * Cards with >= 3 reps and stability >= 7 days are eligible for Fresh Context Verification
 * (a brand-new sentence generated by AI to verify transfer across contexts).
 */
export function isFreshContextEligible(fsrs: FSRSState): boolean {
  return fsrs.reps >= 3 && fsrs.stability >= 7;
}
