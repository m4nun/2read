---
title: OpenCode-Go AI Proxy
created: 2026-12-12
updated: 2026-12-12
type: entity
tags: [ai, vocabulary, cloudflare, performance]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# OpenCode-Go AI Proxy

## Overview
All AI-assisted reading features call the OpenCode-Go OpenAI-compatible API (`https://opencode.ai/zen/go/v1/chat/completions`) through the Cloudflare Worker (`worker/services/opencodeAi.ts`), keeping the user's `OPENCODE_GO_API_KEY` server-side as a Worker secret.

## Model Strategy & Caching
- **Default Model:** `deepseek-v4.1-flash` (fast, cost-efficient; user-configurable in Settings to `deepseek-v4.1-flash-fast`, `deepseek-v4-pro`, or `muse-ember-1.1-free`).
- **Automatic Fallback:** Retries once with `muse-ember-1.1-free` if the primary model fails.
- **KV Cache:** Every prompt is hashed via SHA-256 and cached for 30 days in [[cloudflare-stack]] KV (`AI_CACHE`), avoiding redundant LLM calls and delivering sub-50 ms responses on repeat lookups.

## Supported AI Operations
1. **Contextual Lookup (`POST /api/ai/lookup`):** Returns contextual meaning, plain-English gloss, Thai (or configured native) translation, lemma, part of speech, and multi-word collocation suggestions for [[contextual-vocab-mining]].
2. **Plain English Simplifier (`POST /api/ai/simplify`):** Rewrites dense non-fiction sentences inline without losing technical accuracy.
3. **Pre-Chapter Warm-Up Brief (`POST /api/ai/warmup`):** Generates a 3-bullet summary + top 8–10 domain terms, persisted in D1 `chapter_briefs`.
4. **Fresh Context Verification (`POST /api/review/:id/fresh-context`):** Creates a brand-new sentence for mature cards in [[fsrs-spaced-repetition]].

## Related
- [[zero-friction-reading-flow]] — inline <1s lookup UX powered by this proxy.
- [[contextual-vocab-mining]] — auto-capture and phrase detection pipeline.
