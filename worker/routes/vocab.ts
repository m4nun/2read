import { Hono } from 'hono';

import { createInitialFSRS } from '../../shared/fsrs';
import { buildClozeSentence, normalizeLemma } from '../../shared/text';
import type { WordStatus } from '../../shared/types';
import type { AppEnv } from '../env';
import { toLexeme } from '../lib/db';
import type { LexemeRow } from '../lib/db';
import { asString, newId, toInt } from '../lib/util';

export interface CaptureLexemeInput {
  term: string;
  lemma?: string;
  contextualDefinition?: string;
  simpleEnglish?: string;
  nativeGloss?: string;
  nativeLang?: string;
  sentence?: string;
  hintText?: string;
  bookId?: string | null;
  chapterIndex?: number | null;
  cfi?: string | null;
}

/**
 * Shared "Repeat Offender + CaptureContext" logic used by both
 * `/api/ai/lookup` (silent auto-capture) and `/api/vocab/capture`.
 */
export async function upsertCapturedLexeme(
  db: D1Database,
  userId: string,
  input: CaptureLexemeInput
): Promise<ReturnType<typeof toLexeme>> {
  const term = input.term.trim();
  if (!term) throw new Error('term is required');

  const lemma = normalizeLemma(input.lemma?.trim() || term) || term.toLowerCase();
  const now = Date.now();

  const existing = await db
    .prepare('SELECT * FROM lexemes WHERE user_id = ? AND lemma = ? LIMIT 1')
    .bind(userId, lemma)
    .first<LexemeRow>();

  const incomingDefinition = (input.contextualDefinition ?? '').trim();
  const incomingSimple = (input.simpleEnglish ?? '').trim();
  const incomingGloss = (input.nativeGloss ?? '').trim();
  const sentence = (input.sentence ?? '').replace(/\s+/g, ' ').trim();

  let lexemeId: string;

  if (existing) {
    lexemeId = existing.id;
    await db
      .prepare(
        `UPDATE lexemes SET
           lookup_count = lookup_count + 1,
           contextual_definition = ?,
           simple_english = ?,
           native_gloss = ?,
           example_sentence = ?,
           status = CASE WHEN status = 'UNKNOWN' THEN 'LEARNING' ELSE status END,
           updated_at = ?
         WHERE id = ? AND user_id = ?`
      )
      .bind(
        incomingDefinition || existing.contextual_definition,
        incomingSimple || existing.simple_english,
        incomingGloss || existing.native_gloss,
        sentence || existing.example_sentence,
        now,
        lexemeId,
        userId
      )
      .run();
  } else {
    lexemeId = newId();
    const initial = createInitialFSRS(now);
    await db
      .prepare(
        `INSERT INTO lexemes (
           id, user_id, term, lemma, status, lookup_count,
           contextual_definition, simple_english, native_gloss, native_lang, example_sentence,
           fsrs_stability, fsrs_difficulty, fsrs_due_at, fsrs_reps, fsrs_lapses,
           fsrs_state, fsrs_last_review_at, mastered_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'LEARNING', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .bind(
        lexemeId,
        userId,
        term,
        lemma,
        incomingDefinition,
        incomingSimple,
        incomingGloss,
        (input.nativeLang ?? 'th').trim() || 'th',
        sentence,
        initial.stability,
        initial.difficulty,
        initial.dueAt,
        initial.reps,
        initial.lapses,
        initial.state,
        initial.lastReviewAt,
        now,
        now
      )
      .run();
  }

  const hintText = (input.hintText ?? '').trim() || incomingSimple;
  let bookId: string | null = input.bookId ?? null;
  if (bookId) {
    const ownedBook = await db
      .prepare('SELECT id FROM books WHERE id = ? AND user_id = ? LIMIT 1')
      .bind(bookId, userId)
      .first<{ id: string }>();
    if (!ownedBook) bookId = null;
  }

  if (sentence) {
    await db
      .prepare(
        `INSERT INTO capture_contexts (
           id, user_id, lexeme_id, book_id, chapter_index,
           sentence_text, cloze_masked_sentence, hint_text, cfi, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        newId(),
        userId,
        lexemeId,
        bookId,
        input.chapterIndex === undefined || input.chapterIndex === null
          ? null
          : toInt(input.chapterIndex, 0),
        sentence,
        buildClozeSentence(sentence, term),
        hintText,
        input.cfi ?? null,
        now
      )
      .run();
  }

  // Re-read so lookup_count and status reflect the write above.
  const row = await db
    .prepare('SELECT * FROM lexemes WHERE id = ? LIMIT 1')
    .bind(lexemeId)
    .first<LexemeRow>();

  if (!row) throw new Error('Failed to persist lexeme.');

  return toLexeme(row);
}

export const vocabRoutes = new Hono<AppEnv>();

const STATUS_FILTERS = new Set(['ALL', 'LEARNING', 'KNOWN']);

vocabRoutes.get('/', async (c) => {
  const user = c.get('user');
  const statusParam = (c.req.query('status') || 'ALL').toUpperCase();
  const status = STATUS_FILTERS.has(statusParam) ? statusParam : 'ALL';
  const priority = c.req.query('priority') === 'high' ? 'high' : 'all';
  const query = (c.req.query('q') || '').trim();

  const where: string[] = ['user_id = ?'];
  const bindings: unknown[] = [user.id];

  if (status !== 'ALL') {
    where.push('status = ?');
    bindings.push(status);
  }
  if (priority === 'high') {
    where.push('lookup_count >= 2');
  }
  if (query) {
    where.push(
      '(term LIKE ? OR lemma LIKE ? OR contextual_definition LIKE ? OR simple_english LIKE ? OR native_gloss LIKE ?)'
    );
    const like = `%${query}%`;
    bindings.push(like, like, like, like, like);
  }

  const rows = await c.env.DB.prepare(
    `SELECT * FROM lexemes
     WHERE ${where.join(' AND ')}
     ORDER BY lookup_count DESC, updated_at DESC
     LIMIT 1000`
  )
    .bind(...bindings)
    .all<LexemeRow>();

  return c.json({ lexemes: rows.results.map(toLexeme) });
});

vocabRoutes.post('/capture', async (c) => {
  const user = c.get('user');

  let body: Record<string, unknown>;
  try {
    const parsed = (await c.req.json()) as unknown;
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const term = asString(body.term).trim();
  if (!term) return c.json({ error: '`term` is required.' }, 400);

  const sentence = asString(body.sentence) || asString(body.contextSentence);
  const lexeme = await upsertCapturedLexeme(c.env.DB, user.id, {
    term,
    lemma: asString(body.lemma) || undefined,
    contextualDefinition: asString(body.contextualDefinition) || undefined,
    simpleEnglish: asString(body.simpleEnglish) || undefined,
    nativeGloss: asString(body.nativeGloss) || undefined,
    nativeLang: asString(body.nativeLang) || undefined,
    sentence,
    hintText: asString(body.hintText) || undefined,
    bookId: asString(body.bookId) || null,
    chapterIndex:
      body.chapterIndex === undefined || body.chapterIndex === null
        ? null
        : toInt(body.chapterIndex, 0),
    cfi: asString(body.cfi) || null,
  });

  return c.json({ lexeme }, 201);
});

vocabRoutes.patch('/:id', async (c) => {
  const user = c.get('user');

  let body: Record<string, unknown>;
  try {
    const parsed = (await c.req.json()) as unknown;
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const status = asString(body.status).toUpperCase();
  if (status !== 'UNKNOWN' && status !== 'LEARNING' && status !== 'KNOWN') {
    return c.json({ error: '`status` must be UNKNOWN, LEARNING, or KNOWN.' }, 400);
  }

  const id = c.req.param('id');
  const existing = await c.env.DB.prepare(
    'SELECT id FROM lexemes WHERE id = ? AND user_id = ? LIMIT 1'
  )
    .bind(id, user.id)
    .first<{ id: string }>();
  if (!existing) return c.json({ error: 'Lexeme not found.' }, 404);

  const now = Date.now();
  await c.env.DB.prepare(
    `UPDATE lexemes SET
       status = ?,
       mastered_at = CASE WHEN ? = 'KNOWN' THEN ? ELSE mastered_at END,
       updated_at = ?
     WHERE id = ? AND user_id = ?`
  )
    .bind(status as WordStatus, status, now, now, id, user.id)
    .run();

  const row = await c.env.DB.prepare('SELECT * FROM lexemes WHERE id = ? AND user_id = ? LIMIT 1')
    .bind(id, user.id)
    .first<LexemeRow>();
  if (!row) return c.json({ error: 'Lexeme not found.' }, 404);

  return c.json({ lexeme: toLexeme(row) });
});

vocabRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');

  const existing = await c.env.DB.prepare(
    'SELECT id FROM lexemes WHERE id = ? AND user_id = ? LIMIT 1'
  )
    .bind(id, user.id)
    .first<{ id: string }>();
  if (!existing) return c.json({ error: 'Lexeme not found.' }, 404);

  await c.env.DB.prepare('DELETE FROM capture_contexts WHERE lexeme_id = ? AND user_id = ?')
    .bind(id, user.id)
    .run();
  await c.env.DB.prepare('DELETE FROM lexemes WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .run();

  return c.json({ ok: true });
});

export default vocabRoutes;
