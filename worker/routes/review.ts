import { Hono } from 'hono';

import { isFreshContextEligible, prioritizeReviewQueue, scheduleFSRS } from '../../shared/fsrs';
import type { FSRSRating, ReviewCard } from '../../shared/types';
import type { AppEnv } from '../env';
import { readUserSettings, toCaptureContext, toLexeme } from '../lib/db';
import type { CaptureContextRow, LexemeRow } from '../lib/db';
import { toInt } from '../lib/util';
import { aiFreshContext } from '../services/opencodeAi';

export const reviewRoutes = new Hono<AppEnv>();

interface SettingsRow {
  daily_review_cap: number;
}

reviewRoutes.get('/queue', async (c) => {
  const user = c.get('user');
  const now = Date.now();

  const settings = await c.env.DB.prepare(
    'SELECT daily_review_cap FROM user_settings WHERE user_id = ? LIMIT 1'
  )
    .bind(user.id)
    .first<SettingsRow>();
  const dailyCap = settings?.daily_review_cap ?? 15;

  const rows = await c.env.DB.prepare(
    `SELECT * FROM lexemes WHERE user_id = ? AND status != 'UNKNOWN'`
  )
    .bind(user.id)
    .all<LexemeRow>();

  const lexemes = rows.results.map(toLexeme);
  const totalDue = lexemes.filter((lexeme) => lexeme.fsrs.dueAt <= now).length;
  const selected = prioritizeReviewQueue(lexemes, dailyCap, now);

  let contextByLexeme = new Map<string, CaptureContextRow>();
  if (selected.length > 0) {
    const placeholders = selected.map(() => '?').join(', ');
    const contexts = await c.env.DB.prepare(
      `SELECT * FROM capture_contexts
       WHERE user_id = ? AND lexeme_id IN (${placeholders})
       ORDER BY created_at DESC`
    )
      .bind(user.id, ...selected.map((lexeme) => lexeme.id))
      .all<CaptureContextRow>();

    contextByLexeme = new Map<string, CaptureContextRow>();
    for (const row of contexts.results) {
      // Rows arrive newest-first; keep the first (latest) per lexeme.
      if (!contextByLexeme.has(row.lexeme_id)) contextByLexeme.set(row.lexeme_id, row);
    }
  }

  const cards: ReviewCard[] = selected.map((lexeme) => {
    const contextRow = contextByLexeme.get(lexeme.id) ?? null;
    return {
      lexeme,
      context: contextRow ? toCaptureContext(contextRow) : null,
      isFreshContextEligible: isFreshContextEligible(lexeme.fsrs),
    };
  });

  return c.json({ cards, totalDue });
});

reviewRoutes.post('/:id/rate', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');

  let body: Record<string, unknown>;
  try {
    const parsed = (await c.req.json()) as unknown;
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const rating = toInt(body.rating, 0);
  if (rating !== 1 && rating !== 2 && rating !== 3 && rating !== 4) {
    return c.json({ error: '`rating` must be 1, 2, 3, or 4.' }, 400);
  }

  const row = await c.env.DB.prepare(
    'SELECT * FROM lexemes WHERE id = ? AND user_id = ? LIMIT 1'
  )
    .bind(id, user.id)
    .first<LexemeRow>();
  if (!row) return c.json({ error: 'Lexeme not found.' }, 404);

  const lexeme = toLexeme(row);
  const now = Date.now();
  const outcome = scheduleFSRS(lexeme.fsrs, rating as FSRSRating, now);

  const nextStatus = outcome.graduatedToKnown ? 'KNOWN' : lexeme.status;
  const masteredAt = outcome.graduatedToKnown ? now : lexeme.masteredAt;

  await c.env.DB.prepare(
    `UPDATE lexemes SET
       fsrs_stability = ?,
       fsrs_difficulty = ?,
       fsrs_due_at = ?,
       fsrs_reps = ?,
       fsrs_lapses = ?,
       fsrs_state = ?,
       fsrs_last_review_at = ?,
       status = ?,
       mastered_at = ?,
       updated_at = ?
     WHERE id = ? AND user_id = ?`
  )
    .bind(
      outcome.nextState.stability,
      outcome.nextState.difficulty,
      outcome.nextState.dueAt,
      outcome.nextState.reps,
      outcome.nextState.lapses,
      outcome.nextState.state,
      outcome.nextState.lastReviewAt,
      nextStatus,
      masteredAt,
      now,
      id,
      user.id
    )
    .run();

  const updated = await c.env.DB.prepare(
    'SELECT * FROM lexemes WHERE id = ? AND user_id = ? LIMIT 1'
  )
    .bind(id, user.id)
    .first<LexemeRow>();

  if (!updated) return c.json({ error: 'Lexeme not found.' }, 404);

  return c.json({
    lexeme: toLexeme(updated),
    intervalDays: outcome.intervalDays,
    graduatedToKnown: outcome.graduatedToKnown,
  });
});

reviewRoutes.post('/:id/fresh-context', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');

  const row = await c.env.DB.prepare(
    'SELECT * FROM lexemes WHERE id = ? AND user_id = ? LIMIT 1'
  )
    .bind(id, user.id)
    .first<LexemeRow>();
  if (!row) return c.json({ error: 'Lexeme not found.' }, 404);

  const lexeme = toLexeme(row);
  const settings = await readUserSettings(c.env.DB, user.id);

  const fresh = await aiFreshContext(c.env, {
    term: lexeme.term,
    contextualDefinition: lexeme.contextualDefinition,
    simpleEnglish: lexeme.simpleEnglish,
    model: settings.aiModel,
  });

  return c.json({ sentence: fresh.sentence, cloze: fresh.cloze });
});

export default reviewRoutes;
