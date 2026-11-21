# Library 2.0 — Phase 2: encoding, extraction and multilingual text fidelity

Fixes root causes R1–R6 from `phase1-audit.md`. No schema change, no data migration; existing
stored books are untouched (new optional `Book.textProcessing` is written only on new imports).

## Changes

| Area | Change |
| --- | --- |
| Encoding (R2) | `src/utils/bookText/encoding.ts` — BOM, UTF-16 heuristic, strict UTF-8, declared charset, GB18030 / Big5 / Shift_JIS / CP1256 / CP1252 detection with confidence + replacement count. Used by TXT/MD upload, client import, Gutenberg/Archive text fetch. |
| Cleaner (R1) | `bookTextCleaner.ts` v2 removes only artifacts (control chars, `(cid:N)`, Markdown/wiki markup, BOM, extra whitespace). Digits, superscripts, citations, symbols, emoji, punctuation runs, bidi marks and U+FFFD are kept. `cleanBookTextWithReport` counts every operation. |
| Quality (new) | `src/utils/bookText/quality.ts` — reports U+FFFD, private-use glyphs, `(cid:N)`, mojibake, duplicates, abnormal paragraphs, shattered Arabic, near-empty (scanned) text. Never edits text. |
| Traceability | `Book.textProcessing` = pipeline version, encoding + confidence, clean operations, original file (vault filename, bytes, sha1), quality report. TXT/MD originals are now kept byte-for-byte in the vault. |
| Arabic (R3–R5) | NFKC replaced by presentation-form-only folding (keeps ﷺ ﷲ ﷽, CJK full-width punctuation, superscripts, circled numbers). Real words removed from reversal list, stricter reversal threshold. `وال/فال/خالف/عالمات/والإ` no longer flagged as corruption. Shattered-letter check folds presentation forms first and only runs on Arabic-dominant text. Inverted RTL brackets `)2020(` are fixed only when mirroring makes the line balanced. |
| PDF (R6) | Folio/page-number lines dropped only in the header/footer band (first/last line or top/bottom 10%). Kangxi-radical glyphs (`⽣` → `生`) folded. URL-heavy reference pages no longer flagged as garbled. |

## Real-book results (`scripts/test_library_real_pdf_extraction.ts`)

Text pages recovered (other pages fall back to original-page rendering):

| File | Before | After |
| --- | --- | --- |
| Arabic PDF (ar.wikipedia, 33 p) | 3 | 31 |
| Multilingual PDF (en.wikipedia "Arabic alphabet", 14 p) | 5 | 12 |
| Chinese PDF (zh.wikipedia 鲁迅, first 40 p) | 34 | 38 |
| English PDF (arXiv 1706.03762, 15 p) | 15 (1221 digits) | 15 (1513 digits kept) |
| Scanned PDF (archive.org, 4 p) | 4 detected scanned | 4 detected scanned |
| Chinese/English bilingual scan with partial OCR (archive.org) | 23/40 | 23/40 |

Fixtures are not committed (copyright/size); set `LIBRARY_FIXTURE_DIR` to rerun.

## Remaining (later phases)

- Brackets split across lines in RTL PDFs (3 occurrences in the Arabic fixture) stay inverted.
- Scanned pages still need OCR (phase 3 persists OCR as a text layer).
- Whole-PDF conversion still switches the reader route (R7, phase 3).
- `scripts/test_library_api.ts` fails on `main` too (`CITATION_UNVERIFIABLE` seed check) — unrelated.
