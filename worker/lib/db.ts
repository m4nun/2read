import type {
  BookFormat,
  BookItem,
  CaptureContext,
  FSRSState,
  Lexeme,
  UserSettings,
  WordStatus,
} from '../../shared/types';
import { DEFAULT_USER_SETTINGS } from '../../shared/types';

export interface UserRow {
  id: string;
  google_sub: string;
  email: string;
  name: string;
  avatar_url: string | null;
  google_access_token: string | null;
  google_refresh_token: string | null;
  google_token_expires_at: number | null;
  drive_books_folder_id: string | null;
  drive_covers_folder_id: string | null;
  created_at: number;
  updated_at: number;
}

export interface UserSettingsRow {
  user_id: string;
  native_lang: string;
  ai_model: string;
  drive_folder_path: string;
  reading_mode: string;
  theme: string;
  font_family: string;
  font_size: number;
  line_height: number;
  tts_rate: number;
  daily_review_cap: number;
  two_page_spread: number;
  updated_at: number;
}

export interface BookRow {
  id: string;
  user_id: string;
  title: string;
  author: string;
  format: string;
  drive_file_id: string;
  cover_drive_file_id: string | null;
  drive_file_name: string | null;
  file_size: number;
  word_count: number;
  source_url: string | null;
  progress_cfi: string | null;
  progress_fraction: number;
  current_chapter: number;
  chapter_title: string | null;
  last_opened_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface LexemeRow {
  id: string;
  user_id: string;
  term: string;
  lemma: string;
  status: string;
  lookup_count: number;
  contextual_definition: string;
  simple_english: string;
  native_gloss: string;
  native_lang: string;
  example_sentence: string;
  fsrs_stability: number;
  fsrs_difficulty: number;
  fsrs_due_at: number;
  fsrs_reps: number;
  fsrs_lapses: number;
  fsrs_state: number;
  fsrs_last_review_at: number | null;
  mastered_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface CaptureContextRow {
  id: string;
  user_id: string;
  lexeme_id: string;
  book_id: string | null;
  chapter_index: number | null;
  sentence_text: string;
  cloze_masked_sentence: string;
  hint_text: string;
  cfi: string | null;
  created_at: number;
}

function toWordStatus(value: string): WordStatus {
  return value === 'UNKNOWN' || value === 'KNOWN' ? value : 'LEARNING';
}

function toFsrsState(value: number): FSRSState['state'] {
  return value === 1 || value === 2 || value === 3 ? value : 0;
}

export function toBookItem(row: BookRow): BookItem {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    format: row.format as BookFormat,
    fileSize: row.file_size,
    wordCount: row.word_count,
    sourceUrl: row.source_url,
    hasCover: Boolean(row.cover_drive_file_id),
    progressCfi: row.progress_cfi,
    progressFraction: row.progress_fraction,
    currentChapter: row.current_chapter,
    chapterTitle: row.chapter_title,
    lastOpenedAt: row.last_opened_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toLexeme(row: LexemeRow): Lexeme {
  return {
    id: row.id,
    term: row.term,
    lemma: row.lemma,
    status: toWordStatus(row.status),
    lookupCount: row.lookup_count,
    contextualDefinition: row.contextual_definition,
    simpleEnglish: row.simple_english,
    nativeGloss: row.native_gloss,
    nativeLang: row.native_lang,
    exampleSentence: row.example_sentence,
    fsrs: {
      stability: row.fsrs_stability,
      difficulty: row.fsrs_difficulty,
      dueAt: row.fsrs_due_at,
      reps: row.fsrs_reps,
      lapses: row.fsrs_lapses,
      state: toFsrsState(row.fsrs_state),
      lastReviewAt: row.fsrs_last_review_at,
    },
    masteredAt: row.mastered_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isHighPriority: row.lookup_count >= 2,
  };
}

export function toCaptureContext(row: CaptureContextRow): CaptureContext {
  return {
    id: row.id,
    lexemeId: row.lexeme_id,
    bookId: row.book_id,
    chapterIndex: row.chapter_index,
    sentenceText: row.sentence_text,
    clozeMaskedSentence: row.cloze_masked_sentence,
    hintText: row.hint_text,
    cfi: row.cfi,
    createdAt: row.created_at,
  };
}

export function toUserSettings(row: UserSettingsRow | null): UserSettings {
  if (!row) return { ...DEFAULT_USER_SETTINGS };
  const readingMode =
    row.reading_mode === 'flow' || row.reading_mode === 'deep'
      ? row.reading_mode
      : DEFAULT_USER_SETTINGS.readingMode;
  const theme =
    row.theme === 'paper' || row.theme === 'sepia' || row.theme === 'dark'
      ? row.theme
      : DEFAULT_USER_SETTINGS.theme;
  const fontFamily =
    row.font_family === 'serif' || row.font_family === 'sans' || row.font_family === 'mono'
      ? row.font_family
      : DEFAULT_USER_SETTINGS.fontFamily;
  return {
    nativeLang: row.native_lang || DEFAULT_USER_SETTINGS.nativeLang,
    aiModel: row.ai_model || DEFAULT_USER_SETTINGS.aiModel,
    driveFolderPath: row.drive_folder_path || DEFAULT_USER_SETTINGS.driveFolderPath,
    readingMode,
    theme,
    fontFamily,
    fontSize: row.font_size || DEFAULT_USER_SETTINGS.fontSize,
    lineHeight: row.line_height || DEFAULT_USER_SETTINGS.lineHeight,
    ttsRate: row.tts_rate || DEFAULT_USER_SETTINGS.ttsRate,
    dailyReviewCap: row.daily_review_cap || DEFAULT_USER_SETTINGS.dailyReviewCap,
    twoPageSpread: Boolean(row.two_page_spread),
  };
}

export async function ensureUserSettings(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)
       ON CONFLICT(user_id) DO NOTHING`
    )
    .bind(userId, Date.now())
    .run();
}

export async function readUserSettingsRow(
  db: D1Database,
  userId: string
): Promise<UserSettingsRow | null> {
  await ensureUserSettings(db, userId);
  return db
    .prepare('SELECT * FROM user_settings WHERE user_id = ? LIMIT 1')
    .bind(userId)
    .first<UserSettingsRow>();
}

export async function readUserSettings(db: D1Database, userId: string): Promise<UserSettings> {
  return toUserSettings(await readUserSettingsRow(db, userId));
}
