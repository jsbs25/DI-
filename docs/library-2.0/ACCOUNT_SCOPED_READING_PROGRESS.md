# ONE Library — Account-Scoped Local Reading Progress

Date: 2026-12-13

## Contract

- Library-local reading history is stored under an account-specific localStorage key.
- Library reads (continue-reading hero, history, and initial restore position) query the active account namespace only.
- New progress records carry their account ID; legacy consumers can still use the original shared key when they do not provide an account.
- Pending progress sync keys include the account ID, so two accounts may safely have the same book ID on one browser.
- The online retry listener is rebound to the active account and only sends pending requests belonging to that account.
- Legacy unowned progress queue entries are not sent while a signed-in account is active; this prevents an old device session from writing progress into the wrong user's server shelf.

## Compatibility

- Server-side shelf progress remains the authoritative cross-device state.
- No database or server_data migration is performed.
- Existing legacy localStorage keys remain untouched and are still available to legacy callers.
