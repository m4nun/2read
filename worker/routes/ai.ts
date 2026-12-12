import { Hono } from 'hono';
import type { Context } from 'hono';

import type { LookupResult, SimplifyResult, WarmupBrief, WarmupTerm } from '../../shared/types';
import type { AppEnv } from '../env';
import { readUserSettings } from '../lib/db';
import { asString, newId, toInt } from '../lib/util';
import {
  aiContextualLookup,
  aiSimplifySentence,
  aiWarmupBrief,
} from '../services/opencodeAi';
import { upsertCapturedLexeme } from './vocab';

export const aiRoutes = new Hono<AppEnv>();

async function readJsonObject(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  try {
    const parsed = (await c.req.json()) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

aiRoutes.post('/lookup', async (c) => {
  const user = c.get('user');
  const body = await readJsonObject(c);

  const term = asString(body.term).trim();
  if (!term) return c.json({ error: '`term` is required.' }, 400);

  const sentence = asString(body.sentence).replace(/\s+/g, ' ').trim();
  const settings = await readUserSettings(c.env.DB, user.id);
  const nativeLang = asString(body.nativeLang).trim() || settings.nativeLang;

  const result: LookupResult = await aiContextualLookup(c.env, {
    term,
    sentence,
    surroundingText: asString(body.surroundingText) || undefined,
    bookTitle: asString(body.bookTitle) || undefined,
    nativeLang,
    model: settings.aiModel,
  });

  if (body.autoCapture !== false) {
    try {
      const lexeme = await upsertCapturedLexeme(c.env.DB, user.id, {
        term: result.term,
        lemma: result.lemma,
        contextualDefinition: result.contextualDefinition,
        simpleEnglish: result.simpleEnglish,
        nativeGloss: result.nativeGloss,
        nativeLang,
        sentence,
        hintText: result.simpleEnglish,
        bookId: asString(body.bookId) || null,
        chapterIndex:
          body.chapterIndex === undefined || body.chapterIndex === null
            ? null
            : toInt(body.chapterIndex, 0),
        cfi: asString(body.cfi) || null,
      });
      result.lexeme = lexeme;
    } catch {
      // Silent auto-capture must never break the lookup response.
    }
  }

  return c.json(result);
});

aiRoutes.post('/simplify', async (c) => {
  const user = c.get('user');
  const body = await readJsonObject(c);

  const text = asString(body.text);
  if (!text.trim()) return c.json({ error: '`text` is required.' }, 400);

  const settings = await readUserSettings(c.env.DB, user.id);
  const nativeLang = asString(body.nativeLang).trim() || settings.nativeLang;

  const result: SimplifyResult = await aiSimplifySentence(c.env, {
    text,
    context: asString(body.context) || undefined,
    nativeLang,
    model: settings.aiModel,
  });

  return c.json(result);
});

interface ChapterBriefRow {
  summary_json: string;
  key_terms_json: string;
}

function parseWarmupCache(row: ChapterBriefRow, chapterKey: string): WarmupBrief | null {
  try {
    const summary = JSON.parse(row.summary_json) as unknown;
    const terms = JSON.parse(row.key_terms_json) as unknown;
    if (!Array.isArray(summary) || !Array.isArray(terms)) return null;

    const summaryBullets = summary
      .map((entry) => asString(entry).trim())
      .filter((entry) => entry.length > 0);
    const keyTerms: WarmupTerm[] = [];
    for (const entry of terms) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const term = asString(record.term).trim();
      const meaning = asString(record.meaning).trim();
      if (!term || !meaning) continue;
      keyTerms.push({
        term,
        meaning,
        nativeGloss: asString(record.nativeGloss),
      });
    }

    if (summaryBullets.length === 0) return null;

    return {
      chapterKey,
      summaryBullets,
      keyTerms,
      cached: true,
    };
  } catch {
    return null;
  }
}

aiRoutes.post('/warmup', async (c) => {
  const user = c.get('user');
  const body = await readJsonObject(c);

  const bookId = asString(body.bookId).trim();
  const chapterKey = asString(body.chapterKey).trim();
  const chapterTitle = asString(body.chapterTitle).trim();
  const chapterText = asString(body.chapterText);

  if (!bookId) return c.json({ error: '`bookId` is required.' }, 400);
  if (!chapterKey) return c.json({ error: '`chapterKey` is required.' }, 400);
  if (!chapterText.trim()) return c.json({ error: '`chapterText` is required.' }, 400);

  const cachedRow = await c.env.DB.prepare(
    `SELECT summary_json, key_terms_json FROM chapter_briefs
     WHERE user_id = ? AND book_id = ? AND chapter_key = ? LIMIT 1`
  )
    .bind(user.id, bookId, chapterKey)
    .first<ChapterBriefRow>();

  if (cachedRow) {
    const cached = parseWarmupCache(cachedRow, chapterKey);
    if (cached) return c.json(cached);
  }

  const settings = await readUserSettings(c.env.DB, user.id);
  const brief = await aiWarmupBrief(c.env, {
    chapterKey,
    chapterTitle,
    chapterText,
    nativeLang: settings.nativeLang,
    model: settings.aiModel,
  });

  try {
    await c.env.DB.prepare(
      `INSERT INTO chapter_briefs (
         id, user_id, book_id, chapter_key, summary_json, key_terms_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, book_id, chapter_key) DO UPDATE SET
         summary_json = excluded.summary_json,
         key_terms_json = excluded.key_terms_json,
         created_at = excluded.created_at`
    )
      .bind(
        newId(),
        user.id,
        bookId,
        chapterKey,
        JSON.stringify(brief.summaryBullets),
        JSON.stringify(brief.keyTerms),
        Date.now()
      )
      .run();
  } catch {
    // An unknown/deleted book just means we cannot cache; still return the brief.
  }

  return c.json(brief);
});
