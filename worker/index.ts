import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { authRoutes, requireAuth } from './auth';
import type { AppEnv, CloudflareEnv } from './env';
import { aiRoutes } from './routes/ai';
import { booksRoutes } from './routes/books';
import { progressRoutes } from './routes/progress';
import { reviewRoutes } from './routes/review';
import { settingsRoutes } from './routes/settings';
import { vocabRoutes } from './routes/vocab';

const STATIC_ALLOWED_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://localhost',
  'capacitor://localhost',
]);

function isAllowedOrigin(origin: string, appOrigin: string | undefined): boolean {
  if (STATIC_ALLOWED_ORIGINS.has(origin)) return true;
  if (!appOrigin) return false;
  const normalized = appOrigin.replace(/\/+$/, '');
  if (origin === normalized) return true;
  try {
    return new URL(origin).origin === new URL(normalized).origin;
  } catch {
    return false;
  }
}

const app = new Hono<AppEnv>();

app.use(
  '*',
  cors({
    origin: (origin, c) => {
      const appOrigin = (c.env as CloudflareEnv | undefined)?.APP_ORIGIN;
      return isAllowedOrigin(origin, appOrigin) ? origin : undefined;
    },
    allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'Range', 'If-None-Match', 'If-Modified-Since'],
    exposeHeaders: ['Content-Length', 'Content-Range', 'ETag', 'Accept-Ranges'],
    credentials: true,
    maxAge: 86_400,
  })
);

app.get('/api/health', (c) => c.json({ ok: true, service: 'contextread' }));

// Public auth routes (the handlers themselves decide when a session is needed).
app.route('/api/auth', authRoutes);

// Every other API surface requires an authenticated session.
const PROTECTED_PREFIXES = [
  '/api/books',
  '/api/sessions',
  '/api/telemetry',
  '/api/vocab',
  '/api/review',
  '/api/ai',
  '/api/settings',
];

for (const prefix of PROTECTED_PREFIXES) {
  app.use(prefix, requireAuth);
  app.use(`${prefix}/*`, requireAuth);
}

app.route('/api/books', booksRoutes);
app.route('/api', progressRoutes);
app.route('/api/vocab', vocabRoutes);
app.route('/api/review', reviewRoutes);
app.route('/api/ai', aiRoutes);
app.route('/api/settings', settingsRoutes);

// Everything outside /api/* is served by the static asset binding (SPA fallback
// is configured via `not_found_handling` in wrangler.toml).
app.notFound((c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Not found', 404);
});

app.onError((error, c) => {
  console.error('[contextread] unhandled error:', error);
  if (c.req.path.startsWith('/api/')) {
    return c.json(
      {
        error: 'Internal server error',
        detail: error instanceof Error ? error.message : String(error),
      },
      500
    );
  }
  return c.text('Internal server error', 500);
});

export { app };
export default app;
