# Library 2.0 — Phase 3: dual-mode reading

Reuses the existing readers (`AppleBookReader`, `PdfDocumentViewer`, `EpubReader`); no new reader, no schema change.

| Requirement | Implementation |
| --- | --- |
| Mode A ↔ Mode B for PDFs | `PdfDocumentViewer` already had 电子书 / 原版面 switching; new `initialViewMode` prop. |
| Converted PDF books keep the original (R7) | `AppleBookReader` gets an optional 原版 button (`onOpenOriginal`) shown whenever the book still has its original PDF (`getBookPdfUrl`). It opens `PdfDocumentViewer` in original mode on top of the ebook; closing returns to the same ebook position. Comparison mode does not overwrite the ebook reading progress. |
| Original file download / zoom / page jump / TOC | Existing `PdfDocumentViewer` features, now reachable from converted books. |
| Scanned PDF → OCR text layer → reflow, with original-page comparison | OCR results are persisted per book via `GET/POST /api/library/books/:id/ocr-layer` (vault file `ocr_<sha1>.json`, verbatim text + engine + timestamp + quality grade). Restored on open, so recognised pages show as text immediately; the original page stays one tap away. The PDF and book chapters are never modified. |
| Test isolation | `EARTH_ONE_PDF_VAULT_DIR` (optional, defaults to `data/pdfs`) lets tests use a temp vault. |

Tests: `scripts/test_library_text_pipeline_api.ts` (18 passed, isolated temp data + vault): GBK TXT import, original bytes + sha1, PDF original retention, OCR layer validation/persistence, original PDF intact after conversion.
