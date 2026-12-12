import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

import type { User } from '../shared/types';
import type { AppEnv, CloudflareEnv } from './env';
import { ensureUserSettings } from './lib/db';
import type { UserRow } from './lib/db';
import {
  base64UrlDecodeToString,
  base64UrlEncode,
  isHttpsUrl,
  newId,
  randomToken,
  timingSafeEqual,
} from './lib/util';
import { encryptToken } from './services/googleDrive';

const SESSION_COOKIE = 'cr_session';
const STATE_COOKIE = 'cr_oauth_state';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const STATE_TTL_SECONDS = 600; // 10 minutes

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo';
const GOOGLE_SCOPES = 'openid email profile https://www.googleapis.com/auth/drive';

interface OAuthStatePayload {
  state: string;
  platform: 'web' | 'android';
}

interface SessionUserRow {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  google_refresh_token: string | null;
  google_access_token: string | null;
  expires_at: number;
}

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleProfile {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

const encoder = new TextEncoder();

function signingSecret(env: CloudflareEnv): string {
  return env.SESSION_SECRET || 'contextread-dev-insecure-session-secret';
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return base64UrlEncode(new Uint8Array(signature));
}

async function signState(env: CloudflareEnv, payload: OAuthStatePayload): Promise<string> {
  const encoded = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signature = await hmac(signingSecret(env), encoded);
  return `${encoded}.${signature}`;
}

async function verifyState(
  env: CloudflareEnv,
  raw: string
): Promise<OAuthStatePayload | null> {
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const encoded = raw.slice(0, dot);
  const signature = raw.slice(dot + 1);
  const expected = await hmac(signingSecret(env), encoded);
  if (!timingSafeEqual(signature, expected)) return null;
  try {
    const parsed = JSON.parse(base64UrlDecodeToString(encoded)) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.state !== 'string' || !record.state) return null;
    const platform = record.platform === 'android' ? 'android' : 'web';
    return { state: record.state, platform };
  } catch {
    return null;
  }
}

function callbackUrl(requestUrl: string): string {
  return `${new URL(requestUrl).origin}/api/auth/google/callback`;
}

/** Reads a session ID from `Authorization: Bearer` or the `cr_session` cookie. */
export function readSessionId(c: Context<AppEnv>): string | null {
  const authorization = c.req.header('Authorization') ?? c.req.header('authorization');
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match && match[1].trim()) return match[1].trim();
  }
  const cookie = getCookie(c, SESSION_COOKIE);
  return cookie && cookie.trim() ? cookie.trim() : null;
}

export async function resolveUser(c: Context<AppEnv>): Promise<User | null> {
  const sessionId = readSessionId(c);
  if (!sessionId) return null;
  try {
    const row = await c.env.DB.prepare(
      `SELECT u.id AS id, u.email AS email, u.name AS name, u.avatar_url AS avatar_url,
              u.google_refresh_token AS google_refresh_token,
              u.google_access_token AS google_access_token,
              s.expires_at AS expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ?
       LIMIT 1`
    )
      .bind(sessionId)
      .first<SessionUserRow>();
    if (!row) return null;
    if (row.expires_at <= Date.now()) {
      await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
      return null;
    }
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      avatarUrl: row.avatar_url,
      driveConnected: Boolean(row.google_refresh_token || row.google_access_token),
    };
  } catch {
    return null;
  }
}

async function createSession(env: CloudflareEnv, userId: string): Promise<string> {
  const sessionId = randomToken(32);
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  )
    .bind(sessionId, userId, now + SESSION_TTL_MS, now)
    .run();
  return sessionId;
}

function setSessionCookie(c: Context<AppEnv>, sessionId: string, secure: boolean): void {
  setCookie(c, SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

function redirectWithError(
  c: Context<AppEnv>,
  requestUrl: string,
  platform: 'web' | 'android',
  error: string
): Response {
  if (platform === 'android') {
    const scheme = c.env.ANDROID_DEEP_LINK_SCHEME || 'contextread://auth/callback';
    const separator = scheme.includes('?') ? '&' : '?';
    return c.redirect(`${scheme}${separator}error=${encodeURIComponent(error)}`);
  }
  const origin = new URL(requestUrl).origin;
  return c.redirect(`${origin}/?auth_error=${encodeURIComponent(error)}`);
}

interface GoogleUserInput {
  googleSub: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
}

async function upsertGoogleUser(env: CloudflareEnv, input: GoogleUserInput): Promise<User> {
  const now = Date.now();
  const encAccess = await encryptToken(env, input.accessToken);
  const encRefresh = input.refreshToken ? await encryptToken(env, input.refreshToken) : null;

  const existingBySub = await env.DB.prepare('SELECT * FROM users WHERE google_sub = ? LIMIT 1')
    .bind(input.googleSub)
    .first<UserRow>();

  let userId: string;

  if (existingBySub) {
    userId = existingBySub.id;
    await env.DB.prepare(
      `UPDATE users
       SET email = ?, name = ?, avatar_url = ?,
           google_access_token = ?,
           google_refresh_token = COALESCE(?, google_refresh_token),
           google_token_expires_at = ?,
           updated_at = ?
       WHERE id = ?`
    )
      .bind(
        input.email,
        input.name,
        input.avatarUrl,
        encAccess,
        encRefresh,
        input.expiresAt,
        now,
        userId
      )
      .run();
  } else {
    const existingByEmail = await env.DB.prepare('SELECT * FROM users WHERE email = ? LIMIT 1')
      .bind(input.email)
      .first<UserRow>();

    if (existingByEmail) {
      userId = existingByEmail.id;
      await env.DB.prepare(
        `UPDATE users
         SET google_sub = ?, name = ?, avatar_url = ?,
             google_access_token = ?,
             google_refresh_token = COALESCE(?, google_refresh_token),
             google_token_expires_at = ?,
             updated_at = ?
         WHERE id = ?`
      )
        .bind(
          input.googleSub,
          input.name,
          input.avatarUrl,
          encAccess,
          encRefresh,
          input.expiresAt,
          now,
          userId
        )
        .run();
    } else {
      userId = newId();
      await env.DB.prepare(
        `INSERT INTO users (
           id, google_sub, email, name, avatar_url,
           google_access_token, google_refresh_token, google_token_expires_at,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          userId,
          input.googleSub,
          input.email,
          input.name,
          input.avatarUrl,
          encAccess,
          encRefresh,
          input.expiresAt,
          now,
          now
        )
        .run();
    }
  }

  await ensureUserSettings(env.DB, userId);

  return {
    id: userId,
    email: input.email,
    name: input.name,
    avatarUrl: input.avatarUrl,
    driveConnected: true,
  };
}

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await resolveUser(c);
  if (!user) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  c.set('user', user);
  await next();
};

export const authRoutes = new Hono<AppEnv>();

authRoutes.get('/google', async (c) => {
  const requestUrl = new URL(c.req.url);
  const platform: 'web' | 'android' =
    c.req.query('platform') === 'android' ? 'android' : 'web';

  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
    return redirectWithError(c, c.req.url, platform, 'google_not_configured');
  }

  const state = randomToken(24);
  const cookieValue = await signState(c.env, { state, platform });

  setCookie(c, STATE_COOKIE, cookieValue, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: requestUrl.protocol === 'https:',
    path: '/',
    maxAge: STATE_TTL_SECONDS,
  });

  const authorize = new URL(GOOGLE_AUTH_ENDPOINT);
  authorize.searchParams.set('client_id', c.env.GOOGLE_CLIENT_ID);
  authorize.searchParams.set('redirect_uri', callbackUrl(c.req.url));
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('scope', GOOGLE_SCOPES);
  authorize.searchParams.set('access_type', 'offline');
  authorize.searchParams.set('include_granted_scopes', 'true');
  authorize.searchParams.set('prompt', 'consent select_account');
  authorize.searchParams.set('state', state);

  return c.redirect(authorize.toString());
});

authRoutes.get('/google/callback', async (c) => {
  const requestUrl = new URL(c.req.url);
  const rawState = getCookie(c, STATE_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: '/' });

  const statePayload = rawState ? await verifyState(c.env, rawState) : null;
  const returnedState = c.req.query('state');
  if (!statePayload || !returnedState || statePayload.state !== returnedState) {
    return c.json({ error: 'invalid_oauth_state' }, 400);
  }

  const platform = statePayload.platform;
  const oauthError = c.req.query('error');
  if (oauthError) {
    return redirectWithError(c, c.req.url, platform, oauthError);
  }

  const code = c.req.query('code');
  if (!code) {
    return c.json({ error: 'missing_authorization_code' }, 400);
  }

  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
    return redirectWithError(c, c.req.url, platform, 'google_not_configured');
  }

  let token: GoogleTokenResponse;
  try {
    const tokenResponse = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: c.env.GOOGLE_CLIENT_ID,
        client_secret: c.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: callbackUrl(c.req.url),
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenResponse.ok) {
      return redirectWithError(c, c.req.url, platform, 'token_exchange_failed');
    }
    token = (await tokenResponse.json()) as GoogleTokenResponse;
  } catch {
    return redirectWithError(c, c.req.url, platform, 'token_exchange_failed');
  }

  if (!token.access_token) {
    return redirectWithError(c, c.req.url, platform, 'token_exchange_failed');
  }

  let profile: GoogleProfile;
  try {
    const profileResponse = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!profileResponse.ok) {
      return redirectWithError(c, c.req.url, platform, 'profile_fetch_failed');
    }
    profile = (await profileResponse.json()) as GoogleProfile;
  } catch {
    return redirectWithError(c, c.req.url, platform, 'profile_fetch_failed');
  }

  if (!profile.sub || !profile.email) {
    return redirectWithError(c, c.req.url, platform, 'profile_incomplete');
  }

  const name =
    (profile.name && profile.name.trim()) || profile.email.split('@')[0] || 'Reader';
  const user = await upsertGoogleUser(c.env, {
    googleSub: profile.sub,
    email: profile.email.toLowerCase(),
    name,
    avatarUrl: profile.picture ?? null,
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? null,
    expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
  });

  const sessionId = await createSession(c.env, user.id);

  if (platform === 'android') {
    const scheme = c.env.ANDROID_DEEP_LINK_SCHEME || 'contextread://auth/callback';
    const separator = scheme.includes('?') ? '&' : '?';
    return c.redirect(`${scheme}${separator}token=${encodeURIComponent(sessionId)}`);
  }

  setSessionCookie(c, sessionId, requestUrl.protocol === 'https:');
  return c.redirect('/');
});

authRoutes.post('/dev-login', async (c) => {
  if (c.env.DEV_AUTH_BYPASS !== 'true') {
    return c.json({ error: 'dev_auth_disabled' }, 403);
  }

  const now = Date.now();
  const devSub = 'local-dev';
  const email = 'dev@contextread.local';
  let row = await c.env.DB.prepare('SELECT * FROM users WHERE google_sub = ? LIMIT 1')
    .bind(devSub)
    .first<UserRow>();

  if (!row) {
    row = await c.env.DB.prepare('SELECT * FROM users WHERE email = ? LIMIT 1')
      .bind(email)
      .first<UserRow>();
  }

  let userId: string;
  if (row) {
    userId = row.id;
    await c.env.DB.prepare(
      'UPDATE users SET google_sub = ?, email = ?, name = ?, updated_at = ? WHERE id = ?'
    )
      .bind(devSub, email, 'Local Reader', now, userId)
      .run();
  } else {
    userId = newId();
    await c.env.DB.prepare(
      `INSERT INTO users (id, google_sub, email, name, avatar_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(userId, devSub, email, 'Local Reader', null, now, now)
      .run();
  }

  await ensureUserSettings(c.env.DB, userId);

  const sessionId = await createSession(c.env, userId);
  setSessionCookie(c, sessionId, isHttpsUrl(c.req.url));

  return c.json({
    user: {
      id: userId,
      email,
      name: 'Local Reader',
      avatarUrl: null,
      driveConnected: false,
    } satisfies User,
    token: sessionId,
  });
});

authRoutes.get('/me', async (c) => {
  const devAuthBypass = c.env.DEV_AUTH_BYPASS === 'true';
  try {
    const user = await resolveUser(c);
    return c.json({ user, devAuthBypass });
  } catch {
    return c.json({ user: null, devAuthBypass });
  }
});

authRoutes.post('/logout', async (c) => {
  const sessionId = readSessionId(c);
  if (sessionId) {
    try {
      await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
    } catch {
      // Idempotent logout
    }
  }
  deleteCookie(c, SESSION_COOKIE, {
    path: '/',
    secure: isHttpsUrl(c.req.url),
  });
  return c.json({ ok: true });
});

export default authRoutes;
