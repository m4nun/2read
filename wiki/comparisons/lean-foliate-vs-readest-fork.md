---
title: Lean Foliate-JS App vs Full Readest Fork
created: 2026-12-12
updated: 2026-12-12
type: comparison
tags: [comparison, decision, reader, architecture, performance]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# Lean Foliate-JS App vs Full Readest Fork

## Context
`2read` uses `github.com/readest/readest` as the core reading foundation while adding all ContextRead v1.0 vocabulary, FSRS, and AI workflows under strict low-RAM/CPU/GPU and 100% Cloudflare constraints.

## Side-by-Side Comparison

| Dimension | Lean App + Vendored Readest `foliate-js` (Chosen) | Full Fork of `readest/readest` |
| :--- | :--- | :--- |
| **Frontend Stack** | Vite + React 19 SPA (~13 kB gzip app shell, 5 s build) | Next.js + OpenNext (requires 12 GB RAM build flag) |
| **Backend Stack** | Pure Hono on [[cloudflare-stack]] (8 ms cold start, 54 KiB gzip) | Tied to Supabase Auth/DB, IAP webhooks, RunPod TTS |
| **Reader Capabilities** | Full EPUB/PDF/MOBI/FB2/CBZ/CFI via [[foliate-js-engine]] | Same `foliate-js` core plus parallel-view UI |
| **Android Packaging** | Lightweight [[capacitor-android]] (standard Gradle, no Rust NDK) | Tauri v2 + Rust cross-compilation + Android NDK |
| **ContextRead v1.0 Fit** | Built natively around 1-tap lookup, FSRS, and Flow/Study modes | Requires stripping SaaS code and grafting custom hooks |

## Verdict
**Chosen: Lean App + Vendored Readest `foliate-js`**. Delivers the exact same MIT-licensed Readest document engine while achieving an order-of-magnitude smaller footprint, faster builds, pure Cloudflare deployment, and native [[zero-friction-reading-flow]] integration.

## Related
- [[foliate-js-engine]] — details of the vendored reading engine.
- [[low-gpu-performance-architecture]] — resulting bundle size and runtime profile.
