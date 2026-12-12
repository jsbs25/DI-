import assert from 'node:assert/strict';
import {
  flushPendingProgressSync,
  queuePendingProgressSync,
} from '../src/utils/readerPreferences.ts';

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
  clear() { this.values.clear(); }
}

const storage = new MemoryStorage();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });

const endpoint = '/api/library/books/book-1/reading-progress';
const oldTime = '2026-12-12T10:00:00.000Z';
const newTime = '2026-12-12T10:01:00.000Z';

function item(clientUpdatedAt: string, progress: number) {
  return {
    bookId: 'book-1',
    kind: 'book' as const,
    endpoint,
    body: { progress },
    clientUpdatedAt,
  };
}

async function main() {
  const originalFetch = globalThis.fetch;
  try {
    console.log('ONE Library offline progress sync tests\n');

    // Session cookies must accompany queued retries, just as they do on the
    // foreground progress-save request.
    storage.clear();
    queuePendingProgressSync(item(oldTime, 25));
    let requestInit: RequestInit | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestInit = init;
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;
    assert.equal(await flushPendingProgressSync(), 1);
    assert.equal(requestInit?.credentials, 'include');
    console.log('  ✓ queued retries include session credentials');

    // A newer progress item can be written while an older request is in flight.
    // Completing the older request must not erase that newer item.
    storage.clear();
    queuePendingProgressSync(item(oldTime, 25));
    let requestCount = 0;
    let secondRequestBody: Record<string, unknown> | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestCount += 1;
      if (requestCount === 1) {
        queuePendingProgressSync(item(newTime, 40));
      } else {
        secondRequestBody = JSON.parse(String(init?.body));
      }
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    assert.equal(await flushPendingProgressSync(), 0, 'stale in-flight item must not count as syncing newer progress');
    assert.equal(await flushPendingProgressSync(), 1, 'newer queued progress remains available for retry');
    assert.equal(secondRequestBody?.clientUpdatedAt, newTime);
    assert.equal(secondRequestBody?.progress, 40);
    console.log('  ✓ an in-flight retry cannot overwrite a newer reading position');
    console.log('\n2 passed, 0 failed');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
