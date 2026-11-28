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

export function ensureAiMemoryToken(): Promise<string> {
  const cached = getCachedAiMemoryToken();
  if (cached) return Promise.resolve(cached);
  if (memoryTokenFetchPromise) return memoryTokenFetchPromise;
  memoryTokenFetchPromise = (async () => {
    try {
      const res = await fetch('/api/ai/memory-identity', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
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
