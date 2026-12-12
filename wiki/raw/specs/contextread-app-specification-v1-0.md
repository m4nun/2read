---
source_path: /home/burapat/Downloads/contextread_app_specification_v1_0.md
ingested: 2026-12-12
sha256: 5f722614d47feaa19381f0601ecd012e9b4b79ff3646913e76f304dffd14e201
---
# ContextRead (v1.0) — Product & Feature Specification

## 1. Product Vision & Core Principle
**Problem:** Reading dense non-fiction (such as finance, corporate strategy, and investing books) in English slows down dramatically when encountering unfamiliar vocabulary, domain jargon, and complex sentence structures. Manually pausing to look up words, switch apps, and create flashcards destroys reading flow.

**Solution:** An all-in-one, zero-friction reading and vocabulary acquisition workspace designed to keep reading momentum unbroken while turning every lookup into effortless long-term retention.

**Core Design Principle:** **Zero-Friction Flow.** Every interaction—from looking up a word to saving a flashcard—must happen inline in under 1 second without leaving the page.

---

## 2. Unified v1.0 Feature Set

### A. Zero-Friction Reading Engine
* **Multi-Format Importer:** Clean, distraction-free reader supporting `.epub`, `.pdf`, pasted text, and saved web articles.
* **1-Tap Contextual Lookup Popover:** Tap or click any single word or 2–5 word phrase to open a lightweight inline popover displaying:
  * **Contextual Meaning:** The exact definition tailored to the surrounding sentence (e.g., defining *"margin"* as profit spread rather than page border).
  * **Simple English Gloss:** A short, plain-English explanation to build direct English intuition.
  * **Native Language Translation:** Quick fallback gloss for instant clarity.
  * **Audio Pronunciation:** One-tap native pronunciation.
* **Visual Word-Status Tracking:** Automatically tracks every word across three subtle visual states:
  * **Unknown:** Standard clean text until tapped.
  * **Learning:** Subtle dotted underline indicating you have looked this word up before.
  * **Known:** Plain text once mastered in review, reducing visual clutter.
* **Pre-Chapter Warm-Up Brief:** Optional 30-second briefing before starting a chapter containing a 3-bullet summary and the **top 8–10 key domain terms** that appear in the upcoming text.

### B. Automated Vocabulary & Chunk Mining
* **Silent Auto-Capture:** Tapping any word for lookup automatically saves the **word/phrase**, its **contextual definition**, and the **exact source sentence** into your personal vocabulary bank—zero typing required.
* **Collocation & Phrase Detection:** When tapping a word that belongs to a common multi-word expression (e.g., tapping *yield* inside *"treasury yield curve"* or *hedge* inside *"hedge against inflation"*), the popover suggests saving the full phrase chunk rather than the isolated word.
* **"Repeat Offender" Priority Ranking:** Automatically tracks lookup frequency. Words looked up 2+ times across different pages or books are promoted to **High Priority**, while rare one-off words stay low-priority so your review deck stays high-leverage.

### C. Reading Speed & Comprehension Boosters
* **Synchronized Read-Along (TTS):** Karaoke-style sentence highlighting paired with natural text-to-speech (`1.0x` to `1.4x` speed) to prevent subvocalizing stalls, eliminate repetitive line re-reading, and train natural phrasing.
* **"Plain English" Sentence Simplifier:** Highlight any dense 40-word sentence or paragraph and tap **Simplify** to display a clear, plain-English translation right underneath without losing the core technical meaning.
* **Two-Speed Mode Toggle:**
  * **Flow Mode:** Minimizes UI distractions and suppresses non-essential hints so you read fast and guess from context.
  * **Deep Study Mode:** Enables inline phrase hints, sentence simplification, and active vocabulary mining.

### D. Active Retention & Spaced Repetition (5-Minute Daily Review)
* **FSRS Spaced Repetition Engine:** Uses the Free Spaced Repetition Scheduler (FSRS) algorithm to schedule reviews right before you forget a word, capped at **10–15 cards (~5 minutes/day)**.
* **Contextual Cloze Flashcards:** Generates fill-in-the-blank cards directly from the sentences you actually read:
  * *Front:* *"Central banks raise interest rates to cool down _______ inflation."* (Hint: persistent, stubborn)
  * *Back:* **entrenched** + simple English definition + audio.
* **Fresh Context Verification:** Once a card reaches familiarity, generates a brand-new example sentence using the same word so you learn to recognize it across new books and articles.

### E. Progress & Comprehension Telemetry
* **Reading Speed Tracker:** Tracks effective **Words Per Minute (WPM)** per session and over time.
* **Chapter Comprehension Score:** Shows the percentage of **Known Words** in any imported book or chapter before you start reading, letting you visibly watch dense books become easier over time.
* **Active Vocabulary Growth:** Tracks total words moved from *Learning* to *Known*.

---

## 3. Data Model Overview (Core Entities)

```text
Document (Book / Article)
 ├── id, title, author, format, progress_cursor
 └── Chapters / Sections
      └── Sentences (raw_text, simplified_text, audio_timestamps)

Lexeme / VocabularyItem
 ├── id, term (word or phrase), lemma
 ├── status: [UNKNOWN | LEARNING | KNOWN]
 ├── lookup_count (drives Repeat Offender priority)
 ├── contextual_definition, simple_english, native_gloss
 └── fsrs_state (stability, difficulty, due_date, reps)

CaptureContext (Cloze Source)
 ├── id, lexeme_id, sentence_id
 └── cloze_masked_sentence
```

---

## 4. User Workflow Summary
1. **Warm Up (30 sec):** Skim the pre-chapter summary and top 10 domain words.
2. **Read in Flow (15–30 min):** Read normally; tap unknown words for instant 1-second contextual definitions, or toggle **Read-Along Audio** / **Plain English** when hitting dense paragraphs.
3. **Review Daily (5 min):** Complete a short FSRS cloze-card session built automatically from your highest-priority lookups.
