let inMemoryAuthToken: string | null = null;

export function setInMemoryAuthToken(token: string | null | undefined): void {
  const clean = typeof token === 'string' ? token.trim() : '';
  inMemoryAuthToken = clean || null;
}

export function getInMemoryAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function clearInMemoryAuthToken(): void {
  inMemoryAuthToken = null;
}

export function getAuthHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (inMemoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }
  return headers;
}
