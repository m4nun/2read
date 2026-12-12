export type BookFormat = 'epub' | 'pdf' | 'article' | 'text' | 'mobi' | 'fb2' | 'cbz';
export type WordStatus = 'UNKNOWN' | 'LEARNING' | 'KNOWN';
export type ReadingMode = 'flow' | 'deep';
export type ReaderTheme = 'paper' | 'sepia' | 'dark';
export type FontFamily = 'serif' | 'sans' | 'mono';

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  driveConnected?: boolean;
}

export interface UserSettings {
  nativeLang: string;
  aiModel: string;
  driveFolderPath: string;
  readingMode: ReadingMode;
  theme: ReaderTheme;
  fontFamily: FontFamily;
  fontSize: number;
  lineHeight: number;
  ttsRate: number;
  dailyReviewCap: number;
  twoPageSpread: boolean;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  nativeLang: 'th',
  aiModel: 'deepseek-v4.1-flash',
  driveFolderPath: 'ContextRead/Books',
  readingMode: 'deep',
  theme: 'paper',
  fontFamily: 'serif',
  fontSize: 19,
  lineHeight: 1.65,
  ttsRate: 1.15,
  dailyReviewCap: 15,
  twoPageSpread: true,
};

export interface DriveSyncResult {
  added: number;
  removed: number;
  totalInFolder: number;
  folderPath: string;
}

export interface BookItem {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  fileSize: number;
  wordCount: number;
  sourceUrl: string | null;
  hasCover: boolean;
  progressCfi: string | null;
  progressFraction: number;
  currentChapter: number;
  chapterTitle: string | null;
  lastOpenedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface FSRSState {
  stability: number;
  difficulty: number;
  dueAt: number;
  reps: number;
  lapses: number;
  state: 0 | 1 | 2 | 3; // 0:New, 1:Learning, 2:Review, 3:Relearning
  lastReviewAt: number | null;
}

export type FSRSRating = 1 | 2 | 3 | 4; // 1:Again, 2:Hard, 3:Good, 4:Easy

export interface Lexeme {
  id: string;
  term: string;
  lemma: string;
  status: WordStatus;
  lookupCount: number;
  contextualDefinition: string;
  simpleEnglish: string;
  nativeGloss: string;
  nativeLang: string;
  exampleSentence: string;
  fsrs: FSRSState;
  masteredAt: number | null;
  createdAt: number;
  updatedAt: number;
  isHighPriority?: boolean;
}

export interface CaptureContext {
  id: string;
  lexemeId: string;
  bookId: string | null;
  chapterIndex: number | null;
  sentenceText: string;
  clozeMaskedSentence: string;
  hintText: string;
  cfi: string | null;
  createdAt: number;
}

export interface LookupRequest {
  term: string;
  sentence: string;
  surroundingText?: string;
  bookId?: string;
  bookTitle?: string;
  chapterIndex?: number;
  cfi?: string;
  nativeLang?: string;
  autoCapture?: boolean;
}

export interface LookupResult {
  term: string;
  lemma: string;
  contextualDefinition: string;
  simpleEnglish: string;
  nativeGloss: string;
  partOfSpeech: string;
  suggestedPhrase: string | null;
  suggestedPhraseMeaning: string | null;
  cached?: boolean;
  lexeme?: Lexeme;
}

export interface SimplifyRequest {
  text: string;
  context?: string;
  nativeLang?: string;
}

export interface SimplifyResult {
  simplified: string;
  keyTakeaway: string;
  cached?: boolean;
}

export interface WarmupTerm {
  term: string;
  meaning: string;
  nativeGloss: string;
}

export interface WarmupBrief {
  chapterKey: string;
  summaryBullets: string[];
  keyTerms: WarmupTerm[];
  cached?: boolean;
}

export interface ReviewCard {
  lexeme: Lexeme;
  context: CaptureContext | null;
  isFreshContextEligible: boolean;
  freshSentence?: string;
  freshCloze?: string;
}

export interface ReadingSessionInput {
  bookId: string;
  startedAt: number;
  endedAt: number;
  durationSec: number;
  wordsRead: number;
  lookupsCount: number;
}

export interface TelemetrySummary {
  averageWpm: number;
  recentWpm: number;
  totalWordsRead: number;
  totalReadingMinutes: number;
  learningCount: number;
  knownCount: number;
  highPriorityCount: number;
  dueTodayCount: number;
  sessions: Array<{
    id: string;
    bookId: string;
    bookTitle: string;
    endedAt: number;
    durationSec: number;
    wordsRead: number;
    wpm: number;
    lookupsCount: number;
  }>;
  vocabGrowth: Array<{
    date: string;
    learned: number;
    mastered: number;
  }>;
}

export const SUPPORTED_LANGUAGES = [
  { code: 'th', label: 'Thai (ไทย)' },
  { code: 'ja', label: 'Japanese (日本語)' },
  { code: 'zh', label: 'Chinese (中文)' },
  { code: 'ko', label: 'Korean (한국어)' },
  { code: 'vi', label: 'Vietnamese (Tiếng Việt)' },
  { code: 'es', label: 'Spanish (Español)' },
  { code: 'de', label: 'German (Deutsch)' },
  { code: 'fr', label: 'French (Français)' },
  { code: 'none', label: 'English Only' },
] as const;
