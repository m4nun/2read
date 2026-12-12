import { Hono } from 'hono';

import { SUPPORTED_LANGUAGES } from '../../shared/types';
import type { AppEnv } from '../env';
import { readUserSettings } from '../lib/db';
import { asString, toFloat, toInt } from '../lib/util';
import { normalizeDriveFolderPath } from '../services/googleDrive';

const LANGUAGE_CODES = new Set<string>(SUPPORTED_LANGUAGES.map((language) => language.code));
const READING_MODES = new Set(['flow', 'deep']);
const THEMES = new Set(['paper', 'sepia', 'dark']);
const FONT_FAMILIES = new Set(['serif', 'sans', 'mono']);

export const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.get('/', async (c) => {
  const user = c.get('user');
  const settings = await readUserSettings(c.env.DB, user.id);
  return c.json(settings);
});

settingsRoutes.patch('/', async (c) => {
  const user = c.get('user');

  let body: Record<string, unknown>;
  try {
    const parsed = (await c.req.json()) as unknown;
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const columns: string[] = [];
  const values: Array<string | number> = [];
  let drivePathChanged = false;

  const invalid = (message: string): Response => c.json({ error: message }, 400);

  if (body.nativeLang !== undefined) {
    const value = asString(body.nativeLang).trim();
    if (!LANGUAGE_CODES.has(value)) return invalid('`nativeLang` is not supported.');
    columns.push('native_lang');
    values.push(value);
  }

  if (body.aiModel !== undefined) {
    const value = asString(body.aiModel).trim();
    if (!value || value.length > 120) return invalid('`aiModel` must be 1-120 characters.');
    columns.push('ai_model');
    values.push(value);
  }

  if (body.driveFolderPath !== undefined) {
    const raw = asString(body.driveFolderPath).trim();
    if (!raw || raw.length > 180) {
      return invalid('`driveFolderPath` must be 1-180 characters.');
    }
    const normalized = normalizeDriveFolderPath(raw);
    columns.push('drive_folder_path');
    values.push(normalized);
    drivePathChanged = true;
  }

  if (body.readingMode !== undefined) {
    const value = asString(body.readingMode).trim();
    if (!READING_MODES.has(value)) return invalid('`readingMode` must be flow or deep.');
    columns.push('reading_mode');
    values.push(value);
  }

  if (body.theme !== undefined) {
    const value = asString(body.theme).trim();
    if (!THEMES.has(value)) return invalid('`theme` must be paper, sepia, or dark.');
    columns.push('theme');
    values.push(value);
  }

  if (body.fontFamily !== undefined) {
    const value = asString(body.fontFamily).trim();
    if (!FONT_FAMILIES.has(value)) return invalid('`fontFamily` must be serif, sans, or mono.');
    columns.push('font_family');
    values.push(value);
  }

  if (body.fontSize !== undefined) {
    const value = toInt(body.fontSize, NaN);
    if (!Number.isFinite(value) || value < 12 || value > 40) {
      return invalid('`fontSize` must be between 12 and 40.');
    }
    columns.push('font_size');
    values.push(value);
  }

  if (body.lineHeight !== undefined) {
    const value = toFloat(body.lineHeight, NaN);
    if (!Number.isFinite(value) || value < 1 || value > 3) {
      return invalid('`lineHeight` must be between 1 and 3.');
    }
    columns.push('line_height');
    values.push(value);
  }

  if (body.ttsRate !== undefined) {
    const value = toFloat(body.ttsRate, NaN);
    if (!Number.isFinite(value) || value < 0.5 || value > 3) {
      return invalid('`ttsRate` must be between 0.5 and 3.');
    }
    columns.push('tts_rate');
    values.push(value);
  }

  if (body.dailyReviewCap !== undefined) {
    const value = toInt(body.dailyReviewCap, NaN);
    if (!Number.isFinite(value) || value < 5 || value > 30) {
      return invalid('`dailyReviewCap` must be between 5 and 30.');
    }
    columns.push('daily_review_cap');
    values.push(value);
  }

  if (body.twoPageSpread !== undefined) {
    if (typeof body.twoPageSpread !== 'boolean') {
      return invalid('`twoPageSpread` must be a boolean.');
    }
    columns.push('two_page_spread');
    values.push(body.twoPageSpread ? 1 : 0);
  }

  if (columns.length === 0) {
    const settings = await readUserSettings(c.env.DB, user.id);
    return c.json(settings);
  }

  const assignments = columns.map((column) => `${column} = ?`).join(', ');
  await c.env.DB.prepare(
    `UPDATE user_settings SET ${assignments}, updated_at = ? WHERE user_id = ?`
  )
    .bind(...values, Date.now(), user.id)
    .run();

  // Clear cached Drive folder IDs whenever the user changes their Drive folder path
  if (drivePathChanged) {
    await c.env.DB.prepare(
      'UPDATE users SET drive_books_folder_id = NULL, drive_covers_folder_id = NULL WHERE id = ?'
    )
      .bind(user.id)
      .run();
  }

  const settings = await readUserSettings(c.env.DB, user.id);
  return c.json(settings);
});
