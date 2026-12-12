import { Hono } from 'hono';

import type { ReadingSessionInput, TelemetrySummary } from '../../shared/types';
import type { AppEnv } from '../env';
import { toBookItem } from '../lib/db';
import type { BookRow } from '../lib/db';
import { asString, newId, toFloat, toInt } from '../lib/util';

const DAY_MS = 86_400_000;

interface SessionRow {
  id: string;
  book_id: string;
  book_title: string | null;
  ended_at: number;
  duration_sec: number;
  words_read: number;
  wpm: number;
  lookups_count: number;
}

interface SessionStatsRow {
  total_sessions: number;
  avg_wpm: number | null;
  total_words: number | null;
  total_duration: number | null;
}

interface RecentWpmRow {
  recent_wpm: number | null;
}

interface LexemeCountsRow {
  learning: number | null;
  known: number | null;
  high_priority: number | null;
  due: number | null;
}

interface GrowthRow {
  day: string;
  count: number;
}

export const progressRoutes = new Hono<AppEnv>();

/* ------------------------------------------------------------------ */
/* Reading progress                                                    */
/* ------------------------------------------------------------------ */

progressRoutes.patch('/books/:id/progress', async (c) => {
  const user = c.get('user');

  let body: Record<string, unknown>;
  try {
    const parsed = (await c.req.json()) as unknown;
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const bookId = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT * FROM books WHERE id = ? AND user_id = ? LIMIT 1')
    .bind(bookId, user.id)
    .first<BookRow>();
  if (!existing) return c.json({ error: 'Book not found.' }, 404);

  const progressCfi =
    body.progressCfi === null ? null : asString(body.progressCfi) || null;
  const progressFraction =
    body.progressFraction === undefined
      ? null
      : Math.min(1, Math.max(0, toFloat(body.progressFraction, 0)));
  const currentChapter =
    body.currentChapter === undefined || body.currentChapter === null
      ? null
      : Math.max(0, toInt(body.currentChapter, 0));
  const chapterTitle =
    body.chapterTitle === undefined ? null : asString(body.chapterTitle) || null;
  const wordCount =
    body.wordCount === undefined || body.wordCount === null
      ? null
      : Math.max(0, toInt(body.wordCount, 0));

  const now = Date.now();
  await c.env.DB.prepare(
    `UPDATE books SET
       progress_cfi = COALESCE(?, progress_cfi),
       progress_fraction = COALESCE(?, progress_fraction),
       current_chapter = COALESCE(?, current_chapter),
       chapter_title = COALESCE(?, chapter_title),
       word_count = COALESCE(?, word_count),
       last_opened_at = ?,
       updated_at = ?
     WHERE id = ? AND user_id = ?`
  )
    .bind(
      progressCfi,
      progressFraction,
      currentChapter,
      chapterTitle,
      wordCount,
      now,
      now,
      bookId,
      user.id
    )
    .run();

  const updated = await c.env.DB.prepare('SELECT * FROM books WHERE id = ? AND user_id = ? LIMIT 1')
    .bind(bookId, user.id)
    .first<BookRow>();

  if (!updated) return c.json({ error: 'Book not found.' }, 404);
  return c.json({ book: toBookItem(updated) });
});

/* ------------------------------------------------------------------ */
/* Reading session                                                     */
/* ------------------------------------------------------------------ */

progressRoutes.post('/sessions', async (c) => {
  const user = c.get('user');

  let body: Partial<ReadingSessionInput>;
  try {
    body = (await c.req.json()) as Partial<ReadingSessionInput>;
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const bookId = typeof body.bookId === 'string' ? body.bookId.trim() : '';
  const startedAt = toInt(body.startedAt, 0);
  const endedAt = toInt(body.endedAt, 0);
  const durationSec = toInt(body.durationSec, 0);
  const wordsRead = toInt(body.wordsRead, 0);
  const lookupsCount = Math.max(0, toInt(body.lookupsCount, 0));

  if (!bookId) return c.json({ error: '`bookId` is required.' }, 400);
  if (durationSec <= 0) return c.json({ error: '`durationSec` must be greater than 0.' }, 400);
  if (wordsRead < 0) return c.json({ error: '`wordsRead` must be 0 or greater.' }, 400);

  const book = await c.env.DB.prepare('SELECT id FROM books WHERE id = ? AND user_id = ? LIMIT 1')
    .bind(bookId, user.id)
    .first<{ id: string }>();
  if (!book) return c.json({ error: 'Book not found.' }, 404);

  const wpm = Math.round((wordsRead / Math.max(durationSec, 1)) * 60);
  const id = newId();
  const safeEndedAt = endedAt > 0 ? endedAt : Date.now();
  const safeStartedAt = startedAt > 0 ? startedAt : Math.max(0, safeEndedAt - durationSec * 1000);

  await c.env.DB.prepare(
    `INSERT INTO reading_sessions (
       id, user_id, book_id, started_at, ended_at, duration_sec, words_read, wpm, lookups_count
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, user.id, bookId, safeStartedAt, safeEndedAt, durationSec, wordsRead, wpm, lookupsCount)
    .run();

  return c.json({ ok: true, wpm, sessionId: id });
});

/* ------------------------------------------------------------------ */
/* Telemetry                                                           */
/* ------------------------------------------------------------------ */

function utcDayString(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

progressRoutes.get('/telemetry', async (c) => {
  const user = c.get('user');
  const now = Date.now();
  const growthStart = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate()
  ) - 13 * DAY_MS;

  const [stats, recent, counts, sessionRows, learnedRows, masteredRows] = await Promise.all([
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total_sessions, AVG(wpm) AS avg_wpm,
              SUM(words_read) AS total_words, SUM(duration_sec) AS total_duration
       FROM reading_sessions WHERE user_id = ?`
    )
      .bind(user.id)
      .first<SessionStatsRow>(),
    c.env.DB.prepare(
      `SELECT AVG(wpm) AS recent_wpm FROM (
         SELECT wpm FROM reading_sessions WHERE user_id = ? ORDER BY ended_at DESC LIMIT 10
       )`
    )
      .bind(user.id)
      .first<RecentWpmRow>(),
    c.env.DB.prepare(
      `SELECT
         SUM(CASE WHEN status = 'LEARNING' THEN 1 ELSE 0 END) AS learning,
         SUM(CASE WHEN status = 'KNOWN' THEN 1 ELSE 0 END) AS known,
         SUM(CASE WHEN lookup_count >= 2 THEN 1 ELSE 0 END) AS high_priority,
         SUM(CASE WHEN status != 'UNKNOWN' AND fsrs_due_at <= ? THEN 1 ELSE 0 END) AS due
       FROM lexemes WHERE user_id = ?`
    )
      .bind(now, user.id)
      .first<LexemeCountsRow>(),
    c.env.DB.prepare(
      `SELECT s.id AS id, s.book_id AS book_id, b.title AS book_title,
              s.ended_at AS ended_at, s.duration_sec AS duration_sec,
              s.words_read AS words_read, s.wpm AS wpm, s.lookups_count AS lookups_count
       FROM reading_sessions s
       LEFT JOIN books b ON b.id = s.book_id
       WHERE s.user_id = ?
       ORDER BY s.ended_at DESC
       LIMIT 30`
    )
      .bind(user.id)
      .all<SessionRow>(),
    c.env.DB.prepare(
      `SELECT date(created_at / 1000, 'unixepoch') AS day, COUNT(*) AS count
       FROM lexemes WHERE user_id = ? AND created_at >= ?
       GROUP BY day`
    )
      .bind(user.id, growthStart)
      .all<GrowthRow>(),
    c.env.DB.prepare(
      `SELECT date(mastered_at / 1000, 'unixepoch') AS day, COUNT(*) AS count
       FROM lexemes WHERE user_id = ? AND mastered_at IS NOT NULL AND mastered_at >= ?
       GROUP BY day`
    )
      .bind(user.id, growthStart)
      .all<GrowthRow>(),
  ]);

  const learnedByDay = new Map<string, number>();
  for (const row of learnedRows.results) learnedByDay.set(row.day, row.count);
  const masteredByDay = new Map<string, number>();
  for (const row of masteredRows.results) masteredByDay.set(row.day, row.count);

  const vocabGrowth: TelemetrySummary['vocabGrowth'] = [];
  for (let i = 13; i >= 0; i--) {
    const day = utcDayString(growthStart + i * DAY_MS);
    vocabGrowth.push({
      date: day,
      learned: learnedByDay.get(day) ?? 0,
      mastered: masteredByDay.get(day) ?? 0,
    });
  }

  const sessions: TelemetrySummary['sessions'] = sessionRows.results.map((row) => ({
    id: row.id,
    bookId: row.book_id,
    bookTitle: row.book_title ?? 'Unknown book',
    endedAt: row.ended_at,
    durationSec: row.duration_sec,
    wordsRead: row.words_read,
    wpm: row.wpm,
    lookupsCount: row.lookups_count,
  }));

  const summary: TelemetrySummary = {
    averageWpm: Math.round(stats?.avg_wpm ?? 0),
    recentWpm: Math.round(recent?.recent_wpm ?? 0),
    totalWordsRead: toInt(stats?.total_words, 0),
    totalReadingMinutes: Math.round(toInt(stats?.total_duration, 0) / 60),
    learningCount: toInt(counts?.learning, 0),
    knownCount: toInt(counts?.known, 0),
    highPriorityCount: toInt(counts?.high_priority, 0),
    dueTodayCount: toInt(counts?.due, 0),
    sessions,
    vocabGrowth,
  };

  return c.json(summary);
});

export default progressRoutes;
