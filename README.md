# ContextRead v1.0

An ultra-fast, low-memory, zero-friction reading & contextual vocabulary acquisition workspace for **Web (iPad & Desktop Monitor)** and **Android (Capacitor)** — powered by **Readest's `foliate-js` core**, **Cloudflare Workers + D1 + KV**, **each user's own Google Drive** (zero R2 bucket needed!), and **OpenCode-Go AI**.

---

## Architecture & Performance Optimizations

- **Core Reading Engine**: Vendored [Readest `foliate-js`](https://github.com/readest/foliate-js) supporting `.epub`, `.pdf`, `.mobi`, `.azw3`, `.fb2`, `.cbz`, pasted text, and saved web articles (packaged cleanly into EPUB 3).
- **100% Cloudflare Backend + Personal Google Drive Storage**:
  - **Cloudflare Workers (Hono)** + Static Assets (single deployment, zero Node/Next.js overhead).
  - **Cloudflare D1 (SQLite)**: Multi-account Google users, encrypted Drive OAuth tokens, reading progress (CFI), vocabulary lexemes, FSRS-5 state, capture contexts, WPM sessions, and chapter warm-up cache.
  - **Cloudflare KV**: 30-day SHA-256 cache for OpenCode-Go AI lookups (<50ms repeat lookups, minimal token cost).
  - **User's Google Drive**: Each user's books live in their own configurable Google Drive folder (default `My Drive/ContextRead/Books`). Supports both in-app uploads and **Sync Drive** for files you drop directly into that folder.
- **Low Memory, CPU & GPU Footprint**:
  - Local **IndexedDB** binary book cache (instant <50ms reopen offline, zero re-download from Drive).
  - **Zero `backdrop-filter: blur()`** and **zero infinite CSS animations** on reading surfaces.
  - `contain: layout style` and `content-visibility: auto` on library & vocab cards.
  - Time-sliced `requestIdleCallback` DOM decoration wrapping **only** `LEARNING` words (`UNKNOWN` and `KNOWN` stay raw text nodes).
  - Route-level `React.lazy` code splitting + vendor chunk separation (`react-vendor`, `reader-core`, `reader-pdf`, `reader-formats`).

---

## Unified ContextRead v1.0 Features

1. **Zero-Friction Reading Engine**
   - Multi-format importer (`.epub`, `.pdf`, `.mobi`, `.fb2`, `.cbz`, `.txt`, pasted text, web URLs, and **Sync Drive Folder**).
   - **1-Tap Contextual Lookup Popover**: Contextual definition tailored to the exact sentence, Plain English gloss, Native translation gloss (**Thai** default, configurable), one-tap native audio pronunciation, and **Collocation/Phrase Detection** ("Save Full Phrase").
   - **Visual Word-Status Tracking**: Subtle dotted underline for `LEARNING` words, clean text for `UNKNOWN` and `KNOWN`.
   - **Pre-Chapter Warm-Up Brief**: 30-second 3-bullet summary + top 8–10 domain terms + instant **Chapter Comprehension Score (% Known Words)**.
2. **Automated Vocabulary & Chunk Mining**
   - Silent Auto-Capture (zero typing) with source sentence & cloze mask.
   - **Repeat Offender Priority Ranking**: Words looked up 2+ times auto-promote to High Priority.
3. **Reading Speed & Comprehension Boosters**
   - **Synchronized Read-Along (TTS)**: Karaoke sentence highlighting at `1.0×`–`1.4×` (Web Speech API on Monitor/iPad + native Android TTS via Capacitor).
   - **Plain English Sentence Simplifier**: Highlight dense prose (>6 words) or click Simplify for an inline plain-English callout underneath.
   - **Two-Speed Mode Toggle**: **Flow Mode** (`F`) vs **Deep Study Mode**.
4. **5-Minute Daily FSRS Review**
   - Pure FSRS-5 scheduler capped at 10–15 cards/day, Repeat Offenders first.
   - Contextual Cloze Flashcards from your real books + **Fresh Context Verification** (brand-new AI sentence for mature cards).
5. **Progress & Comprehension Telemetry**
   - Reading Speed (WPM) tracker, Chapter Comprehension Score, and 14-day Active Vocabulary Growth charts (pure lightweight SVG).

---

## Local Development

```bash
pnpm install
cp .dev.vars.example .dev.vars
# Edit .dev.vars with your OPENCODE_GO_API_KEY (and optional Google OAuth keys)

# Apply local D1 migrations
pnpm db:migrate:local

# Run Vite frontend (http://localhost:5173) + Cloudflare Worker API (http://localhost:8787)
pnpm dev:all
```

With `DEV_AUTH_BYPASS=true` in `wrangler.toml` / `.dev.vars`, click **"Enter Local Dev Mode"** to test locally before configuring Google OAuth.

---

## Production Setup (Cloudflare + Google Drive + OpenCode-Go)

### 1. Create Cloudflare D1 & KV (No R2 Needed!)
```bash
npx wrangler login
npx wrangler d1 create contextread-db
npx wrangler kv namespace create AI_CACHE
```
Paste the returned `database_id` and KV `id` into `wrangler.toml`, set `DEV_AUTH_BYPASS = "false"`, and set `APP_ORIGIN = "https://read.yourdomain.com"`.

To attach your custom domain, uncomment the `[[routes]]` block in `wrangler.toml`:
```toml
[[routes]]
pattern = "read.yourdomain.com"
custom_domain = true
```

### 2. Google Cloud OAuth + Google Drive API Setup
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Enable **Google Drive API**.
3. Configure **OAuth consent screen** (External -> Testing mode -> add your personal Gmail account(s) under **Test users** — no public verification needed for personal use!).
4. Create an **OAuth 2.0 Client ID (Web application)** with Authorized Redirect URI:
   - `https://read.yourdomain.com/api/auth/google/callback` (and `http://localhost:8787/api/auth/google/callback` for local dev).

### 3. Set Cloudflare Secrets & Deploy
```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET          # e.g. openssl rand -hex 32
npx wrangler secret put OPENCODE_GO_API_KEY     # Your OpenCode-Go API key

pnpm db:migrate:remote
pnpm cf:deploy
```

### 4. iPad & Monitor Usage
- **Desktop Monitor**: Open `https://read.yourdomain.com` (supports 2-page spread, arrow-key paging, `F` for Flow/Deep Study, `Space`/`1-4` in FSRS Review).
- **iPad**: Open in Safari -> Share -> **Add to Home Screen** (runs full-screen PWA with offline IndexedDB book cache).

### 5. Android App (Capacitor)
Option A — **GitHub Actions (No local Android SDK needed)**:
Run the workflow [`.github/workflows/android-apk.yml`](.github/workflows/android-apk.yml) from GitHub Actions with `api_base_url = https://read.yourdomain.com` and download the generated APK artifact.

Option B — **Local Build** (requires Android Studio / SDK):
```bash
VITE_API_BASE_URL=https://read.yourdomain.com pnpm build
pnpm android:init   # first time only
pnpm android:sync
cd android && ./gradlew assembleDebug
```
