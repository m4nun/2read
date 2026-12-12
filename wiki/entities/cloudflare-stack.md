---
title: Cloudflare Stack (Workers, D1, KV)
created: 2026-12-12
updated: 2026-12-12
type: entity
tags: [cloudflare, architecture, auth, performance]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# Cloudflare Stack (Workers, D1, KV)

## Overview
`2read` runs 100% on Cloudflare's edge platform with zero R2 bucket or external database dependency. Static assets and the Hono REST API deploy together as a single Cloudflare Worker (`contextread`, **8 ms** startup time, **53.97 KiB** gzipped Worker bundle).

## Provisioned Resources
- **Worker:** `contextread` (auto-deployed from GitHub `m4nun/2read` `master` via Cloudflare Workers Builds; smart placement, Logs & Traces enabled).
- **D1 Database:** `contextread-db` (`57d3a63c-1282-4b41-831c-b3fc198a1fa1`, APAC region). Stores `users`, `sessions`, `user_settings`, `books` (metadata + CFI progress + Drive file IDs), `lexemes` (vocabulary + FSRS-5 state), `capture_contexts`, `reading_sessions` (WPM), and `chapter_briefs`.
- **KV Namespace:** `contextread-ai-cache` (`17d7eb165f0e4b7ba1eb8697eaea22d6`). Caches [[opencode-go-ai]] responses for 30 days by SHA-256 hash so repeat word lookups return in <50 ms.

## Auth & Security
- Multi-account Google OAuth 2.0 (`worker/auth.ts`) issues 30-day D1-backed sessions via `HttpOnly` cookies (Web/iPad) or `Bearer` token deep-link handoff ([[capacitor-android]]).
- Google Drive tokens are AES-256-GCM encrypted at rest in D1 using `SESSION_SECRET`.

## Related
- [[google-drive-storage]] — per-user book storage replacing R2.
- [[google-drive-vs-cloudflare-r2]] — architectural rationale for dropping R2.
- [[opencode-go-ai]] — AI proxy backed by Cloudflare KV cache.
