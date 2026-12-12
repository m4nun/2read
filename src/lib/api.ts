import type {
  BookItem,
  DriveSyncResult,
  FSRSRating,
  Lexeme,
  LookupRequest,
  LookupResult,
  ReadingSessionInput,
  ReviewCard,
  SimplifyRequest,
  SimplifyResult,
  TelemetrySummary,
  User,
  UserSettings,
  WarmupBrief,
  WordStatus,
} from '@shared/types';
import {
  drainOfflineSyncQueue,
  enqueueOfflineSync,
  getCachedBookFile,
  putCachedBookFile,
} from './offlineCache';
import { getApiBaseUrl, getStoredAuthToken, setStoredAuthToken } from './platform';

/**
 * Lightweight typed fetch wrapper for the ContextRead worker API.
 *
 * - Always sends `credentials: 'include'` plus `Authorization: Bearer …`
 *   when a stored (Capacitor) token exists.
 * - Book binaries are read offline-first from IndexedDB.
 * - Progress saves are debounced/coalesced per book and, like reading
 *   sessions, fall back to the offline sync queue on network failure.
 */

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function isNetworkError(error: unknown): boolean {
  // fetch() rejects with TypeError when the network itself fails.
  return error instanceof TypeError;
}

async function errorMessageFrom(res: Response): Promise<string> {
  try {
    const data: unknown = await res.clone().json();
    if (data && typeof data === 'object') {
      const record = data as Record<string, unknown>;
      const msg = record.error ?? record.message;
      if (typeof msg === 'string' && msg) return msg;
    }
  } catch {
    // fall through to text/status
  }
  try {
    const text = await res.clone().text();
    if (text) return text.slice(0, 300);
  } catch {
    // ignore
  }
  return `Request failed (${res.status})`;
}

function buildHeaders(hasJsonBody: boolean): Headers {
  const headers = new Headers();
  headers.set('Accept', 'application/json');
  if (hasJsonBody) headers.set('Content-Type', 'application/json');
  const token = getStoredAuthToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

/** Unwraps `{ key: value }` envelopes while accepting bare payloads. */
function unwrap<T>(data: unknown, key: string): T {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const record = data as Record<string, unknown>;
    if (key in record) return record[key] as T;
  }
  return data as T;
}

async function requestJson<T>(
  path: string,
  init: { method?: string; body?: unknown; formData?: FormData } = {},
): Promise<T> {
  const method = init.method ?? 'GET';
  const isForm = init.formData !== undefined;
  const hasBody = init.body !== undefined || isForm;

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    method,
    credentials: 'include',
    headers: buildHeaders(init.body !== undefined),
    body: isForm
      ? init.formData
      : init.body !== undefined
        ? JSON.stringify(init.body)
        : undefined,
    // keepalive lets a page-hide progress save survive unload; browsers
    // cap keepalive bodies at 64KB, so never enable it for FormData uploads.
    keepalive: hasBody && method !== 'GET' && !isForm,
  });

  if (!res.ok) throw new ApiError(res.status, await errorMessageFrom(res));
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

async function requestVoid(path: string, init: { method?: string; body?: unknown } = {}): Promise<void> {
  await requestJson<unknown>(path, init);
}

/* ------------------------------------------------------------------ */
/* Debounced progress saves + offline queue                            */
/* ------------------------------------------------------------------ */

export interface ProgressPayload {
  bookId: string;
  progressCfi: string;
  progressFraction: number;
  currentChapter?: number;
  chapterTitle?: string;
  wordCount?: number;
}

interface PendingProgress {
  payload: ProgressPayload;
  timer: ReturnType<typeof setTimeout> | null;
  waiters: Array<{ resolve: () => void; reject: (e: unknown) => void }>;
}

const pendingProgress = new Map<string, PendingProgress>();
const PROGRESS_DEBOUNCE_MS = 600;

async function sendProgress(payload: ProgressPayload): Promise<'sent' | 'queued'> {
  try {
    await requestVoid(`/api/books/${encodeURIComponent(payload.bookId)}/progress`, {
      method: 'PATCH',
      body: {
        progressCfi: payload.progressCfi,
        progressFraction: payload.progressFraction,
        ...(payload.currentChapter !== undefined ? { currentChapter: payload.currentChapter } : {}),
        ...(payload.chapterTitle !== undefined ? { chapterTitle: payload.chapterTitle } : {}),
        ...(payload.wordCount !== undefined ? { wordCount: payload.wordCount } : {}),
      },
    });
    return 'sent';
  } catch (error) {
    if (isNetworkError(error)) {
      await enqueueOfflineSync('progress', payload).catch(() => undefined);
      return 'queued';
    }
    throw error;
  }
}

function flushPendingProgress(bookId: string): Promise<void> {
  const pending = pendingProgress.get(bookId);
  if (!pending) return Promise.resolve();
  pendingProgress.delete(bookId);
  if (pending.timer) clearTimeout(pending.timer);
  return sendProgress(pending.payload).then(
    () => {
      for (const w of pending.waiters) w.resolve();
    },
    (error: unknown) => {
      for (const w of pending.waiters) w.reject(error);
    },
  );
}

async function flushAllPendingProgress(): Promise<void> {
  const ids = [...pendingProgress.keys()];
  await Promise.allSettled(ids.map((id) => flushPendingProgress(id)));
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

export const api = {
  async getMe(): Promise<{ user: User | null; devAuthBypass: boolean }> {
    const data = await requestJson<{ user: User | null; devAuthBypass?: boolean }>(
      '/api/auth/me',
    );
    return { user: data?.user ?? null, devAuthBypass: data?.devAuthBypass ?? false };
  },

  async devLogin(): Promise<{ user: User; token: string }> {
    const data = await requestJson<{ user: User; token: string }>('/api/auth/dev-login', {
      method: 'POST',
      body: {},
    });
    const result = unwrap<{ user: User; token: string }>(data, 'result');
    if (result?.token) setStoredAuthToken(result.token);
    return result;
  },

  async logout(): Promise<void> {
    try {
      await requestVoid('/api/auth/logout', { method: 'POST', body: {} });
    } finally {
      setStoredAuthToken(null);
    }
  },

  async getSettings(): Promise<UserSettings> {
    const data = await requestJson<unknown>('/api/settings');
    return unwrap<UserSettings>(data, 'settings');
  },

  async updateSettings(patch: Partial<UserSettings>): Promise<UserSettings> {
    const data = await requestJson<unknown>('/api/settings', { method: 'PATCH', body: patch });
    return unwrap<UserSettings>(data, 'settings');
  },

  async listBooks(): Promise<BookItem[]> {
    const data = await requestJson<unknown>('/api/books');
    if (Array.isArray(data)) return data as BookItem[];
    const books = unwrap<unknown>(data, 'books');
    return Array.isArray(books) ? (books as BookItem[]) : [];
  },

  async uploadBook(formData: FormData): Promise<BookItem> {
    const data = await requestJson<unknown>('/api/books/upload', { method: 'POST', formData });
    return unwrap<BookItem>(data, 'book');
  },

  async importText(input: { title: string; author?: string; text: string }): Promise<BookItem> {
    const data = await requestJson<unknown>('/api/books/import-text', {
      method: 'POST',
      body: input,
    });
    return unwrap<BookItem>(data, 'book');
  },

  async importUrl(input: { url: string; title?: string }): Promise<BookItem> {
    const data = await requestJson<unknown>('/api/books/import-url', {
      method: 'POST',
      body: input,
    });
    return unwrap<BookItem>(data, 'book');
  },

  async deleteBook(bookId: string): Promise<void> {
    await requestVoid(`/api/books/${encodeURIComponent(bookId)}`, { method: 'DELETE' });
  },

  async syncDrive(): Promise<DriveSyncResult> {
    return requestJson<DriveSyncResult>('/api/books/sync-drive', { method: 'POST', body: {} });
  },

  async fetchBookFile(
    bookId: string,
  ): Promise<{ buffer: ArrayBuffer; mimeType: string }> {
    const cached = await getCachedBookFile(bookId).catch(() => null);
    if (cached) return cached;

    const res = await fetch(
      `${getApiBaseUrl()}/api/books/${encodeURIComponent(bookId)}/file`,
      { credentials: 'include', headers: buildHeaders(false) },
    );
    if (!res.ok) throw new ApiError(res.status, await errorMessageFrom(res));

    const mimeType = (res.headers.get('Content-Type') ?? '').split(';')[0].trim()
      || 'application/octet-stream';
    const buffer = await res.arrayBuffer();
    // Cache a structured-clone copy; failures (quota/full) must not break reading.
    await putCachedBookFile(bookId, buffer, mimeType).catch(() => undefined);
    return { buffer, mimeType };
  },

  getCoverUrl(bookId: string): string {
    return `${getApiBaseUrl()}/api/books/${encodeURIComponent(bookId)}/cover`;
  },

  saveProgress(
    bookId: string,
    data: {
      progressCfi: string;
      progressFraction: number;
      currentChapter?: number;
      chapterTitle?: string;
      wordCount?: number;
    },
  ): Promise<void> {
    const payload: ProgressPayload = { bookId, ...data };
    return new Promise<void>((resolve, reject) => {
      const existing = pendingProgress.get(bookId);
      if (existing) {
        // Coalesce: latest position wins, callers share the eventual send.
        existing.payload = payload;
        existing.waiters.push({ resolve, reject });
        if (existing.timer) clearTimeout(existing.timer);
        existing.timer = setTimeout(() => void flushPendingProgress(bookId), PROGRESS_DEBOUNCE_MS);
        return;
      }
      const entry: PendingProgress = {
        payload,
        timer: setTimeout(() => void flushPendingProgress(bookId), PROGRESS_DEBOUNCE_MS),
        waiters: [{ resolve, reject }],
      };
      pendingProgress.set(bookId, entry);
    });
  },

  async recordSession(session: ReadingSessionInput): Promise<void> {
    try {
      await requestVoid('/api/sessions', { method: 'POST', body: session });
    } catch (error) {
      if (isNetworkError(error)) {
        await enqueueOfflineSync('session', session).catch(() => undefined);
        return;
      }
      throw error;
    }
  },

  async flushOfflineQueue(): Promise<void> {
    // Drain whatever is already queued first (background sync must never
    // surface errors to the caller — e.g. an 'online' event handler).
    try {
      await drainOfflineSyncQueue(async (item) => {
        if (item.type === 'progress') {
          await sendProgress(item.payload as ProgressPayload);
        } else {
          await requestVoid('/api/sessions', {
            method: 'POST',
            body: item.payload as ReadingSessionInput,
          });
        }
      });
    } catch {
      // Still offline or a poison item: the queue keeps the remainder.
    }
    await flushAllPendingProgress().catch(() => undefined);
  },

  async listVocab(params?: { status?: string; priority?: string; q?: string }): Promise<Lexeme[]> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.priority) qs.set('priority', params.priority);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const data = await requestJson<unknown>(`/api/vocab${suffix}`);
    if (Array.isArray(data)) return data as Lexeme[];
    const record = data as Record<string, unknown> | null;
    const list = record?.lexemes ?? record?.vocab ?? record?.items;
    return Array.isArray(list) ? (list as Lexeme[]) : [];
  },

  async captureVocab(input: {
    term: string;
    lemma?: string;
    contextualDefinition: string;
    simpleEnglish: string;
    nativeGloss: string;
    nativeLang: string;
    sentence: string;
    bookId?: string;
    chapterIndex?: number;
    cfi?: string;
  }): Promise<Lexeme> {
    const data = await requestJson<unknown>('/api/vocab/capture', { method: 'POST', body: input });
    return unwrap<Lexeme>(data, 'lexeme');
  },

  async updateVocabStatus(id: string, status: WordStatus): Promise<Lexeme> {
    const data = await requestJson<unknown>(`/api/vocab/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { status },
    });
    return unwrap<Lexeme>(data, 'lexeme');
  },

  async deleteVocab(id: string): Promise<void> {
    await requestVoid(`/api/vocab/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async aiLookup(req: LookupRequest): Promise<LookupResult> {
    return requestJson<LookupResult>('/api/ai/lookup', { method: 'POST', body: req });
  },

  async aiSimplify(req: SimplifyRequest): Promise<SimplifyResult> {
    return requestJson<SimplifyResult>('/api/ai/simplify', { method: 'POST', body: req });
  },

  async aiWarmup(req: {
    bookId: string;
    chapterKey: string;
    chapterTitle: string;
    chapterText: string;
  }): Promise<WarmupBrief> {
    return requestJson<WarmupBrief>('/api/ai/warmup', { method: 'POST', body: req });
  },

  async getReviewQueue(): Promise<{ cards: ReviewCard[]; totalDue: number }> {
    const data = await requestJson<unknown>('/api/review/queue');
    if (Array.isArray(data)) {
      return { cards: data as ReviewCard[], totalDue: (data as ReviewCard[]).length };
    }
    const record = (data ?? {}) as { cards?: ReviewCard[]; totalDue?: number };
    return {
      cards: record.cards ?? [],
      totalDue: record.totalDue ?? record.cards?.length ?? 0,
    };
  },

  async rateReviewCard(
    lexemeId: string,
    rating: FSRSRating,
  ): Promise<{ lexeme: Lexeme; intervalDays: number; graduatedToKnown: boolean }> {
    return requestJson<{ lexeme: Lexeme; intervalDays: number; graduatedToKnown: boolean }>(
      `/api/review/${encodeURIComponent(lexemeId)}/rate`,
      { method: 'POST', body: { rating } },
    );
  },

  async getFreshContext(
    lexemeId: string,
  ): Promise<{ sentence: string; cloze: string }> {
    const data = await requestJson<{
      sentence?: string;
      cloze?: string;
      freshSentence?: string;
      freshCloze?: string;
    }>(`/api/review/${encodeURIComponent(lexemeId)}/fresh-context`, { method: 'POST', body: {} });
    const sentence = data?.sentence ?? data?.freshSentence ?? '';
    return { sentence, cloze: data?.cloze ?? data?.freshCloze ?? sentence };
  },

  async getTelemetry(): Promise<TelemetrySummary> {
    const data = await requestJson<unknown>('/api/telemetry');
    return unwrap<TelemetrySummary>(data, 'telemetry');
  },
};
