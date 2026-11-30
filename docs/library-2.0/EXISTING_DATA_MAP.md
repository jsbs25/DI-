# ONE Library 2.0 — Existing Data Map & Preservation Contract

Date: 2026-11-30  
Branch: `feat/one-library-2.0`

---

## 1. Existing Data Inventory (Verified Live)
- **`server_data.json`**:
  - `books`: **25 existing books** (curated & uploaded titles, metadata, covers, categories, languages).
  - `bookShelf`: user shelf records (`userId`, `bookId`, `status`, `progress`, `lastChapterIndex`, `lastPage`, `lastPosition`, `updatedAt`).
  - `bookAnnotations`: user bookmarks, highlights, and reading notes (`id`, `userId`, `bookId`, `type`, `chapterIndex`, `segmentIndex`, `pageNumber`, `quote`, `note`, `color`, `createdAt`).
  - `users`: **1 active user account** and credentials/profile state.
- **SQLite Databases**:
  - `library.db`: indexed segments, reading-engine metadata, citation lookup tables.
  - `language.db`: Language Center FSRS vocabulary decks & review logs (`ts-fsrs`).
- **Binary & Static Asset Vaults**:
  - Uploaded EPUB/PDF binaries and cover thumbnails managed by `server/noorIslamicPdfService.ts` and `server/store.ts`.
  - Untracked workspace assets (`data/ai-files/`, `public/companions/`, `public/earth-one-symbol.png`, `public/ink-hometown-bg.jpg`).

## 2. Schema Compatibility & Additive-Only Extensions
ONE Library 2.0 introduces **zero breaking schema changes** and **zero destructive migrations**. All new fields are optional and backward-compatible:

| Entity | Existing Fields (Preserved 100%) | Additive Optional Fields (Library 2.0) |
| --- | --- | --- |
| `Book` (`src/types/index.ts`) | `id`, `title`, `author`, `language`, `category`, `format`, `coverUrl`, `fileUrl`, `description`, `chapters`, etc. | `pageCount?: number`, `importedAt?: string`, `publisher?: string`, `year?: string` |
| `BookShelfItem` (`src/types/index.ts`) | `userId`, `bookId`, `status`, `progress`, `lastChapter`, `lastSegment`, `lastPage`, `updatedAt` | `isFavorite?: boolean`, `collections?: string[]` |
| `BookAnnotation` | `id`, `bookId`, `userId`, `type`, `quote`, `note`, `color`, `chapterIndex`, `segmentIndex`, `pageNumber`, `createdAt` | Preserved unchanged; AI saved notes store `type: 'note'` with structured source metadata |
| Upload API (`POST /api/library/upload`) | Existing multipart/JSON upload fields | `duplicatePolicy?: 'detect' \| 'keep_both' \| 'use_existing'` (defaults safely to non-destructive detection / preservation) |

## 3. Client-Side Storage Layers (IndexedDB & localStorage)
- **IndexedDB (`one-library-2.0-offline`)**:
  - `books_cache`: offline cached chapter segments + metadata for opened/saved books so offline reading works seamlessly.
  - `local_imports`: local fallback binary blobs & metadata when the user imports files while offline or without server write access.
- **`localStorage`**:
  - `one_reader_prefs_*`: existing typography/theme/margin/mode preferences (fully compatible with `src/utils/readerPreferences.ts`).
  - `one_library_v2_collections`: custom user collections, favorites fallback, view mode (grid/list), and sort order.
  - `one_library_v2_annotations_local`: local annotation mirror for offline-only books.

## 4. Non-Negotiable Preservation Guarantees
1. **No deletion or overwrite** of `server_data.json`, `library.db`, `language.db`, or uploaded book files.
2. **Non-destructive duplicate import**: When an uploaded file matches an existing book's content hash or title+author, the user is explicitly offered **Open Existing** or **Import as Copy**—never silent overwrite.
3. **Preserve existing API contracts**: Every existing endpoint consumed by `App.tsx`, `MoonAcademy.tsx`, and test suites remains backward-compatible.
4. **Preserve `a74004b` PDF caching routes** and `f17d750` FSRS/citationGuard modules untouched.
