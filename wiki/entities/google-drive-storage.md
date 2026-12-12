---
title: Google Drive Book Storage
created: 2026-12-12
updated: 2026-12-12
type: entity
tags: [google-drive, storage, auth, security, offline]
sources: [raw/specs/contextread-app-specification-v1-0.md]
confidence: high
---

# Google Drive Book Storage

## Overview
Instead of centralizing book files in a shared bucket, `2read` stores each user's books inside a configurable folder in their own Google Drive (default: **`My Drive/2read/Books`**).

## How It Works
- **OAuth Scope:** Requests `https://www.googleapis.com/auth/drive` with `access_type=offline` during Google Sign-In. Access and refresh tokens are AES-256-GCM encrypted at rest in D1 (`worker/services/googleDrive.ts`) and automatically refreshed before expiry.
- **Folder Path Resolution:** `ensureUserDriveFolders` walks and creates each segment of `user_settings.drive_folder_path`, caches `drive_books_folder_id` and `.covers` folder ID in D1, and clears the cache if the user changes the path in Settings.
- **Two-Way Shelf Workflow:**
  1. In-app uploads, pasted text, and web articles upload directly to `My Drive/2read/Books`.
  2. Clicking **Sync Drive** (`POST /api/books/sync-drive`) scans the folder so files manually dropped into Google Drive appear on the Shelf automatically.
- **Range Streaming & Local Cache:** `GET /api/books/:id/file` proxies HTTP `Range` requests from Google Drive; the client caches downloaded binaries in IndexedDB (`src/lib/offlineCache.ts`) for instant offline reopening.

## Related
- [[google-drive-vs-cloudflare-r2]] — full comparison against Cloudflare R2.
- [[cloudflare-stack]] — D1 metadata and encrypted token management.
- [[low-gpu-performance-architecture]] — IndexedDB offline cache layer.
