---
title: Low-GPU & Low-Memory Performance Architecture
created: 2026-12-12
updated: 2026-12-12
type: concept
tags: [performance, architecture, ux, offline, pwa]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# Low-GPU & Low-Memory Performance Architecture

## Performance Principles
`2read` is engineered to stay fast and cool on iPad Safari, Android WebView, and desktop browsers with minimal RAM, CPU, and GPU usage.

## Concrete Engineering Measures
- **Tiny Startup Bundle:** Vite code-splits `ReaderView`, `reader-core` ([[foliate-js-engine]]), `reader-pdf`, `reader-formats`, `ReviewView`, `VocabView`, `TelemetryView`, and `SettingsModal` lazily on demand. Core app JS is ~13 kB gzip + React vendor; unified CSS is ~4.7 kB gzip; zero charting libraries (pure inline SVG in `TelemetryView.tsx`).
- **System Sans-Serif Typography:** Uses `ui-sans-serif` everywhere with zero webfont downloads and zero layout shift.
- **Disciplined Glassmorphism:** Applies a light `10px` compositor blur (`backdrop-filter: blur(10px) saturate(135%)`) only to floating chrome, cards, and popovers over a static ambient radial gradient — **zero infinite CSS animations** and **strictly opaque, blur-free book viewport** (`.cr-reader-shell` / `.cr-foliate-host`) so page turns run at 60–120 fps. Honors `prefers-reduced-transparency: reduce`.
- **DOM & Rendering Containment:** Book and vocab cards use `contain: layout style` and `content-visibility: auto`. Word underlines (`src/lib/wordOverlay.ts`) run in 6 ms `requestIdleCallback` slices and wrap **only** `LEARNING` words.
- **Offline-First Caching:** Raw IndexedDB (`src/lib/offlineCache.ts`) caches book binaries downloaded from [[google-drive-storage]] and queues offline progress/session syncs, cutting repeat opens to <50 ms.

## Related
- [[lean-foliate-vs-readest-fork]] — why avoiding Next.js + OpenNext saved massive build and runtime overhead.
- [[capacitor-android]] — WebView performance on mobile hardware.
- [[cloudflare-stack]] — 8 ms Worker startup and KV caching.
