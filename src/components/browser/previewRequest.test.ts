import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchBrowserPreviewHtml } from './previewRequest.ts';

test('browser preview returns a valid HTML response', async () => {
  const controller = new AbortController();
  const fetchStub: typeof fetch = async () =>
    new Response('<!doctype html><html><body>Current page content</body></html>', { status: 200 });
  const html = await fetchBrowserPreviewHtml('https://example.org/', controller.signal, fetchStub);
  assert.match(html ?? '', /Current page content/);
});

test('browser preview returns null for a non-success response', async () => {
  const controller = new AbortController();
  const fetchStub: typeof fetch = async () => new Response('Unavailable', { status: 503 });
  assert.equal(await fetchBrowserPreviewHtml('https://example.org/', controller.signal, fetchStub), null);
});

test('browser preview does not start a request after cancellation', async () => {
  const controller = new AbortController();
  controller.abort();
  let called = false;
  const fetchStub: typeof fetch = async () => {
    called = true;
    return new Response('<html><body>Too late to load this page</body></html>', { status: 200 });
  };
  assert.equal(await fetchBrowserPreviewHtml('https://example.org/', controller.signal, fetchStub), null);
  assert.equal(called, false);
});

test('browser preview discards a response whose body completes after cancellation', async () => {
  const controller = new AbortController();
  let finishText!: (value: string) => void;
  const body = new Promise<string>((resolve) => { finishText = resolve; });
  const fakeResponse = { ok: true, text: () => body } as Response;
  const fetchStub: typeof fetch = async () => fakeResponse;
  const pending = fetchBrowserPreviewHtml('https://example.org/', controller.signal, fetchStub);
  await Promise.resolve();
  controller.abort();
  finishText('<!doctype html><html><body>Stale tab response</body></html>');
  assert.equal(await pending, null);
});
