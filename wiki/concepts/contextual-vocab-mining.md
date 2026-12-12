---
title: Contextual Vocabulary & Chunk Mining
created: 2026-12-12
updated: 2026-12-12
type: concept
tags: [vocabulary, ai, reading-flow, reader]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# Contextual Vocabulary & Chunk Mining

## Overview
Every 1-tap lookup inside [[foliate-js-engine]] silently builds a high-leverage personal vocabulary bank with zero manual typing.

## Pipeline
1. **Tap / Selection Capture:** `extractTapTarget` (`src/lib/wordOverlay.ts`) reads either a 2–5 word selection or the exact tapped word via `caretRangeFromPoint`, plus its surrounding sentence (`extractSentenceAtOffset`).
2. **Contextual Definition:** [[opencode-go-ai]] defines the term specifically for that sentence (e.g., *margin* as profit spread rather than page border) and detects multi-word collocations (e.g., *treasury yield curve*, *hedge against inflation*) offered as a 1-click **Save Full Phrase** chip.
3. **Silent Auto-Capture & Repeat Offender Ranking:** `upsertCapturedLexeme` (`worker/routes/vocab.ts`) inserts or increments `lookup_count` on `(user_id, lemma)` and stores a masked cloze row in `capture_contexts`. Words looked up 2+ times auto-promote to **High Priority** in [[fsrs-spaced-repetition]].
4. **Visual Word-Status Tracking:**
   - `UNKNOWN` — plain text (never wrapped in DOM spans).
   - `LEARNING` — subtle dotted underline (`.cr-word-learning`), hidden instantly in Flow Mode via a single body class toggle.
   - `KNOWN` — plain text once mastered in review or marked known.

## Related
- [[zero-friction-reading-flow]] — inline lookup interaction model.
- [[fsrs-spaced-repetition]] — downstream review scheduling.
- [[low-gpu-performance-architecture]] — time-sliced DOM decoration avoiding layout jank.
