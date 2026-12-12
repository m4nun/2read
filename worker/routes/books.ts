import { Hono } from 'hono';

import type { BookFormat, DriveSyncResult } from '../../shared/types';
import type { AppEnv, CloudflareEnv } from '../env';
import { readUserSettings, toBookItem } from '../lib/db';
import type { BookRow } from '../lib/db';
import { asString, countWords, newId, toInt } from '../lib/util';
import {
  buildEpub,
  buildEpubFromText,
  fetchAndCleanArticle,
  paragraphsFromText,
} from '../services/articleToEpub';
import {
  DriveAuthError,
  downloadDriveFile,
  ensureUserDriveFolders,
  getValidDriveAccessToken,
  listDriveBooksInFolder,
  trashDriveFile,
  uploadFileToDrive,
  verifyAndEnsureDriveFolders,
} from '../services/googleDrive';

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
const LOCAL_PREFIX = 'local:';

type UploadFormat = 'epub' | 'pdf' | 'mobi' | 'fb2' | 'cbz' | 'txt';

const EXTENSION_FORMATS: Record<string, UploadFormat> = {
  epub: 'epub',
  pdf: 'pdf',
  mobi: 'mobi',
  azw3: 'mobi',
  fb2: 'fb2',
  cbz: 'cbz',
  txt: 'txt',
};

const CONTENT_TYPES: Record<string, string> = {
  epub: 'application/epub+zip',
  pdf: 'application/pdf',
  mobi: 'application/x-mobipocket-ebook',
  fb2: 'application/x-fictionbook+xml',
  cbz: 'application/vnd.comicbook+zip',
  txt: 'text/plain; charset=utf-8',
  article: 'application/epub+zip',
  text: 'application/epub+zip',
};

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : '';
}

function titleFromFilename(filename: string): string {
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  return base.replace(/[_]+/g, ' ').trim() || 'Untitled';
}

function safeDriveFilename(title: string, ext: string): string {
  const clean = title
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
  return `${clean || 'Book'}.${ext}`;
}

function contentTypeFor(format: string): string {
  return CONTENT_TYPES[format] ?? 'application/octet-stream';
}

async function loadBook(
  env: CloudflareEnv,
  userId: string,
  bookId: string
): Promise<BookRow | null> {
  return env.DB.prepare('SELECT * FROM books WHERE id = ? AND user_id = ? LIMIT 1')
    .bind(bookId, userId)
    .first<BookRow>();
}

interface InsertBookInput {
  id: string;
  userId: string;
  title: string;
  author: string;
  format: BookFormat;
  driveFileId: string;
  coverDriveFileId: string | null;
  driveFileName: string;
  fileSize: number;
  wordCount: number;
  sourceUrl: string | null;
}

async function insertBook(env: CloudflareEnv, input: InsertBookInput): Promise<BookRow> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO books (
       id, user_id, title, author, format, drive_file_id, cover_drive_file_id,
       drive_file_name, file_size, word_count, source_url, progress_cfi,
       progress_fraction, current_chapter, chapter_title, last_opened_at,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, NULL, NULL, ?, ?)`
  )
    .bind(
      input.id,
      input.userId,
      input.title,
      input.author,
      input.format,
      input.driveFileId,
      input.coverDriveFileId,
      input.driveFileName,
      input.fileSize,
      input.wordCount,
      input.sourceUrl,
      now,
      now
    )
    .run();

  const row = await loadBook(env, input.userId, input.id);
  if (!row) throw new Error('Failed to persist book metadata.');
  return row;
}

function parseBodyRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

function pickFile(value: unknown): File | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  return candidate instanceof File ? candidate : null;
}

/**
 * Stores a book (or cover) either in the user's Google Drive folder, or in D1
 * `local_dev_blobs` ONLY when running in `DEV_AUTH_BYPASS=true` without Google OAuth.
 */
async function storeBinary(
  env: CloudflareEnv,
  userId: string,
  input: {
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
    isCover?: boolean;
  }
): Promise<{ fileId: string; fileName: string }> {
  const accessToken = await getValidDriveAccessToken(env, userId);

  if (accessToken) {
    const folders = await ensureUserDriveFolders(env, userId, accessToken);
    const targetFolderId = input.isCover ? folders.coversFolderId : folders.booksFolderId;
    const uploaded = await uploadFileToDrive(accessToken, targetFolderId, {
      name: input.fileName,
      mimeType: input.mimeType,
      bytes: input.bytes,
    });
    return { fileId: uploaded.id, fileName: uploaded.name };
  }

  if (env.DEV_AUTH_BYPASS === 'true') {
    const blobId = newId();
    await env.DB.prepare(
      'INSERT INTO local_dev_blobs (id, user_id, content_type, data, created_at) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(blobId, userId, input.mimeType, input.bytes, Date.now())
      .run();
    return { fileId: `${LOCAL_PREFIX}${blobId}`, fileName: input.fileName };
  }

  throw new DriveAuthError(
    'Google Drive is not connected. Sign in with Google to save books to your Drive.'
  );
}

async function readLocalDevBlob(
  env: CloudflareEnv,
  userId: string,
  driveFileId: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const blobId = driveFileId.slice(LOCAL_PREFIX.length);
  const row = await env.DB.prepare(
    'SELECT content_type, data FROM local_dev_blobs WHERE id = ? AND user_id = ? LIMIT 1'
  )
    .bind(blobId, userId)
    .first<{ content_type: string; data: ArrayBuffer | number[] }>();
  if (!row || !row.data) return null;
  const bytes =
    row.data instanceof ArrayBuffer
      ? new Uint8Array(row.data)
      : new Uint8Array(row.data);
  return { bytes, contentType: row.content_type };
}

function parseRangeHeader(
  header: string | null,
  size: number
): { start: number; end: number } | 'invalid' | null {
  if (!header) return null;
  if (size <= 0) return 'invalid';

  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';

  const [, startRaw, endRaw] = match;
  if (startRaw === '' && endRaw === '') return 'invalid';

  if (startRaw === '') {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(startRaw);
  const end = endRaw === '' ? size - 1 : Math.min(Number(endRaw), size - 1);
  if (!Number.isFinite(start) || start < 0 || start >= size || end < start) return 'invalid';
  return { start, end };
}

async function etagForBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  let hex = '';
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, '0');
  return `"${hex.slice(0, 32)}"`;
}

export const booksRoutes = new Hono<AppEnv>();

/* ------------------------------------------------------------------ */
/* List                                                                */
/* ------------------------------------------------------------------ */

booksRoutes.get('/', async (c) => {
  const user = c.get('user');
  const rows = await c.env.DB.prepare(
    `SELECT * FROM books
     WHERE user_id = ?
     ORDER BY COALESCE(last_opened_at, created_at) DESC`
  )
    .bind(user.id)
    .all<BookRow>();

  return c.json({ books: rows.results.map(toBookItem) });
});

/* ------------------------------------------------------------------ */
/* Sync User's Google Drive Folder                                     */
/* ------------------------------------------------------------------ */

booksRoutes.post('/sync-drive', async (c) => {
  const user = c.get('user');
  try {
    const accessToken = await getValidDriveAccessToken(c.env, user.id);
    if (!accessToken) {
      const settings = await readUserSettings(c.env.DB, user.id);
      if (c.env.DEV_AUTH_BYPASS === 'true') {
        const result: DriveSyncResult = {
          added: 0,
          removed: 0,
          totalInFolder: 0,
          folderPath: settings.driveFolderPath,
        };
        return c.json(result);
      }
      return c.json(
        { error: 'Google Drive is not connected. Sign in with Google first.' },
        401
      );
    }

    const { booksFolderId, folderPath } = await verifyAndEnsureDriveFolders(
      c.env,
      user.id,
      accessToken
    );

    const driveFiles = await listDriveBooksInFolder(accessToken, booksFolderId);
    const supportedFiles = driveFiles.filter((f) => Boolean(EXTENSION_FORMATS[extensionOf(f.name)]));

    const existingRows = await c.env.DB.prepare(
      'SELECT id, drive_file_id FROM books WHERE user_id = ?'
    )
      .bind(user.id)
      .all<{ id: string; drive_file_id: string }>();

    const existingByDriveId = new Map<string, string>();
    for (const row of existingRows.results) {
      existingByDriveId.set(row.drive_file_id, row.id);
    }

    const activeDriveIds = new Set<string>();
    let added = 0;

    for (const f of supportedFiles) {
      activeDriveIds.add(f.id);
      if (existingByDriveId.has(f.id)) continue;

      const ext = extensionOf(f.name);
      const mapped = EXTENSION_FORMATS[ext];
      if (!mapped) continue;

      const format: BookFormat = mapped === 'txt' ? 'text' : mapped;
      await insertBook(c.env, {
        id: newId(),
        userId: user.id,
        title: titleFromFilename(f.name),
        author: 'Google Drive',
        format,
        driveFileId: f.id,
        coverDriveFileId: null,
        driveFileName: f.name,
        fileSize: f.size,
        wordCount: 0,
        sourceUrl: null,
      });
      added++;
    }

    // Remove D1 rows whose Google Drive file was moved/deleted from the synced folder
    // (leave local dev blobs untouched)
    let removed = 0;
    for (const row of existingRows.results) {
      if (row.drive_file_id.startsWith(LOCAL_PREFIX)) continue;
      if (!activeDriveIds.has(row.drive_file_id)) {
        await c.env.DB.prepare('DELETE FROM books WHERE id = ? AND user_id = ?')
          .bind(row.id, user.id)
          .run();
        removed++;
      }
    }

    const result: DriveSyncResult = {
      added,
      removed,
      totalInFolder: supportedFiles.length,
      folderPath,
    };
    return c.json(result);
  } catch (error) {
    if (error instanceof DriveAuthError) {
      return c.json({ error: error.message }, 401);
    }
    const message = error instanceof Error ? error.message : 'Google Drive sync failed.';
    return c.json({ error: message }, 502);
  }
});

/* ------------------------------------------------------------------ */
/* Upload (multipart -> Google Drive folder)                           */
/* ------------------------------------------------------------------ */

booksRoutes.post('/upload', async (c) => {
  const user = c.get('user');

  let body: Record<string, unknown>;
  try {
    body = parseBodyRecord(await c.req.parseBody());
  } catch {
    return c.json({ error: 'Invalid multipart/form-data body.' }, 400);
  }

  const file = pickFile(body.file);
  if (!file) return c.json({ error: 'A `file` field is required.' }, 400);
  if (file.size <= 0) return c.json({ error: 'The uploaded file is empty.' }, 400);
  if (file.size > MAX_UPLOAD_BYTES) {
    return c.json({ error: 'File exceeds the 100 MB limit.' }, 413);
  }

  const extension = extensionOf(file.name || '');
  const uploadFormat = EXTENSION_FORMATS[extension];
  if (!uploadFormat) {
    return c.json(
      { error: 'Unsupported format. Upload EPUB, PDF, MOBI, AZW3, FB2, CBZ, or TXT.' },
      415
    );
  }

  const bookId = newId();
  const title = asString(body.title).trim() || titleFromFilename(file.name || 'Untitled');
  const author = asString(body.author).trim() || 'Unknown';
  const providedWordCount = toInt(body.wordCount, 0);

  let storedBytes: Uint8Array;
  let storedExtension = extension;
  let format: BookFormat;
  let wordCount = providedWordCount > 0 ? providedWordCount : 0;

  if (uploadFormat === 'txt') {
    const rawText = await file.text();
    if (!rawText.trim()) {
      return c.json({ error: 'The uploaded text file is empty.' }, 400);
    }
    storedBytes = buildEpubFromText(title, author, rawText);
    storedExtension = 'epub';
    format = 'text';
    if (wordCount === 0) wordCount = countWords(rawText);
  } else {
    storedBytes = new Uint8Array(await file.arrayBuffer());
    format = uploadFormat;
  }

  try {
    const driveName = safeDriveFilename(title, storedExtension);
    const saved = await storeBinary(c.env, user.id, {
      fileName: driveName,
      mimeType: contentTypeFor(storedExtension),
      bytes: storedBytes,
    });

    const coverFile = pickFile(body.cover);
    let coverFileId: string | null = null;
    if (coverFile && coverFile.size > 0) {
      const savedCover = await storeBinary(c.env, user.id, {
        fileName: `${bookId}.jpg`,
        mimeType: coverFile.type || 'image/jpeg',
        bytes: new Uint8Array(await coverFile.arrayBuffer()),
        isCover: true,
      });
      coverFileId = savedCover.fileId;
    }

    const row = await insertBook(c.env, {
      id: bookId,
      userId: user.id,
      title,
      author,
      format,
      driveFileId: saved.fileId,
      coverDriveFileId: coverFileId,
      driveFileName: saved.fileName,
      fileSize: storedBytes.byteLength,
      wordCount,
      sourceUrl: null,
    });

    return c.json({ book: toBookItem(row) }, 201);
  } catch (error) {
    if (error instanceof DriveAuthError) return c.json({ error: error.message }, 401);
    const message = error instanceof Error ? error.message : 'Book upload failed.';
    return c.json({ error: message }, 502);
  }
});

/* ------------------------------------------------------------------ */
/* Import pasted text -> EPUB in Google Drive                          */
/* ------------------------------------------------------------------ */

booksRoutes.post('/import-text', async (c) => {
  const user = c.get('user');

  let body: Record<string, unknown>;
  try {
    body = parseBodyRecord(await c.req.json());
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const title = asString(body.title).trim();
  const author = asString(body.author).trim() || 'Personal Note';
  const text = asString(body.text);

  if (!title) return c.json({ error: '`title` is required.' }, 400);
  if (!text.trim()) return c.json({ error: '`text` is required.' }, 400);

  const bookId = newId();
  const bytes = buildEpub({
    title,
    author,
    paragraphs: paragraphsFromText(text),
  });

  try {
    const saved = await storeBinary(c.env, user.id, {
      fileName: safeDriveFilename(title, 'epub'),
      mimeType: contentTypeFor('epub'),
      bytes,
    });

    const row = await insertBook(c.env, {
      id: bookId,
      userId: user.id,
      title,
      author,
      format: 'text',
      driveFileId: saved.fileId,
      coverDriveFileId: null,
      driveFileName: saved.fileName,
      fileSize: bytes.byteLength,
      wordCount: countWords(text),
      sourceUrl: null,
    });

    return c.json({ book: toBookItem(row) }, 201);
  } catch (error) {
    if (error instanceof DriveAuthError) return c.json({ error: error.message }, 401);
    const message = error instanceof Error ? error.message : 'Text import failed.';
    return c.json({ error: message }, 502);
  }
});

/* ------------------------------------------------------------------ */
/* Import a web article by URL -> EPUB in Google Drive                 */
/* ------------------------------------------------------------------ */

booksRoutes.post('/import-url', async (c) => {
  const user = c.get('user');

  let body: Record<string, unknown>;
  try {
    body = parseBodyRecord(await c.req.json());
  } catch {
    return c.json({ error: 'Invalid JSON body.' }, 400);
  }

  const url = asString(body.url).trim();
  if (!url) return c.json({ error: '`url` is required.' }, 400);

  let article;
  try {
    article = await fetchAndCleanArticle(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not fetch that article.';
    return c.json({ error: message }, 422);
  }

  const title = asString(body.title).trim() || article.title || 'Untitled article';
  const bookId = newId();
  const bytes = buildEpub({
    title,
    author: article.author,
    paragraphs: article.paragraphs,
  });

  try {
    const saved = await storeBinary(c.env, user.id, {
      fileName: safeDriveFilename(title, 'epub'),
      mimeType: contentTypeFor('epub'),
      bytes,
    });

    const row = await insertBook(c.env, {
      id: bookId,
      userId: user.id,
      title,
      author: article.author,
      format: 'article',
      driveFileId: saved.fileId,
      coverDriveFileId: null,
      driveFileName: saved.fileName,
      fileSize: bytes.byteLength,
      wordCount: article.wordCount,
      sourceUrl: url,
    });

    return c.json({ book: toBookItem(row) }, 201);
  } catch (error) {
    if (error instanceof DriveAuthError) return c.json({ error: error.message }, 401);
    const message = error instanceof Error ? error.message : 'Article import failed.';
    return c.json({ error: message }, 502);
  }
});

/* ------------------------------------------------------------------ */
/* Stream the book file from User's Google Drive (Range-aware)         */
/* ------------------------------------------------------------------ */

booksRoutes.get('/:id/file', async (c) => {
  const user = c.get('user');
  const book = await loadBook(c.env, user.id, c.req.param('id'));
  if (!book) return c.json({ error: 'Book not found.' }, 404);

  // Local dev bypass fallback
  if (book.drive_file_id.startsWith(LOCAL_PREFIX)) {
    const blob = await readLocalDevBlob(c.env, user.id, book.drive_file_id);
    if (!blob) return c.json({ error: 'Local book file missing.' }, 404);

    const total = blob.bytes.byteLength;
    const etag = await etagForBytes(blob.bytes);

    const ifNoneMatch = c.req.header('If-None-Match');
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }

    const range = parseRangeHeader(c.req.header('Range') ?? null, total);
    if (range === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${total}`,
          'Accept-Ranges': 'bytes',
          ETag: etag,
        },
      });
    }

    const headers = new Headers({
      'Content-Type': blob.contentType || contentTypeFor(book.format),
      'Cache-Control': 'private, max-age=31536000, immutable',
      'Accept-Ranges': 'bytes',
      ETag: etag,
    });

    if (range) {
      const slice = blob.bytes.subarray(range.start, range.end + 1);
      headers.set('Content-Length', String(slice.byteLength));
      headers.set('Content-Range', `bytes ${range.start}-${range.end}/${total}`);
      return new Response(slice as unknown as BodyInit, { status: 206, headers });
    }

    headers.set('Content-Length', String(total));
    return new Response(blob.bytes as unknown as BodyInit, { status: 200, headers });
  }

  try {
    const accessToken = await getValidDriveAccessToken(c.env, user.id);
    if (!accessToken) {
      return c.json({ error: 'Google Drive authorization required.' }, 401);
    }

    const upstream = await downloadDriveFile(
      accessToken,
      book.drive_file_id,
      c.req.header('Range')
    );

    if (!upstream.ok && upstream.status !== 206) {
      return c.json(
        { error: `Could not read book from Google Drive (${upstream.status}).` },
        upstream.status === 404 ? 404 : 502
      );
    }

    // If user manually dropped a `.txt` into Drive, convert on the fly to EPUB for foliate-js
    if (book.drive_file_name?.toLowerCase().endsWith('.txt')) {
      const rawText = await upstream.text();
      const epubBytes = buildEpubFromText(book.title, book.author, rawText);
      return new Response(epubBytes as unknown as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': contentTypeFor('epub'),
          'Content-Length': String(epubBytes.byteLength),
          'Cache-Control': 'private, max-age=31536000, immutable',
        },
      });
    }

    const headers = new Headers();
    headers.set('Content-Type', contentTypeFor(book.format));
    headers.set('Cache-Control', 'private, max-age=31536000, immutable');
    headers.set('Accept-Ranges', 'bytes');
    const len = upstream.headers.get('Content-Length');
    if (len) headers.set('Content-Length', len);
    const contentRange = upstream.headers.get('Content-Range');
    if (contentRange) headers.set('Content-Range', contentRange);

    return new Response(upstream.body, {
      status: upstream.status === 206 ? 206 : 200,
      headers,
    });
  } catch (error) {
    if (error instanceof DriveAuthError) return c.json({ error: error.message }, 401);
    return c.json({ error: 'Failed to stream book from Google Drive.' }, 502);
  }
});

/* ------------------------------------------------------------------ */
/* Serve the cover                                                     */
/* ------------------------------------------------------------------ */

booksRoutes.get('/:id/cover', async (c) => {
  const user = c.get('user');
  const book = await loadBook(c.env, user.id, c.req.param('id'));
  if (!book || !book.cover_drive_file_id) {
    return c.json({ error: 'Cover not found.' }, 404);
  }

  if (book.cover_drive_file_id.startsWith(LOCAL_PREFIX)) {
    const blob = await readLocalDevBlob(c.env, user.id, book.cover_drive_file_id);
    if (!blob) return c.json({ error: 'Cover not found.' }, 404);
    return new Response(blob.bytes as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': blob.contentType || 'image/jpeg',
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  }

  const accessToken = await getValidDriveAccessToken(c.env, user.id).catch(() => null);
  if (!accessToken) return c.json({ error: 'Unauthorized.' }, 401);

  const upstream = await downloadDriveFile(accessToken, book.cover_drive_file_id);
  if (!upstream.ok) return c.json({ error: 'Cover not found.' }, 404);

  return new Response(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') || 'image/jpeg',
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  });
});

/* ------------------------------------------------------------------ */
/* Delete (moves file to Google Drive Trash + removes D1 record)       */
/* ------------------------------------------------------------------ */

booksRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const book = await loadBook(c.env, user.id, c.req.param('id'));
  if (!book) return c.json({ error: 'Book not found.' }, 404);

  if (book.drive_file_id.startsWith(LOCAL_PREFIX)) {
    const blobId = book.drive_file_id.slice(LOCAL_PREFIX.length);
    await c.env.DB.prepare('DELETE FROM local_dev_blobs WHERE id = ? AND user_id = ?')
      .bind(blobId, user.id)
      .run();
    if (book.cover_drive_file_id?.startsWith(LOCAL_PREFIX)) {
      const coverId = book.cover_drive_file_id.slice(LOCAL_PREFIX.length);
      await c.env.DB.prepare('DELETE FROM local_dev_blobs WHERE id = ? AND user_id = ?')
        .bind(coverId, user.id)
        .run();
    }
  } else {
    const accessToken = await getValidDriveAccessToken(c.env, user.id).catch(() => null);
    if (accessToken) {
      await trashDriveFile(accessToken, book.drive_file_id);
      if (book.cover_drive_file_id) {
        await trashDriveFile(accessToken, book.cover_drive_file_id);
      }
    }
  }

  await c.env.DB.prepare('DELETE FROM books WHERE id = ? AND user_id = ?')
    .bind(book.id, user.id)
    .run();

  return c.json({ ok: true });
});

export default booksRoutes;
