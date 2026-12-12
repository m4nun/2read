---
title: FSRS Spaced Repetition
created: 2026-12-12
updated: 2026-12-12
type: concept
tags: [fsrs, vocabulary, reading-flow, architecture]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# FSRS Spaced Repetition

## Overview
`2read` includes a pure, zero-dependency **FSRS-5** scheduler (`shared/fsrs.ts`, 35 unit tests in `tests/fsrs.test.ts`) shared identically between the browser (for live interval previews) and [[cloudflare-stack]] Workers (for authoritative D1 state updates).

## Key Mechanics
- **5-Minute Daily Cap:** Queue is capped at 10–15 cards/day (configurable in Settings) to prevent review fatigue.
- **Repeat Offender Priority:** `prioritizeReviewQueue` boosts words with `lookupCount >= 2` to the front before sorting by overdue timestamp.
- **Contextual Cloze Cards:** Uses the exact sentence captured during reading (`buildClozeSentence` in `shared/text.ts`), showing a plain-English hint on the front and revealing the word, contextual meaning, native gloss (Thai default), and audio on the back.
- **Graduation to Known:** A card automatically graduates from `LEARNING` to `KNOWN` (removing its dotted underline in [[foliate-js-engine]]) once `rating >= 3`, `reps >= 3`, and `stability >= 14` days.
- **Fresh Context Verification:** Once `reps >= 3 && stability >= 7`, the review UI can request a brand-new sentence from [[opencode-go-ai]] so word recognition transfers across books.

## Related
- [[contextual-vocab-mining]] — source of cloze sentences and Repeat Offender counts.
- [[zero-friction-reading-flow]] — the 3-stage reading loop.
- [[opencode-go-ai]] — generates fresh-context verification sentences.
