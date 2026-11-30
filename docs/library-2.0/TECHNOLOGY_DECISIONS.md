# ONE Library 2.0 — Technology Decisions

Date: 2026-11-30  
Status: Approved for Implementation on `feat/one-library-2.0`

---

## Decision 1: Hybrid EPUB Reading Engine (Reflowable Core + `epubjs` Fixed-Layout Fallback)
- **Choice**: Use structured chapter/segment extraction (`epubTextExtractor.ts` + server `/api/library/books/:id/content`) rendered through ONE's deterministic pagination & continuous-scroll engine (`readerCore.ts`), falling back automatically to `epubjs` (`EpubNativeFallback.tsx`) only for image-only or fixed-layout EPUB 3 books.
- **Rationale**: Eliminates `epub.js` iframe CSS specificity conflicts, CFI locator drift on resize/font changes, and broken RTL selection; enables instant in-book full-text search, unified 4-tint highlights, gapless TTS read-aloud, offline IndexedDB caching, and exact context injection into ONE AI Reading Assistant.

## Decision 2: Authentic PDF Reader (`PdfReader2.tsx` via `pdfjs-dist`)
- **Choice**: Dedicated PDF reader rendering authentic PDF pages via `pdfjs-dist` v6 with:
  - High-DPI `<canvas>` capped at `dpr <= 2`
  - Sliding-window rendering & `page.cleanup()` for large-PDF & mobile stability
  - Single-page and continuous-scroll viewing modes + zoom + page jump + PDF outline TOC
  - Lazy selectable text overlay on the active page for copying and AI Reading Assistant selection
  - Full-document in-PDF text search
  - Honest scanned-PDF handling (never misrepresenting image-only PDFs as reflowable EPUB; optional extracted text toggle shown only when genuine embedded text is present).

## Decision 3: Single Breakthrough AI Feature — ONE AI Reading Assistant
- **Choice**: Hide AI by default; invoke only from text selection or the quiet reader toolbar icon. Route through existing `/api/library/books/:id/ai-reading` (backed by ONE's existing `oneAiRouter` + grounding guard `"Do not claim to have read the whole book. Do not infer missing text"`).
- **Capabilities (10 total)**: Explain, Translate (ZH/EN/AR), Vocabulary breakdown, Grammar analysis (auto-elevating Arabic `إعراب / صرف / الجذر`), Historical/cultural background, Chapter/passage summary, Custom Reading Q&A, Convert chapter/passage to Study Material, Save AI explanation directly as a Reading Note (`/api/library/books/:id/annotations`), and Send Vocabulary directly to ONE Language Center (`POST /api/language-intel/vocabulary/save` -> FSRS review cards).
- **Offline Degradation**: Calmly informs the user when offline without errors or blocking reading.

## Decision 4: Three Genuine Device Architectures (Desktop / Tablet / Mobile)
- **Desktop (`>=1024px`)**: Resizable Left Navigation Sidebar + Center Bookshelf/Explore/History + Right Book Details Inspector Pane + Keyboard shortcuts (`/` search, `Esc`, arrows).
- **Tablet (`768px–1023px`)**: Adaptive 2-column layout (collapsible sidebar in portrait, split view in landscape) with slide-over Book Inspector, TOC, and AI drawer.
- **Mobile (`<768px`)**: Single-column calm bookshelf led by a single "Continue Reading" hero, safe-area Bottom Navigation (`Bookshelf` / `Explore` / `History`), `>=44px` touch targets, swipe page turns, and lightweight floating AI entry.

## Decision 5: Offline-First Reading Cache & Non-Destructive Import
- **Offline Cache**: Dedicated IndexedDB store (`one-library-2.0-offline`) caches opened/saved book segments & local binary uploads so books stay readable offline.
- **Multi-File Import**: Desktop drag-and-drop + mobile/desktop native multi-file picker (`EPUB` + `PDF`), per-file progress queue, automatic metadata & cover extraction, and **non-destructive duplicate detection** (`Open Existing` / `Import as Copy`, backed by additive `duplicatePolicy` on `POST /api/library/upload`).

## Decision 6: Complete Internationalization & First-Class Arabic RTL
- Full UI and reader localization across **Chinese (`zh`)**, **English (`en`)**, and **Arabic (`ar`)**.
- Complete RTL handling (`dir="rtl"`, `Amiri` / `Noto Naskh Arabic` with `line-height >= 1.95` and `letter-spacing: 0` to preserve cursive joining, mirrored arrow/swipe page turns, RTL TOC and toolbars, BiDi-safe mixed text).

## Decision 7: Gapless TTS Read-Aloud
- Wire the reader directly to ONE's existing `src/utils/expressiveSpeech.ts` (`speakExpressively`, `stopExpressiveSpeech`, `splitTextForExpressiveSpeech`, `prefetchExpressiveSpeech`) with Play/Pause/Stop and speed controls (`0.75x` – `1.5x`).
