# ONE Library — Private Book Ownership & Offline Upload Recovery

Date: 2026-12-13

## Ownership contract

- Local uploads use a deterministic account namespace in addition to the file hash.
- The same bytes imported by two accounts receive distinct book IDs and distinct PDF/EPUB vault paths.
- The upload endpoint accepts an optional `expectedOwnerId`; when supplied, the server rejects the request if the active session has changed.
- `preserve_distinct` retries reuse an exact same-file identity but do not merge different editions merely because title/author match.
- Existing public catalog ingestion remains on its existing path.

## Offline import recovery

- If a signed-in user's upload fails, the book metadata and original binary remain in IndexedDB.
- A pending upload record is written to a separate IndexedDB object store and scoped to its owner ID.
- When the same account comes online (or reopens the Library), ONE retries the upload.
- The queue entry is removed only after the server returns the exact expected private book ID.
- If the active account differs, the server rejects the retry and the local queue remains untouched.
- Guest imports remain local-only and are never queued for authenticated cloud sync.
- Deliberate "import as copy" operations remain local-only when the server is unavailable; they are not silently merged into an existing cloud title.

## Browser-local metadata isolation

- Custom collections and shelf fallback metadata use account-scoped localStorage keys.
- Offline reader annotations use the book owner's namespace; public books retain a shared namespace.
- Account switching reloads the matching private collections and fallback metadata.
- Library data fetching is rebound to the active account ID to prevent stale closures from loading another account's local imports.

## Verification

The Library regression suites check deterministic owner-scoped IDs and pending-queue owner filtering. Existing EPUB/PDF import, reader core, AI-reading, language bridge, and data-preservation checks remain in place.
