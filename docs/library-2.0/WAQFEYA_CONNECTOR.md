# ONE Library — Waqfeya Unified Search Connector

Date: 2026-12-13

## Behaviour

- Waqfeya is included in the same federated search used by the ONE Library catalogue.
- Search reads only the provider's public search-result HTML and extracts a minimal record: provider book ID, title, and official detail URL.
- Duplicate records are collapsed by provider book ID.
- The detail-page PDF link, book text, author inference, and download endpoints are deliberately not extracted by this connector.

## Rights and availability

- Search metadata is classified as `UNKNOWN`.
- `canImport` is always false for this connector.
- `getAvailability`, `getFullText`, and `getDownloadLinks` return unsupported until item-level rights and authorized access can be confirmed.
- Users open the official Waqfeya page to inspect availability and provider terms.

This keeps discovery integrated without converting a public catalogue listing into an assumed licence to copy or redistribute a book.
