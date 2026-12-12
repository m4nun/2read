import type { User } from '../shared/types';

/**
 * Bindings + vars declared in wrangler.toml, plus secrets supplied via
 * `wrangler secret put` or a local `.dev.vars` file.
 * Books are stored in each user's own Google Drive folder — no R2 bucket required.
 */
export interface CloudflareEnv {
  // Infrastructure bindings
  DB: D1Database;
  AI_CACHE: KVNamespace;
  ASSETS: Fetcher;

  // [vars]
  OPENCODE_GO_BASE_URL: string;
  OPENCODE_GO_MODEL: string;
  OPENCODE_GO_FALLBACK_MODEL: string;
  APP_ORIGIN: string;
  ANDROID_DEEP_LINK_SCHEME: string;
  DEV_AUTH_BYPASS?: string;

  // Secrets (.dev.vars / wrangler secret)
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  OPENCODE_GO_API_KEY?: string;
}

/** Hono environment: bindings are static, `user` is set by `requireAuth`. */
export type AppEnv = {
  Bindings: CloudflareEnv;
  Variables: {
    user: User;
  };
};
