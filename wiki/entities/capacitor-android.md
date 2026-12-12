---
title: Capacitor Android & iPad PWA
created: 2026-12-12
updated: 2026-12-12
type: entity
tags: [android, pwa, ux, offline, tts]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# Capacitor Android & iPad PWA

## Overview
`2read` targets three form factors — **Desktop Monitor**, **iPad**, and **Android** — from a single Vite + React codebase (`src/lib/platform.ts`).

## Platform Targets
- **Android (Capacitor 7):** Configured in `capacitor.config.ts` (`appId: app.tworead.reader`, `appName: 2read`). Uses `@capacitor/browser` + deep link (`contextread://auth/callback`) for Google OAuth, `@capacitor-community/text-to-speech` for native Read-Along audio, `@capacitor/haptics`, `@capacitor/status-bar`, and hardware back-button handling. Built via GitHub Actions (`.github/workflows/android-apk.yml`) without requiring a local Android SDK.
- **iPad & Monitor (PWA):** Ships `public/manifest.webmanifest` and `public/sw.js` (cache-first for hashed assets & PDF.js, network-first for navigation). Supports iPad "Add to Home Screen", safe-area insets, touch edge-tap paging, and keyboard shortcuts (`ArrowLeft`/`ArrowRight`, `F`, `Space`, `1`–`4`).

## Related
- [[low-gpu-performance-architecture]] — shared performance rules across mobile WebView and iPad Safari.
- [[foliate-js-engine]] — responsive single- vs two-column spread rendering.
- [[cloudflare-stack]] — Bearer token auth for Android deep-link sessions.
