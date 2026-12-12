---
title: Zero-Friction Reading Flow
created: 2026-12-12
updated: 2026-12-12
type: concept
tags: [reading-flow, ux, tts, reader, telemetry]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# Zero-Friction Reading Flow

## Core Principle
Reading dense English non-fiction (finance, strategy, investing) breaks down whenever a reader switches apps to look up words or build flashcards. Every reading interaction in `2read` happens inline in under 1 second without leaving the page.

## The Three-Stage Daily Loop
1. **Warm Up (30 sec):** Open the Pre-Chapter Warm-Up Brief (`WarmupDrawer.tsx`) for a 3-bullet summary, top 8–10 domain terms from [[opencode-go-ai]], and an instant client-side **Chapter Comprehension Score** (% Known Words).
2. **Read in Flow (15–30 min):** Read inside [[foliate-js-engine]] with instant 1-tap contextual lookup, synchronized karaoke Read-Along TTS (`1.0×`–`1.4×`, `src/lib/tts.ts`), and an inline Plain English sentence simplifier for dense passages (>6 words highlighted).
3. **Review Daily (5 min):** Complete 10–15 cloze cards in [[fsrs-spaced-repetition]] built automatically from lookups.

## Two-Speed Mode Toggle
- **Flow Mode (`F`):** Suppresses underlines and hides secondary chrome so the reader maintains speed and guesses from context.
- **Deep Study Mode:** Reveals dotted underlines for `LEARNING` words, enables quick simplify, and actively mines phrase chunks via [[contextual-vocab-mining]].

## Telemetry
- Tracks effective **WPM** per session (`reading_sessions`), **Chapter Comprehension Score** (`computeComprehensionScore`), and 14-day **Active Vocabulary Growth** (Learning → Known).

## Related
- [[contextual-vocab-mining]] — how lookups silently feed the vocabulary bank.
- [[fsrs-spaced-repetition]] — how captured sentences become 5-minute daily reviews.
- [[low-gpu-performance-architecture]] — UI design keeping reading chrome minimal and fast.
