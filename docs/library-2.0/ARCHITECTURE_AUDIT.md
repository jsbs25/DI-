# ONE Library 2.0 — Phase 1 Architecture Audit

Date: 2026-11-30  
Branch: `feat/one-library-2.0` (branched from `origin/main` @ `b929b5f`)

---

## 1. Overall Application Architecture
- **Stack**: React 19 + TypeScript + Vite 6 SPA served via a unified Express + `tsx` Node.js backend (`server.ts`, port `3000`).
- **Styling**: Tailwind CSS v4 (`@import "tailwindcss";` in `src/index.css`) with typography fonts already loaded (`Noto Serif SC`, `Noto Sans SC`, `Amiri`, `Noto Naskh Arabic`, system SF/New York fallbacks).
- **Routing / Shell**: `src/App.tsx` hosts ONE's modular workspace (Library, Language Center, Video Center, Moon Academy, Chat, etc.). Library mounts via `<DigitalLibrary />` and is also embedded inside `src/universe/MoonAcademy.tsx`.
- **Database & Storage**:
  - Primary JSON store (`server_data.json` + atomic write via `server/store.ts`) storing `books`, `bookShelf`, `bookAnnotations`, `users`, etc.
  - SQLite databases via `better-sqlite3`: `library.db` (library intelligence / segments / indexed passages) and `language.db` (Language Center FSRS vocabulary cards via `ts-fsrs`).
  - Local file vaults for uploaded EPUB/PDF binaries, extracted cover images, and cached page assets.

## 2. Current Library Frontend Components
Located under `src/components/library/`:
- `DigitalLibrary.tsx`: Monolithic library landing + shelf + upload + search + embedded legacy panels.
- `OneBookReader.tsx`: Reflowable reader using `readerCore.ts` for segment pagination, highlights, notes, and AI sidebar.
- `OneLibraryViews.tsx`: Secondary view helper exporting/consuming `BookCard` and `BookCoverThumb`.
- `readerCore.ts`: DOM-measured text pagination engine (`ReaderPage`, `ReaderBlock`, chapter/segment mapping).
- `AppleBookReader.tsx` / `EpubReader.tsx`: Legacy/alternate reader implementations.
- `intel/*`: Legacy multi-panel research/intelligence sub-components that contributed to visual clutter and dashboard bloat.

### Key UX / Architectural Deficiencies Identified
1. **Visual Clutter**: Legacy Library mixes catalog cards, tool panels, and dashboard chrome instead of a quiet, Apple Books–grade reading sanctuary.
2. **Responsive Scaling vs True Device Layouts**: Previously relied on CSS grid shrinking instead of distinct Desktop (3-pane with inspector), Tablet (adaptive 2-column split), and Mobile (single-column with bottom navigation and thumb-first controls) layouts.
3. **PDF Reading**: Lacked a unified, high-DPI canvas + selectable TextLayer + in-PDF search + single/continuous scroll reader that respects original PDF layout without pretending scanned PDFs are reflowable EPUBs.
4. **Duplicate Upload Safety**: `handleLocalBookUpload` overwrote existing records when matching hashes occurred instead of offering non-destructive "Open Existing" vs "Import as Copy".
5. **Reader Capabilities Gaps**: Missing unified in-book full-text search across EPUB & PDF, gapless TTS read-aloud wired to `expressiveSpeech.ts`, offline IndexedDB reading cache, and direct "Send Vocabulary to Language Center" + "Generate Study Material" flows inside ONE AI Reading Assistant.

## 3. Routing & Entry Points
- `src/App.tsx` passes:
  - `lang` (`'zh' | 'en' | 'ar'`), `currentUser`, `theme`, `onToggleTheme`, `onBackToApp`, `focusBookId`, `focusBookSeq`, `focusBookAutoRead`, `quickAction` (`LibraryAgentAction`), `headerCommSlot`.
- `src/universe/MoonAcademy.tsx` mounts `<DigitalLibrary lang={lang} currentUser={currentUser} />` with a lightweight `currentUser` (`{ id: string } | null`).
- External link test contract (`scripts/test_library_external_links.mjs`) verifies legal Open Library & Europeana external lookup links with `aria-label`, `target="_blank"`, and `rel="noopener noreferrer"`.

## 4. Backend APIs (Preserved)
- `GET /api/library/books` — list books with catalog/user books.
- `GET /api/library/books/:id` — single book metadata.
- `GET /api/library/books/:id/content` — structured chapter/segment reader content.
- `GET /api/library/books/:id/file` (and PDF range/cache routes from `a74004b`) — original EPUB/PDF binary streaming.
- `POST /api/library/upload` — local EPUB/PDF upload (to be enhanced non-destructively with `duplicatePolicy`).
- `GET /api/library/shelf` / `POST /api/library/shelf/:bookId` — personal shelf state & reading status.
- `POST /api/library/books/:id/reading-progress` — cross-device reading position sync.
- `GET/POST/DELETE /api/library/books/:id/annotations` — bookmarks, highlights, and reading notes.
- `POST /api/library/books/:id/ai-reading` — contextual AI reading assistant endpoint.
- `POST /api/language-intel/vocabulary/save` — cross-module Language Center FSRS vocabulary persistence.
- `POST /api/language-intel/library-bridge/generate` — cross-module study material bridge.

## 5. EPUB & PDF Engines Already Installed
- `pdfjs-dist` (`^6.5.438`, Apache-2.0) — high-DPI PDF rendering, text extraction, outline TOC, sliding-window page cleanup.
- `epubjs` (`^0.3.93`, BSD-2-Clause) — available as native fallback for fixed-layout / image-heavy EPUB 3 books.
- `fflate` (MIT) — fast client-side ZIP/EPUB OPF + spine + chapter + cover extraction (`src/utils/epubTextExtractor.ts`).
- `ts-fsrs` (MIT) — spaced repetition engine backing Language Center vocabulary cards.

## 6. Reading Progress, Bookmarks, Notes & Preferences
- Server-persisted reading progress + offline queue in `src/utils/readerPreferences.ts`.
- Annotations stored in `server_data.json` (`bookAnnotations`) with type (`bookmark` | `highlight` | `note`), color tint, chapter/segment/page anchor, quote, and note content.
- Reading preferences (theme, font family, font size, line height, margin, page/scroll mode) persisted per user/device.

## 7. Search System
- Catalog search & filtering by title, author, language, category, format, and shelf status (verified by `scripts/test_library_search_filters.ts`).
- In-book full-text search across chapters/segments (EPUB) and page text layers (PDF) will be built cleanly in Library 2.0.

## 8. TTS Read-Aloud System
- `src/utils/expressiveSpeech.ts` provides `speakExpressively`, `stopExpressiveSpeech`, `splitTextForExpressiveSpeech`, and `prefetchExpressiveSpeech` supporting Chinese, English, and Arabic with natural cadence. Library 2.0 integrates this directly into the reader toolbar.

## 9. AI Service & Grounding
- `server/libraryReadingAi.ts` routes through ONE's unified AI router (`oneAiRouter` / `aiGateway`), enforcing grounding instructions (`"Do not claim to have read the whole book. Do not infer missing text"`) and `server/libraryIntel/citationGuard.ts` (`ONE_CITATION_GUARD`).

## 10. Authentication, Permissions & Cross-Module Communication
- Session/user identity passed from `App.tsx` and validated server-side on mutation routes.
- Cross-module bridge connects Library -> Language Center (`POST /api/language-intel/vocabulary/save`) and Library -> Notes (`/api/library/books/:id/annotations`), plus shareable book/position citations.

## 11. Mobile & PWA Adaptation
- App supports viewport safe-area insets and touch gestures. Library 2.0 introduces dedicated Mobile (`<768px`), Tablet (`768px–1023px`), and Desktop (`>=1024px`) architectures plus IndexedDB offline caching so imported and opened books remain readable offline.
