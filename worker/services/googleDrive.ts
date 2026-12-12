import type { CloudflareEnv } from '../env';
import { readUserSettings } from '../lib/db';
import type { UserRow } from '../lib/db';
import { base64UrlEncode } from '../lib/util';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/* ------------------------------------------------------------------ */
/* AES-GCM Token Encryption at Rest (Web Crypto, zero dependencies)    */
/* ------------------------------------------------------------------ */

function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function deriveAesKey(env: CloudflareEnv): Promise<CryptoKey> {
  const secret = env.SESSION_SECRET || 'contextread-dev-insecure-session-secret';
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(secret));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptToken(env: CloudflareEnv, plaintext: string): Promise<string> {
  const key = await deriveAesKey(env);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plaintext))
  );
  const combined = new Uint8Array(iv.length + cipher.length);
  combined.set(iv, 0);
  combined.set(cipher, iv.length);
  return `v1.${base64UrlEncode(combined)}`;
}

export async function decryptToken(env: CloudflareEnv, encoded: string | null): Promise<string | null> {
  if (!encoded) return null;
  if (!encoded.startsWith('v1.')) return encoded;
  try {
    const raw = base64UrlDecode(encoded.slice(3));
    if (raw.length <= 12) return null;
    const iv = raw.subarray(0, 12);
    const cipher = raw.subarray(12);
    const key = await deriveAesKey(env);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
    return decoder.decode(plain);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Path Normalization & OAuth Access Token Refresh                     */
/* ------------------------------------------------------------------ */

export function normalizeDriveFolderPath(raw: string): string {
  const segments = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..');
  if (segments.length === 0) return 'ContextRead/Books';
  return segments.slice(0, 6).join('/');
}

function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export class DriveAuthError extends Error {
  readonly code: string;
  constructor(message: string, code = 'drive_auth_required') {
    super(message);
    this.name = 'DriveAuthError';
    this.code = code;
  }
}

export async function getValidDriveAccessToken(
  env: CloudflareEnv,
  userId: string
): Promise<string | null> {
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ? LIMIT 1')
    .bind(userId)
    .first<UserRow>();
  if (!user) return null;

  const accessToken = await decryptToken(env, user.google_access_token);
  const refreshToken = await decryptToken(env, user.google_refresh_token);

  if (!accessToken && !refreshToken) return null;

  const expiresAt = user.google_token_expires_at ?? 0;
  if (accessToken && expiresAt > Date.now() + 60_000) {
    return accessToken;
  }

  if (!refreshToken || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return accessToken;
  }

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  if (!res.ok) {
    throw new DriveAuthError(
      'Google Drive authorization expired. Please sign in with Google again.'
    );
  }

  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
  };
  if (!data.access_token) {
    throw new DriveAuthError('Failed to refresh Google Drive access token.');
  }

  const nextExpiresAt = Date.now() + (data.expires_in ?? 3600) * 1000;
  const encAccess = await encryptToken(env, data.access_token);
  const encRefresh = data.refresh_token
    ? await encryptToken(env, data.refresh_token)
    : user.google_refresh_token;

  await env.DB.prepare(
    `UPDATE users
     SET google_access_token = ?, google_refresh_token = ?, google_token_expires_at = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(encAccess, encRefresh, nextExpiresAt, Date.now(), userId)
    .run();

  return data.access_token;
}

/* ------------------------------------------------------------------ */
/* Folder Path Resolution & Caching                                    */
/* ------------------------------------------------------------------ */

async function findOrCreateChildFolder(
  accessToken: string,
  parentId: string,
  name: string
): Promise<string> {
  const q = `name = '${escapeDriveQuery(name)}' and '${escapeDriveQuery(parentId)}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`;
  const searchUrl = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1&spaces=drive`;
  const searchRes = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!searchRes.ok) {
    throw new Error(`Google Drive folder lookup failed (${searchRes.status}).`);
  }
  const searchData = (await searchRes.json()) as { files?: Array<{ id: string }> };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const createRes = await fetch(`${DRIVE_API}/files?fields=id`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name,
      mimeType: FOLDER_MIME,
      parents: [parentId],
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Failed to create Google Drive folder "${name}" (${createRes.status}).`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

async function folderExists(accessToken: string, folderId: string): Promise<boolean> {
  const res = await fetch(
    `${DRIVE_API}/files/${encodeURIComponent(folderId)}?fields=id,trashed`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) return false;
  const meta = (await res.json()) as { id?: string; trashed?: boolean };
  return Boolean(meta.id && !meta.trashed);
}

export async function ensureUserDriveFolders(
  env: CloudflareEnv,
  userId: string,
  accessToken: string
): Promise<{ booksFolderId: string; coversFolderId: string; folderPath: string }> {
  const [user, settings] = await Promise.all([
    env.DB.prepare(
      'SELECT drive_books_folder_id, drive_covers_folder_id FROM users WHERE id = ? LIMIT 1'
    )
      .bind(userId)
      .first<{ drive_books_folder_id: string | null; drive_covers_folder_id: string | null }>(),
    readUserSettings(env.DB, userId),
  ]);

  const folderPath = normalizeDriveFolderPath(settings.driveFolderPath);

  if (user?.drive_books_folder_id && user?.drive_covers_folder_id) {
    return {
      booksFolderId: user.drive_books_folder_id,
      coversFolderId: user.drive_covers_folder_id,
      folderPath,
    };
  }

  let parentId = 'root';
  for (const segment of folderPath.split('/')) {
    parentId = await findOrCreateChildFolder(accessToken, parentId, segment);
  }
  const booksFolderId = parentId;
  const coversFolderId = await findOrCreateChildFolder(accessToken, booksFolderId, '.covers');

  await env.DB.prepare(
    'UPDATE users SET drive_books_folder_id = ?, drive_covers_folder_id = ?, updated_at = ? WHERE id = ?'
  )
    .bind(booksFolderId, coversFolderId, Date.now(), userId)
    .run();

  return { booksFolderId, coversFolderId, folderPath };
}

export async function verifyAndEnsureDriveFolders(
  env: CloudflareEnv,
  userId: string,
  accessToken: string
): Promise<{ booksFolderId: string; coversFolderId: string; folderPath: string }> {
  const current = await ensureUserDriveFolders(env, userId, accessToken);
  const ok = await folderExists(accessToken, current.booksFolderId);
  if (ok) return current;

  // Cached folder was deleted/trashed in Google Drive — clear cache and recreate
  await env.DB.prepare(
    'UPDATE users SET drive_books_folder_id = NULL, drive_covers_folder_id = NULL WHERE id = ?'
  )
    .bind(userId)
    .run();
  return ensureUserDriveFolders(env, userId, accessToken);
}

/* ------------------------------------------------------------------ */
/* File Upload, Streaming Download, List & Trash                       */
/* ------------------------------------------------------------------ */

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime?: string;
}

export async function uploadFileToDrive(
  accessToken: string,
  folderId: string,
  input: { name: string; mimeType: string; bytes: Uint8Array }
): Promise<DriveFileMeta> {
  const boundary = `cr_boundary_${crypto.randomUUID().replace(/-/g, '')}`;
  const metadata = JSON.stringify({
    name: input.name,
    parents: [folderId],
    mimeType: input.mimeType,
  });

  const part1 = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: ${input.mimeType}\r\n\r\n`
  );
  const part2 = encoder.encode(`\r\n--${boundary}--`);

  const body = new Uint8Array(part1.byteLength + input.bytes.byteLength + part2.byteLength);
  body.set(part1, 0);
  body.set(input.bytes, part1.byteLength);
  body.set(part2, part1.byteLength + input.bytes.byteLength);

  const res = await fetch(
    `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive upload failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    id: string;
    name: string;
    mimeType?: string;
    size?: string;
    modifiedTime?: string;
  };
  return {
    id: data.id,
    name: data.name,
    mimeType: data.mimeType || input.mimeType,
    size: Number(data.size ?? input.bytes.byteLength),
    modifiedTime: data.modifiedTime,
  };
}

export async function downloadDriveFile(
  accessToken: string,
  fileId: string,
  rangeHeader?: string | null
): Promise<Response> {
  const headers = new Headers({ Authorization: `Bearer ${accessToken}` });
  if (rangeHeader) headers.set('Range', rangeHeader);

  return fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    method: 'GET',
    headers,
  });
}

export async function trashDriveFile(accessToken: string, fileId: string): Promise<void> {
  await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ trashed: true }),
  }).catch(() => undefined);
}

export async function listDriveBooksInFolder(
  accessToken: string,
  folderId: string
): Promise<DriveFileMeta[]> {
  const results: DriveFileMeta[] = [];
  let pageToken: string | undefined;

  do {
    const q = `'${escapeDriveQuery(folderId)}' in parents and trashed = false and mimeType != '${FOLDER_MIME}'`;
    const params = new URLSearchParams({
      q,
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime)',
      pageSize: '200',
      spaces: 'drive',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetch(`${DRIVE_API}/files?${params.toString()}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      throw new Error(`Google Drive list failed (${res.status}).`);
    }
    const data = (await res.json()) as {
      nextPageToken?: string;
      files?: Array<{
        id: string;
        name: string;
        mimeType?: string;
        size?: string;
        modifiedTime?: string;
      }>;
    };

    for (const f of data.files ?? []) {
      results.push({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType || 'application/octet-stream',
        size: Number(f.size ?? 0),
        modifiedTime: f.modifiedTime,
      });
    }

    pageToken = data.nextPageToken;
  } while (pageToken && results.length < 1000);

  return results;
}
