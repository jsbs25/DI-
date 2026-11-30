# ONE Library 2.0 — External Research Report

Date: 2026-11-30  
Scope: Apple Books / HIG, EPUB.js, Mozilla PDF.js, W3C EPUB 3.3 Standards, Readium, KOReader, Foliate, Thorium Reader.

---

## 1. Product Design & Human Interface Research

### Apple Books & Apple Human Interface Guidelines (HIG)
- **Typography**:
  - Pairs an editorial serif (`New York` / `Georgia` / `Noto Serif SC` / `Amiri`) for long-form reading with a crisp geometric/humanist sans (`SF Pro` / `PingFang SC` / `Noto Sans`) for quiet navigation chrome.
  - Optimal reading measure: 55–72 characters per line on desktop/tablet, generous line height (`1.55–1.85` for Latin/CJK, `1.9–2.15` for Arabic diacritics/ligatures), and clean horizontal margins.
- **Spatial Calm & Quiet Chrome**:
  - Reading surfaces default to Warm Ivory / Paper (`#F8F5EE` / `#F4EFE6`), Pure Day (`#FCFBF9`), and Low-Glare Night (`#161719` with `#D6D3CD` graphite-ivory ink—never harsh `#FFFFFF` on `#000000`).
  - Toolbars retreat during reading and reveal quietly on tap/hover. Book covers are the primary visual color on the bookshelf; UI chrome stays monochrome and restrained.
- **True Multi-Device Ergonomics**:
  - **macOS / Desktop (`>=1024px`)**: Resizable left navigation sidebar + fluid bookshelf canvas + right Book Inspector pane, full keyboard navigation (`/` search, `Esc`, arrow keys).
  - **iPad / Tablet (`768px–1023px`)**: Adaptive 2-column split (collapsible sidebar in portrait, split view in landscape) with popover/drawer TOC and AI inspector so reading stays central.
  - **iPhone / Mobile (`<768px`)**: Single-column bookshelf anchored by a single "Continue Reading" hero, minimum `44×44pt` touch targets, safe-area inset respect, bottom tab navigation (`Bookshelf`, `Explore`, `History`), and natural swipe page turning.

---

## 2. Reading Engine & Open-Source Ecosystem Comparison

| Engine / Project | License | Architecture | Mobile & Perf | Arabic RTL Support | Key Limitations |
| --- | --- | --- | --- | --- | --- |
| **futurepress/epub.js** (`^0.3.93`, already installed) | BSD-2-Clause | Sandboxed `<iframe>` + CSS multi-column pagination + CFI locators | Medium; iframe reflows & CSS injection can lag on mobile Safari/Chrome | Partial; requires manual `direction: rtl` + reversed swipe/key wiring | Publisher CSS fights reader themes; CFI drifts on font/viewport resize; incomplete EPUB 3.3 Accessibility coverage |
| **mozilla/pdf.js** (`^6.5.438`, already installed) | Apache-2.0 | Worker-parsed PDF -> High-DPI `<canvas>` + optional `TextLayer` spans | High if DPR capped `<=2` & sliding-window `page.cleanup()` used; OOM risk if all pages mounted | Native visual fidelity (glyph positioning comes from PDF); text selection requires careful span ordering | Scanned/image-only PDFs have no selectable text; must never be faked as reflowable EPUB |
| **Readium (Web / Readium CSS)** | BSD-3-Clause | Unified Web Publication Manifest + standardized Readium CSS pagination + lazy spine proxies | Strong architecture; heavy integration footprint for full toolkit | Strong (first-class `dir="rtl"` & vertical writing modes via Readium CSS) | Full toolkit introduces substantial dependency/bundle overhead; principles (unified manifest + clean CSS tokens) can be adopted directly |
| **Foliate / `foliate-js`** | GPL-3.0 / MIT (lib) | Web-standards paginator with strict viewport virtualization & canvas teardown | Very fast due to aggressive viewport cleanup | Strong RTL & CJK support | Full app is GTK/GJS desktop; `foliate-js` patterns inform our virtualization & cleanup strategy |
| **Thorium Reader** | BSD-3-Clause | Electron + Readium Desktop | Desktop-only | Strong (via Readium) | Not a browser-native lightweight web module; great UX benchmark for accessible desktop TOC & search |
| **KOReader (CREngine + MuPDF)** | **AGPL-3.0** | Native C/C++ + Lua UI | Excellent on e-ink / embedded Linux | Good | **License incompatible** (AGPL-3.0 copyleft network trigger) and non-web native stack; rejected |

---

## 3. W3C EPUB 3.3 Standards Review
- **W3C EPUB 3.3 & EPUB Reading Systems 3.3**:
  - Recommends honoring `page-progression-direction="rtl"` in OPF `<spine>` as well as `xml:lang="ar"` / `dir="rtl"` metadata.
  - Separates **reflowable** publications (user controls font, size, line height, margins, theme) from **fixed-layout** (`rendition:layout="pre-paginated"`) publications.
- **EPUB Accessibility 1.1**:
  - Requires logical reading order, keyboard navigability, semantic headings/landmarks for TOC navigation, sufficient color contrast across themes, and screen-reader / TTS compatibility.

---

## 4. Synthesis & Engineering Conclusions
1. **Do NOT use `epub.js` as the primary reflowable engine**: Its iframe isolation breaks unified highlighting, in-book full-text search, Arabic font shaping consistency, TTS synchronization, and cross-device progress precision.
2. **Adopt a Hybrid EPUB Architecture**:
   - **Primary**: Structured segment/chapter extraction (`fflate` client-side + server segments) paired with our deterministic DOM-measured pagination & continuous-scroll engine (`readerCore.ts`), adopting Readium CSS typography discipline (margins, measure, RTL, BiDi isolation).
   - **Fallback**: Keep already-installed `epubjs` strictly as an automatic fallback for fixed-layout or image-only EPUB 3 files where text extraction yields zero prose.
3. **Adopt Honest, High-Performance PDF Reading (`pdfjs-dist`)**:
   - Render authentic PDF pages on high-DPI canvas (capped `dpr <= 2`) with sliding-window virtualization and `page.cleanup()` to protect mobile memory.
   - Layer selectable text spans lazily on the active page so users can highlight, copy, search, and invoke ONE AI Reading Assistant on digital PDFs.
   - Respect scanned PDFs honestly: never fabricate reflowable EPUB output when embedded text is absent; offer an optional "Text View" only when genuine embedded text exists.
4. **Zero New Dependencies & Clean Licensing**: All chosen components (`pdfjs-dist` Apache-2.0, `epubjs` BSD-2-Clause, `fflate` MIT, `ts-fsrs` MIT, `lucide-react` ISC) are already installed with permissive licenses.
