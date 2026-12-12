# ONE Core Experience Upgrade Roadmap

Date: 2026-12-12  
Scope: Browser, Live Interpreter, Library, Language Center  
Working branch: `feat/one-core-experience-2026-12-12`  
Release rule: review and automated checks first; production deployment remains a separate, explicitly approved operation.

## Product standard

ONE should feel like one calm, dependable product rather than four unrelated tools. The shared standard is:

- **Truthful capability:** distinguish an embedded original page, a server-rendered preview, an extracted reader, and a full browser engine. Never label one as another.
- **Continuity:** preserve tabs, reading position, vocabulary, learning progress, and translation sessions without stale requests overwriting newer state.
- **Multilingual by design:** Chinese, English, and Arabic are first-class; Arabic uses correct RTL direction, shaping, line spacing, and punctuation.
- **Fast under the actual VPS budget:** prefer bounded queues, streaming, caching, and incremental loading over memory-heavy infrastructure.
- **Privacy and safety:** user data remains user-scoped; do not forward ONE credentials to external pages; honor robots, access controls, copyright, and site restrictions.
- **Accessible and responsive:** keyboard operation, readable focus states, screen-reader labels, touch-sized controls, and layouts that adapt from phone to desktop.

## Phase 0 — reliability before visual expansion

### Browser
- Cancel stale page-preview requests when the active tab changes.
- Keep public websites in the in-app original-page view through the controlled proxy; do not substitute extracted article text when the original page is expected.
- Use extracted reader mode only for explicit/internal reading content, and label proxy failures honestly with an external-open path.
- Browser navigation must cancel stale previews and preserve per-tab isolation.
- Keep browser permissions, cookie/session isolation, download handling, and SSRF protection independent from the AI agent's browser.

### Live Interpreter
- Preserve sensitive speech onset and first-syllable look-back.
- Use a 600ms VAD silence window and a matching punctuation-flush floor so short natural pauses do not split a continuous phrase too aggressively.
- Record first-source-text, first-translation-text, first-audio, reconnect, dropped-frame, and finalization metrics.
- Keep partial text visibly provisional; finalize and persist only once per segment.
- Benchmark Arabic↔Chinese, Chinese↔Arabic, English↔Arabic, and English↔Chinese with accents, code-switching, names, and noisy-room samples.

### Library
- Prevent account-switch races from publishing a previous user's late catalogue response.
- Clear the previous account's shelf while the new account's catalogue and local cache state are loading.
- Keep server catalogue, personal shelf, and local offline imports as separate sources with transparent sync status.
- Preserve EPUB reflow, genuine PDF layout, selection, search, annotations, bookmarks, TTS, offline caching, and AI answers grounded only in text actually loaded.
- Maintain non-destructive imports and duplicate detection.

### Language Center
- Distinguish a genuine first-time learner (successful empty profile) from an unavailable API.
- Never convert a failed or malformed due-review response into a false zero count or pass that false zero into tutor suggestions.
- Keep the home screen on one server-authoritative review-count source rather than mixing counts from the legacy SM-2 vocabulary endpoint.
- Keep review scheduling server-authoritative and identify the scheduler in the interface/API; do not mix legacy SM-2 cards with the newer FSRS review queue.
- Tie placement, skill diagnosis, lesson difficulty, spaced review, writing feedback, listening practice, and speaking practice to one learner profile.

### Search Reader translation
- Translate the full extracted document in ordered 4,500-character requests; do not silently stop after the first six chunks.
- Prefer paragraph and sentence boundaries, report progress, support cancellation, and retain completed chunks if a later request fails.
- Pass AbortSignal through the translation client and ignore stale results after a page or target-language change.

## Phase 1 — Browser and search as a usable research surface

- Address bar supports URL and search intent, with predictable history and tab isolation.
- Public pages open in the best permitted mode: native engine when available, isolated proxy when appropriate, otherwise a clear explanation and an external-open option.
- Search results open into a reader that can preserve source URL, title, author/date metadata, extracted text length, and citations.
- Long-page translation works in bounded chunks with progress, retry, cancellation, and no silent truncation.
- Crawler runs continuously only when explicitly enabled; it obeys robots.txt, per-host pacing, storage budgets, takedown, retention, and source-quality reporting. It does not bypass paywalls, CAPTCHA, authentication, or anti-bot controls.
- JavaScript-heavy sites must be marked as requiring a browser-rendering adapter; do not claim static HTML crawling is full dynamic crawling.

## Phase 2 — Live Interpreter quality

- Build a repeatable audio evaluation set with human-reviewed transcripts and reference translations.
- Measure word/character error rate, translation adequacy, segment fragmentation, first-token latency, end-to-end speech latency, and dropped audio frames.
- Compare providers only with the same audio clips and language directions; publish fallback and model labels accurately.
- Add interruption, reconnect, Bluetooth device changes, iOS Safari backgrounding, and long-session tests.
- Do not optimize latency by aggressively chopping speech or deleting meaningful words.

## Phase 3 — Library as a serious reading environment

- Validate EPUB 3.3 and EPUB Reading Systems conformance; retain separate PDF behavior instead of pretending scanned pages are reflowable text.
- Improve metadata quality, collections, reading history, annotations, cross-device sync, and offline conflict handling.
- Add citation-aware chapter summaries, vocabulary cards with source context, and study material that links back to book/chapter/position.
- Provide clear provenance and coverage: loaded chapter/page ranges, extracted versus scanned text, and whether an AI answer is based on selected text or a larger passage.

## Phase 4 — Language Center as a coherent curriculum

- Use CEFR descriptors as a reference framework, not as a claim of official certification.
- Keep six broad communicative activities visible: reception, production, interaction, and mediation across spoken/written contexts.
- Generate a plan from placement evidence and demonstrated weaknesses; update it as actual performance changes.
- Support Arabic morphology, roots, case endings, diacritics, register, dialect labels, and MSA without presenting uncertain pronunciation scores as objective phoneme scores.
- Bridge vocabulary and study materials from Library and Interpreter into review cards with source, context, and deduplication.

## Phase 5 — quality gates

Every release candidate must pass:

1. TypeScript check and production build.
2. Browser preview cancellation / stale-response tests and browser security tests.
3. Library EPUB/PDF reader-core, import, offline, duplicate, annotation, and data-preservation tests.
4. Language Center scheduler, profile isolation, placement, review-queue, and cross-module bridge tests.
5. Interpreter event ordering, VAD, reconnect, audio-buffer, and reviewed multilingual quality evaluation.
6. Responsive checks at phone, tablet, and desktop widths; Arabic RTL and keyboard/accessibility smoke checks.
7. Regression review against the current production baseline; no silent loss of existing features or user data.

## Technical references

- W3C EPUB 3.3 Recommendation: https://www.w3.org/TR/epub-33/
- W3C EPUB 3.3 and companion specifications: https://www.w3.org/publishing/epub3/
- Council of Europe CEFR Companion Volume: https://www.coe.int/en/web/common-european-framework-reference-languages
- Google Gemini Live API automatic activity detection: https://firebase.google.com/docs/ai-logic/live-api/configuration
- React effect cleanup and race-condition guidance: https://react.dev/reference/react/useEffect
- Playwright navigation and page lifecycle: https://playwright.dev/docs/navigations

## Current implementation notes

This roadmap is a delivery contract, not a claim that all phases are complete. The current first milestone implements browser proxy navigation instead of the old extracted-reader fallthrough, stale browser preview cancellation, cancellable full-document search-reader translation, balanced interpreter VAD/finalization windows, Library account-load isolation, and truthful Language Center FSRS/error-state handling. Subsequent phases still require real-device, real-audio, responsive, source-site, and regression validation. Subsequent phases require separate measured work and regression review.
