-- ContextRead v1.0 D1 SQLite Schema (Google Drive Book Storage + Cloudflare D1/KV)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  google_access_token TEXT,
  google_refresh_token TEXT,
  google_token_expires_at INTEGER,
  drive_books_folder_id TEXT,
  drive_covers_folder_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  native_lang TEXT NOT NULL DEFAULT 'th',
  ai_model TEXT NOT NULL DEFAULT 'deepseek-v4.1-flash',
  drive_folder_path TEXT NOT NULL DEFAULT 'ContextRead/Books',
  reading_mode TEXT NOT NULL DEFAULT 'deep',
  theme TEXT NOT NULL DEFAULT 'paper',
  font_family TEXT NOT NULL DEFAULT 'serif',
  font_size INTEGER NOT NULL DEFAULT 19,
  line_height REAL NOT NULL DEFAULT 1.65,
  tts_rate REAL NOT NULL DEFAULT 1.15,
  daily_review_cap INTEGER NOT NULL DEFAULT 15,
  two_page_spread INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT 'Unknown',
  format TEXT NOT NULL, -- 'epub' | 'pdf' | 'article' | 'text' | 'mobi' | 'fb2' | 'cbz'
  drive_file_id TEXT NOT NULL,
  cover_drive_file_id TEXT,
  drive_file_name TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  word_count INTEGER NOT NULL DEFAULT 0,
  source_url TEXT,
  progress_cfi TEXT,
  progress_fraction REAL NOT NULL DEFAULT 0,
  current_chapter INTEGER NOT NULL DEFAULT 0,
  chapter_title TEXT,
  last_opened_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id, drive_file_id)
);
CREATE INDEX IF NOT EXISTS idx_books_user_opened ON books(user_id, last_opened_at DESC, created_at DESC);

-- Local dev fallback storage ONLY used when DEV_AUTH_BYPASS=true without Google OAuth
CREATE TABLE IF NOT EXISTS local_dev_blobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS lexemes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term TEXT NOT NULL,
  lemma TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LEARNING', -- 'UNKNOWN' | 'LEARNING' | 'KNOWN'
  lookup_count INTEGER NOT NULL DEFAULT 1,
  contextual_definition TEXT NOT NULL,
  simple_english TEXT NOT NULL,
  native_gloss TEXT NOT NULL DEFAULT '',
  native_lang TEXT NOT NULL DEFAULT 'th',
  example_sentence TEXT NOT NULL DEFAULT '',
  fsrs_stability REAL NOT NULL DEFAULT 0,
  fsrs_difficulty REAL NOT NULL DEFAULT 5.0,
  fsrs_due_at INTEGER NOT NULL,
  fsrs_reps INTEGER NOT NULL DEFAULT 0,
  fsrs_lapses INTEGER NOT NULL DEFAULT 0,
  fsrs_state INTEGER NOT NULL DEFAULT 0, -- 0:New, 1:Learning, 2:Review, 3:Relearning
  fsrs_last_review_at INTEGER,
  mastered_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id, lemma)
);
CREATE INDEX IF NOT EXISTS idx_lexemes_user_status ON lexemes(user_id, status);
CREATE INDEX IF NOT EXISTS idx_lexemes_user_due ON lexemes(user_id, status, fsrs_due_at ASC);
CREATE INDEX IF NOT EXISTS idx_lexemes_user_priority ON lexemes(user_id, lookup_count DESC);

CREATE TABLE IF NOT EXISTS capture_contexts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lexeme_id TEXT NOT NULL REFERENCES lexemes(id) ON DELETE CASCADE,
  book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
  chapter_index INTEGER,
  sentence_text TEXT NOT NULL,
  cloze_masked_sentence TEXT NOT NULL,
  hint_text TEXT NOT NULL DEFAULT '',
  cfi TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_capture_lexeme ON capture_contexts(lexeme_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_capture_user ON capture_contexts(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reading_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  duration_sec INTEGER NOT NULL,
  words_read INTEGER NOT NULL,
  wpm REAL NOT NULL,
  lookups_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessions_telemetry ON reading_sessions(user_id, ended_at DESC);

CREATE TABLE IF NOT EXISTS chapter_briefs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  chapter_key TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  key_terms_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, book_id, chapter_key)
);
