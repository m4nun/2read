---
title: Foliate-JS Reading Engine
created: 2026-12-12
updated: 2026-12-12
type: entity
tags: [reader, architecture, performance, offline]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# Foliate-JS Reading Engine

## Overview
`2read` vendors Readest's maintained fork of `foliate-js` (`packages/foliate-js`) as its core document parser and renderer. It runs directly inside the browser and Android WebView as pure ES modules with zero Node.js runtime requirement.

## Capabilities Used by 2read
- **Multi-Format Rendering:** `.epub`, `.pdf` (via vendored `pdf.mjs` + `pdf.worker.min.mjs` in `public/vendor/pdfjs/`), `.mobi`, `.azw3`, `.fb2`, and `.cbz`. Pasted text and fetched web articles are packaged into clean EPUB 3 containers (`worker/services/articleToEpub.ts`) so every format shares the same reading experience.
- **CFI Progress Sync:** Emits exact EPUB CFI anchors, section indices, and progress fractions on every `relocate` event, synced to D1 via [[cloudflare-stack]].
- **Chapter DOM Hooks:** Emits a `load` event with each chapter's iframe `Document`, enabling [[contextual-vocab-mining]] underlines, 1-tap lookup targeting, and karaoke TTS highlighting without re-rendering React.
- **Adaptive Pagination:** Switches automatically between two-page spread on Desktop Monitors and iPad Landscape and single-column pagination on Android phones via `max-column-count`.

## Related
- [[lean-foliate-vs-readest-fork]] — why `2read` extracts `foliate-js` instead of forking full Readest.
- [[low-gpu-performance-architecture]] — how `foliate-js` is kept blur-free and lazy-loaded.
- [[zero-friction-reading-flow]] — how 1-tap lookup and Flow/Deep Study modes hook into chapter iframes.
