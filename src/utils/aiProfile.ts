const PROFILE_STORAGE_KEY = 'earth-one-ai-profile:v1';
const MEMORY_TOKEN_STORAGE_KEY = 'earth-one-ai-memory-token:v1';

export function getAiProfileKey(): string {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return 'default';
  }
  try {
    let existing = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!existing) {
      const rand = Math.random().toString(36).slice(2, 10);
      existing = `eo_${Date.now().toString(36)}_${rand}`;
      localStorage.setItem(PROFILE_STORAGE_KEY, existing);
    }
    return existing;
  } catch {
    return 'default';
  }
}

/**
 * 语义记忆身份令牌（服务端签发、签名校验）：前端此前从不调用签发接口，
 * 语义记忆开关因此一直不敢开（匿名会落共享 guest 串记忆）。
 * 这里把令牌接好：首次调用向 /api/ai/memory-identity 领取并存 localStorage 复用；
 * 开关关时服务端忽略该令牌（行为不变），开关开时匿名记忆以此令牌身份为准，不再串话。
 */
let memoryTokenFetchPromise: Promise<string> | null = null;

export function getCachedAiMemoryToken(): string {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return '';
  try {
    return (localStorage.getItem(MEMORY_TOKEN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

/** 旧口径匿名编号（与服务端旧路径同口径）：anon_<cleanedProfileKey> */
function legacyAnonIdFromProfileKey(): string {
  const clean = getAiProfileKey().trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  if (!clean || clean === 'default' || clean === 'guest') return '';
  return clean.startsWith('anon_') ? clean : `anon_${clean}`;
}

/** 解令牌 payload 里的 uid（只读，验签在服务端）；解不出返回 '' */
function memoryTokenUid(token: string): string {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== 'v1') return '';
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(b64));
    return typeof payload?.uid === 'string' ? payload.uid : '';
  } catch {
    return '';
  }
}

export function ensureAiMemoryToken(): Promise<string> {
  const cached = getCachedAiMemoryToken();
  if (cached) {
    // 开关关时领的随机 uid 令牌与旧编号不一致 → 丢弃重领，认领旧记忆空间
    const legacyId = legacyAnonIdFromProfileKey();
    if (!legacyId || memoryTokenUid(cached) === legacyId) return Promise.resolve(cached);
    try {
      localStorage.removeItem(MEMORY_TOKEN_STORAGE_KEY);
    } catch {}
  }
  if (memoryTokenFetchPromise) return memoryTokenFetchPromise;
  memoryTokenFetchPromise = (async () => {
    try {
      const res = await fetch('/api/ai/memory-identity', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileKey: getAiProfileKey() }),
      });
      const data: any = await res.json().catch(() => ({}));
      const token = typeof data?.memoryToken === 'string' ? data.memoryToken.trim() : '';
      if (token) {
        try {
          localStorage.setItem(MEMORY_TOKEN_STORAGE_KEY, token);
        } catch {}
        return token;
      }
    } catch {
      // 领取失败不阻塞对话：下次连接再试
    } finally {
      memoryTokenFetchPromise = null;
    }
    return '';
  })();
  return memoryTokenFetchPromise;
}

/**
 * 给 HTTP 文字聊天等请求带上记忆令牌头（x-memory-token，服务端 extractMemoryToken 优先读头）。
 * 没有缓存令牌时先触发领取、本次不带（下次请求生效）；语义开关关时服务端忽略该头，行为不变。
 */
export function aiMemoryTokenHeaders(): Record<string, string> {
  const token = getCachedAiMemoryToken();
  if (!token) {
    void ensureAiMemoryToken();
    return {};
  }
  return { 'x-memory-token': token };
}

/** 给语音 WS 地址带上已缓存的记忆令牌（没有就先触发领取，下次连接生效）。 */
export function appendAiMemoryTokenParam(url: string): string {
  const token = getCachedAiMemoryToken();
  if (!token) {
    void ensureAiMemoryToken();
    return url;
  }
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}memoryToken=${encodeURIComponent(token)}`;
}
