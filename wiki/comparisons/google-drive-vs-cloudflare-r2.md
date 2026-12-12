---
title: Google Drive vs Cloudflare R2 for Book Storage
created: 2026-12-12
updated: 2026-12-12
type: comparison
tags: [comparison, decision, google-drive, cloudflare, storage]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# Google Drive vs Cloudflare R2 for Book Storage

## Context
Initially `2read` planned to store book binaries in Cloudflare R2. Because every user already authenticates via Google OAuth, we compared storing books in each user's own Google Drive (`My Drive/2read/Books`) against a centralized Cloudflare R2 bucket.

## Side-by-Side Comparison

| Dimension | Per-User Google Drive (Chosen) | Centralized Cloudflare R2 |
| :--- | :--- | :--- |
| **Storage Cost** | $0 (uses each user's existing 15 GB+ Drive quota) | Requires R2 billing setup & bucket management |
| **File Ownership** | User owns raw `.epub`/`.pdf` directly in `My Drive/2read/Books` | Locked inside app-managed object bucket |
| **Manual Drag-and-Drop** | Supported via **Sync Drive** (`POST /api/books/sync-drive`) | Must upload through web/mobile UI |
| **Reopen Latency** | <50 ms via local IndexedDB cache; Range-streamed on first open | <50 ms via local IndexedDB cache; slightly faster first fetch |
| **Auth Complexity** | Requires `drive` OAuth scope + AES-256-GCM token storage in D1 | No extra OAuth scope beyond profile/email |

## Verdict
**Chosen: Per-User Google Drive** ([[google-drive-storage]]). Removing R2 eliminated bucket provisioning while giving users direct file ownership and drag-and-drop folder syncing, while client-side IndexedDB caching in [[low-gpu-performance-architecture]] neutralizes first-fetch latency differences.

## Related
- [[google-drive-storage]] — implementation details and token encryption.
- [[cloudflare-stack]] — remaining Cloudflare infrastructure (Workers, D1, KV).
