# Wiki Schema

## Domain
**2read Engineering, Product & Reading Knowledge Base** — covers the architecture, infrastructure, reading engine, vocabulary acquisition methodology, performance optimizations, and design decisions behind the `2read` multi-platform reading app (Web for iPad & Monitor + Android Capacitor), as well as ingested reading research and technical references.

## Conventions
- File names: lowercase, hyphens, no spaces (e.g., `fsrs-spaced-repetition.md`).
- Every wiki page starts with YAML frontmatter (see below).
- Use `[[wikilinks]]` to link between pages (**minimum 2 outbound links per page**).
- When updating a page, always bump the `updated` date (`YYYY-MM-DD`).
- Every new page must be added alphabetically to `index.md` under its section and increment `Total pages`.
- Every action must be appended to `log.md`.
- **Immutable raw sources:** Never modify files under `raw/`. Store source material with frontmatter (`source_url` or `source_path`, `ingested`, `sha256` of body).
- **Provenance markers:** On pages synthesizing 3+ sources, append `^[raw/specs/source.md]` at the end of claims tied to a specific source.

## Frontmatter
```yaml
---
title: Page Title
created: YYYY-MM-DD
updated: YYYY-MM-DD
type: entity | concept | comparison | query | summary
tags: [from taxonomy below]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high | medium | low
contested: false
---
```

## Tag Taxonomy
Every tag used on any page **must** appear here first:
- **Core Systems:** `reader`, `cloudflare`, `google-drive`, `ai`, `android`, `pwa`, `auth`, `storage`
- **Learning & Product:** `vocabulary`, `fsrs`, `tts`, `telemetry`, `ux`, `reading-flow`
- **Engineering:** `architecture`, `performance`, `offline`, `security`, `comparison`, `decision`

## Page Thresholds
- **Create a page** when an entity or concept appears in 2+ sources OR is a core pillar of `2read`.
- **Add to existing page** when new notes expand an existing topic.
- **DON'T create a page** for passing mentions or trivial config tweaks.
- **Split a page** when it exceeds ~200 lines.
- **Archive a page** to `_archive/` when fully superseded and remove it from `index.md`.

## Update Policy
When new decisions or sources conflict with existing wiki pages:
1. Check dates — newer architectural decisions supersede older ones.
2. Document both positions with dates and sources if trade-offs remain open.
3. Mark unresolved conflicts with `contested: true` and `contradictions: [other-page]`.
4. Surface conflicts during `lint`.
