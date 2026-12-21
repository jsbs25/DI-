/**
 * Shared guest identity helper with graceful fallback chain:
 * localStorage -> sessionStorage -> in-memory window-scoped ID.
 * Ensures guests in Safari Private Mode or sandboxed iframes always keep a
 * consistent visitor ID between REST requests (x-one-guest-id) and WebSocket (?guestId=).
 */
const GUEST_ID_STORAGE_KEY = 'one_guest_id';
const GUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{15,79}$/;

function generateGuestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {}
  const rand = `${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
  return `g-${Date.now().toString(36)}-${rand}`.slice(0, 64);
}

export function getOrCreateGuestId(): string | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __oneMemoryGuestId?: string };

  try {
    const saved = window.localStorage.getItem(GUEST_ID_STORAGE_KEY);
    if (saved && GUEST_ID_RE.test(saved.trim())) {
      w.__oneMemoryGuestId = saved.trim();
      return saved.trim();
    }
  } catch {}

  try {
    const savedSession = window.sessionStorage.getItem(GUEST_ID_STORAGE_KEY);
    if (savedSession && GUEST_ID_RE.test(savedSession.trim())) {
      w.__oneMemoryGuestId = savedSession.trim();
      return savedSession.trim();
    }
  } catch {}

  if (w.__oneMemoryGuestId && GUEST_ID_RE.test(w.__oneMemoryGuestId)) {
    return w.__oneMemoryGuestId;
  }

  const fresh = generateGuestId();
  w.__oneMemoryGuestId = fresh;
  try {
    window.localStorage.setItem(GUEST_ID_STORAGE_KEY, fresh);
  } catch {}
  try {
    window.sessionStorage.setItem(GUEST_ID_STORAGE_KEY, fresh);
  } catch {}
  return fresh;
}
