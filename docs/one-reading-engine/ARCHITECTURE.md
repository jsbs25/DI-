# ONE Reading Engine

Status: Phase 1 foundation implemented; Phases 2–5 integrated behind the existing reader components. This is still a draft integration: production browser/device parity and complete regression gates remain before merge/deployment.

## Product direction

ONE Reading Engine is a format-independent reading core with replaceable rendering adapters. It is not another reader screen and it is not a page-curl effect. The engine owns publication identity, canonical reading locations, renderer lifecycle, preferences, and the contracts for annotations and synchronization. Each format adapter owns only the mechanics required to render that format.

The target experience is editorial and quiet: high-quality typography, reliable page movement, stable reading position, and contextual tools that appear when needed. AI is attached to the selected passage and its book location rather than becoming a permanent panel.

## Current integration map

| Area | Adapter / implementation | Status |
| --- | --- | --- |
| Reflowable EPUB | ONE segmented pagination in `OneBookReader` | Integrated with the canonical segment/offset locator |
| Foliate EPUB | Vendored `foliate-js` in `FoliateReader` | Integrated with CFI location events, navigation and shared typography preferences |
| EPUB fallback | `EpubNativeFallback` using `epubjs` | Integrated with CFI location, navigation, multilingual CSS and contextual AI |
| PDF | `PdfReader2` using `pdfjs-dist` and worker rendering | Integrated with one-based page locations, navigation bridge and shared preferences |
| Text / extracted text | ONE segments and `readerCore.ts` | Character offsets survive sentence splitting and pagination |
| Reading progress | Versioned `BookReadingLocation` plus historical shelf fields | Local IndexedDB + server shelf, latest-valid position wins |
| Offline data | `libraryStorage.ts` | New additive IndexedDB v3 location store; old stores are untouched |
| Annotations | `BookAnnotation` and local/server persistence | Stable location + exact quote / prefix / suffix anchors |
| AI reading | `AiReadingAssistant` + `server/libraryReadingAi.ts` | Format and current location are included in the prompt and cache identity |

## Core contracts

- `ReaderPublication` identifies the source book and original format.
- `BookReadingLocation` is a versioned persisted location record.
- `BookReadingPosition` is a format-aware locator:
  - `segment`: stable segment identity, UTF-16 character offset and optional scroll ratio.
  - `epub-cfi`: EPUB CFI and optional resource href.
  - `pdf-page`: one-based original PDF page and optional in-page offset.
- `ReaderAdapterDefinition` declares renderer support, capabilities, priority and a factory.
- `ReaderAdapterInstance` provides one lifecycle for mount, navigation, location retrieval, preference updates and teardown.
- `ReaderAdapterRegistry` resolves a renderer deterministically from format and renderer hint.
- Existing renderers emit their locations through the shared adapter bridge. No PDF page is converted into invented reflowable text.

Progression is normalized to 0–1. Display page numbers are never treated as the sole source of truth for reflowable content.

## Five requested workstreams

### 1. EPUB adapter

Integrated:
- Segmented EPUB, Foliate and epubjs fallback are registered as separate renderer adapters.
- EPUB CFI is passed into the shared location pipeline and restored when reopening.
- The engine navigation bridge handles next/previous and CFI go-to commands.
- Reader preference changes are forwarded to Foliate and epubjs.
- The epubjs fallback has a contextual AI entry point, so a Foliate failure does not remove the reading assistant.

Still to verify:
- Large books, fixed-layout books, image-only books, RTL nav/CFI edge cases and orientation changes on real browsers.

### 2. PDF adapter

Integrated:
- PDF.js remains the authentic-page renderer.
- Page navigation is controlled through the engine command bridge.
- One-based page, page count and normalized progression enter the shared location pipeline.
- The reader resumes from the newest canonical or compatible legacy page record.

Still to verify:
- Multi-page spread, continuous-scroll, worker failover, scanned PDFs and very large documents on target devices.

### 3. Typesetting and pagination

Integrated:
- Shared profiles for CJK, Arabic, Latin and mixed-script passages.
- Chinese paragraph indentation, CJK justification, stricter line breaking and widow/orphan hints.
- Arabic RTL direction, neutral letter spacing and a larger minimum line height.
- Inline runs are isolated with `bdi` to protect mixed Chinese/Arabic/Latin punctuation order.
- Foliate and epubjs receive compatible document CSS; the segmented reader uses the same profile when rendering paragraphs.
- Sentence chunk offsets survive pagination, allowing exact resume after font and viewport reflow.

Still to verify:
- Visual typography measurements, Arabic shaping/font fallbacks, punctuation edge cases, ruby/vertical writing and actual iOS/Android screenshots.
- Pagination is still measured by ONE's text-layout estimator plus overflow protection; it has not yet been replaced by a universal browser layout engine.

### 4. Reading state and annotations

Integrated:
- New versioned location records are stored in a separate IndexedDB v3 object store, keyed by account and book.
- Server shelf records store canonical locations while continuing to populate old CFI/page/segment fields.
- Reads choose the newest valid server/legacy/local record.
- Highlights and notes can carry stable location anchors and exact quote context.
- Quote re-anchoring returns a position only when the match is unique; it does not guess when ambiguous.

Still to verify:
- Offline edits followed by multi-device conflict tests, account switching, annotation deletion races and server restore under interrupted network conditions.

### 5. ONE AI reading context

Integrated:
- The main segmented reader, PDF route, Foliate and epubjs fallback pass the current location to the assistant.
- The server prompt includes title/author, chapter, page/CFI/segment location, format, selected passage and adjacent context.
- The model is explicitly told that a locator is not evidence of unseen content.
- Client response caching distinguishes the exact reading position.
- AI notes are saved with the current reader anchor where supported.

Still to verify:
- Scanned-page image prompts, long-context streaming, local-only books, follow-up questions and citation fidelity across every import source.

## Migration and data safety

- Do not delete or bulk-rewrite old readers, IndexedDB stores, annotations, bookmarks, user books or server data.
- Existing reader components remain in place behind adapters. No renderer is removed until feature parity is proven.
- The new IndexedDB store is additive; no cache clearing or user-data migration is required.
- Existing shelf fields remain writable for old clients.
- No new rendering dependency is introduced by this branch.
- Do not bypass DRM or assume searchable/downloadable resources are legally redistributable.
- A scanned PDF is not treated as reflowable text without a verified OCR text layer.

## Release gates

1. TypeScript and production build.
2. ONE Reading Engine contract tests.
3. Existing Library and Language Center regressions.
4. PDF/EPUB/text reading-position round-trips against actual sample files.
5. iOS Safari/PWA, Android WebView and desktop verification.
6. Offline/reconnect and cross-account isolation.
7. Only after all gates: merge review and separately authorized production deployment.
