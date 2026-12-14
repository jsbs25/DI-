# ONE Reading Engine

Status: Phase 1 foundation branch. The existing readers remain the production renderers until adapter parity and regression tests are proven.

## Product direction

ONE Reading Engine is a format-independent reading core with replaceable rendering adapters. It is not another reader screen and it is not a page-curl effect. The engine owns publication identity, canonical reading locations, renderer lifecycle, preferences, and the contracts for annotations and synchronization. Each format adapter owns only the mechanics required to render that format.

The target experience is editorial and quiet: high-quality typography, reliable page movement, stable reading position, and contextual tools that appear when needed. AI must remain attached to the selected passage and its book location rather than becoming a permanent panel.

## Current implementation baseline

| Area | Existing implementation | Migration rule |
| --- | --- | --- |
| Reflowable EPUB | ONE segmented pagination in OneBookReader; vendored foliate-js in FoliateReader | Keep both until location, selection, search, annotations, offline, and RTL parity is verified |
| Fixed-layout / image EPUB | EpubNativeFallback using epubjs | Preserve as a specialized fallback |
| PDF | PdfReader2 using pdfjs-dist and worker rendering | Keep original PDF pages authentic; do not fake reflow |
| Text / extracted text | ONE segments and readerCore.ts | Make segment and character offsets canonical |
| Reading progress | Shelf ReadingLocator, EPUB CFI local state, PDF page fields | Introduce a versioned location record and write compatible legacy fields |
| Offline data | IndexedDB in libraryStorage.ts | Reuse stores and migrate additively; never clear existing caches |
| Annotations | BookAnnotation plus local/server persistence | Add renderer-neutral anchors before changing storage |

## Core contracts

- ReaderPublication identifies the source book and its original format.
- ReaderLocationRecord is versioned and contains a format-aware locator.
- ReaderAdapterDefinition declares supported formats, capabilities, priority, and a factory.
- ReaderAdapterInstance provides one lifecycle for mount, navigation, location retrieval, preference updates, and teardown.
- ReaderAdapterRegistry resolves a renderer deterministically; format matching alone is insufficient.

Locator types:

- segment: stable segment identity plus character offset; supports reflowable text and extracted-text views.
- epub-cfi: EPUB CFI, optionally with the resource href.
- pdf-page: one-based PDF page with optional page count and in-page offset.

Progression is normalized to 0–1. Display page numbers are never treated as the only source of truth for reflowable content.

## Migration phases

### Phase 1 — Foundation (this branch)

- Add renderer-neutral types and adapter lifecycle.
- Add deterministic registry and location validation.
- Read old shelf progress without mutation and map it into the new record.
- Write legacy-compatible patches from new locations.
- Add isolated contract tests. No existing reader path is switched yet.

### Phase 2 — EPUB adapter

- Wrap the current ONE segmented renderer and vendored Foliate renderer behind the adapter contract.
- Add a single location bridge for segment offsets and EPUB CFI.
- Prove restore after font, viewport, theme, and orientation changes.
- Keep fixed-layout and image-heavy EPUB fallback behavior.

### Phase 3 — PDF adapter

- Wrap PdfReader2 without changing authentic page geometry.
- Unify page, outline, selection, search, bookmark, and annotation events.
- Keep worker rendering, memory cleanup, and scanned-PDF honesty.

### Phase 4 — Typography and pagination

- Create a shared typesetting profile for Chinese, Latin, Arabic, and mixed-direction passages.
- Validate Unicode BiDi isolation, CJK line-breaking, Arabic shaping, font fallback, punctuation, paragraph rhythm, and widow/orphan behavior.
- Use measured layout for pagination; keep page-curl as an optional presentation layer.

### Phase 5 — Annotation, sync, and reading intelligence

- Anchor highlights and notes to stable locations, not visual page coordinates alone.
- Preserve offline-first behavior and additive server compatibility.
- Give ONE AI a passage, publication identity, and locator so explanations can cite the exact reading context.
- Add conflict handling and cross-device restore tests.

### Phase 6 — Production hardening

- Test iOS Safari/PWA, Android WebView, desktop browsers, RTL, large EPUBs, large PDFs, interrupted sessions, offline mode, and account switching.
- Replace an old path only after feature parity and regression gates pass.
- Merge and deploy only after an explicit production approval.

## Non-negotiable safety rails

- Do not delete or bulk-rewrite old readers, IndexedDB stores, annotations, bookmarks, user books, or server data.
- Do not add a new rendering dependency until an audit proves the existing vendored/library stack cannot meet a requirement.
- Do not bypass DRM or assume a searchable/downloadable resource is legally redistributable.
- Do not treat a scanned PDF as reflowable text without a separately verified OCR text layer.
- Do not claim visual/device verification that has not actually been run.
