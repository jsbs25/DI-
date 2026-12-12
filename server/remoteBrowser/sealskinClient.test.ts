import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readSealSkinConfig,
  sealSkinHomeName,
  SealSkinClient,
  type SealSkinConfig,
} from './sealskinClient.ts';

const config: SealSkinConfig = {
  baseUrl: 'https://browser.example.test:8443',
  applicationKey: 'ssk_123456_secret-value',
  timeoutMs: 5000,
};

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('SealSkin configuration is disabled unless URL and a valid application key are present', () => {
  assert.equal(readSealSkinConfig({}), null);
  assert.equal(readSealSkinConfig({
    ONE_SEALSKIN_URL: 'https://browser.example.test:8443',
    ONE_SEALSKIN_APP_KEY: 'not-a-key',
  }), null);
  const parsed = readSealSkinConfig({
    ONE_SEALSKIN_URL: 'https://browser.example.test:8443/',
    ONE_SEALSKIN_APP_KEY: 'ssk_123456_secret-value@browser.example.test:8443',
    ONE_SEALSKIN_BROWSER_APP_ID: 'chromium',
    ONE_SEALSKIN_SESSION_DOMAIN: 'browser.example.test',
    ONE_SEALSKIN_SESSION_ISOLATION: 'true',
  });
  assert.equal(parsed?.baseUrl, 'https://browser.example.test:8443');
  assert.equal(parsed?.applicationKey, 'ssk_123456_secret-value');
  assert.equal(parsed?.browserAppId, 'chromium');
  assert.equal(parsed?.sessionDomain, 'browser.example.test');
  assert.equal(parsed?.sessionIsolation, true);
});

test('One user home names are deterministic, opaque and constrained to SealSkin-safe characters', () => {
  const first = sealSkinHomeName('one-user-123');
  assert.equal(first, sealSkinHomeName('one-user-123'));
  assert.notEqual(first, sealSkinHomeName('one-user-456'));
  assert.match(first, /^one_[a-f0-9]{20}$/);
  assert.ok(!first.includes('one-user-123'));
});

test('opening a URL creates an isolated user home and launches a remote browser session', async () => {
  const calls: Array<{ url: string; method: string; body?: any; authorization?: string }> = [];
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    const method = String(init.method || 'GET');
    let body: any;
    if (typeof init.body === 'string') body = JSON.parse(init.body);
    const headers = new Headers(init.headers);
    calls.push({ url, method, body, authorization: headers.get('authorization') || undefined });

    if (url.endsWith('/companion/api/applications')) {
      return jsonResponse([
        { id: 'firefox-app', name: 'Firefox', url_support: true },
        { id: 'chromium-app', name: 'Chromium', url_support: true },
      ]);
    }
    if (url.endsWith('/companion/api/homedirs') && method === 'GET') return jsonResponse({ home_dirs: [] });
    if (url.endsWith('/companion/api/homedirs') && method === 'POST') return jsonResponse({ success: true });
    if (url.endsWith('/companion/api/sessions')) return jsonResponse([]);
    if (url.endsWith('/companion/api/launch/url')) {
      return jsonResponse({
        session_id: '123e4567-e89b-12d3-a456-426614174000',
        session_url: '/123e4567-e89b-12d3-a456-426614174000/?access_token=one-time',
      });
    }
    return jsonResponse({ detail: `unexpected route ${url}` }, 404);
  };

  const client = new SealSkinClient(config, fetchImpl);
  const result = await client.openForUser('user-123', 'https://8.8.8.8/');

  assert.equal(result.reused, false);
  assert.equal(result.appId, 'chromium-app');
  assert.equal(result.targetUrl, 'https://8.8.8.8/');
  assert.equal(result.viewerUrl, 'https://123e4567-e89b-12d3-a456-426614174000.browser.example.test:8443/123e4567-e89b-12d3-a456-426614174000/?access_token=one-time&embedded=true');

  const launch = calls.find((call) => call.url.endsWith('/companion/api/launch/url'));
  assert.ok(launch);
  assert.equal(launch?.body.application_id, 'chromium-app');
  assert.equal(launch?.body.home_name, sealSkinHomeName('user-123'));
  assert.equal(launch?.body.url, 'https://8.8.8.8/');
  assert.equal(launch?.authorization, 'Bearer ssk_123456_secret-value');
});

test('opening a URL reuses only the current One user browser session', async () => {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  const homeName = sealSkinHomeName('user-123');
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    const method = String(init.method || 'GET');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });

    if (url.endsWith('/companion/api/applications')) {
      return jsonResponse([{ id: 'chromium-app', name: 'Chromium' }]);
    }
    if (url.endsWith('/companion/api/homedirs')) return jsonResponse({ home_dirs: [homeName] });
    if (url.endsWith('/companion/api/sessions')) {
      return jsonResponse([{
        session_id: '123e4567-e89b-12d3-a456-426614174000',
        app_id: 'chromium-app',
        home: homeName,
        session_url: '/123e4567-e89b-12d3-a456-426614174000/?access_token=existing',
        own_origin: true,
        created_at: 100,
      }]);
    }
    if (url.endsWith('/companion/api/sessions/123e4567-e89b-12d3-a456-426614174000/open_url')) {
      return jsonResponse({ success: true });
    }
    return jsonResponse({ detail: `unexpected route ${url}` }, 404);
  };

  const client = new SealSkinClient(config, fetchImpl);
  const result = await client.openForUser('user-123', 'https://8.8.8.8/path');

  assert.equal(result.reused, true);
  assert.equal(result.viewerUrl.includes('access_token=existing'), true);
  assert.equal(new URL(result.viewerUrl).hostname, '123e4567-e89b-12d3-a456-426614174000.browser.example.test');
  assert.equal(result.targetUrl, 'https://8.8.8.8/path');
  const navigation = calls.find((call) => call.url.endsWith('/open_url'));
  assert.equal(navigation?.method, 'POST');
  assert.deepEqual(navigation?.body, { url: 'https://8.8.8.8/path' });
  assert.equal(calls.some((call) => call.url.endsWith('/companion/api/launch/url')), false);
});

test('stopping a session refuses a session owned by another One user', async () => {
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/companion/api/applications')) {
      return jsonResponse([{ id: 'chromium-app', name: 'Chromium' }]);
    }
    if (url.endsWith('/companion/api/sessions')) {
      return jsonResponse([{
        session_id: '123e4567-e89b-12d3-a456-426614174000',
        app_id: 'chromium-app',
        home: sealSkinHomeName('someone-else'),
        session_url: '/123e4567-e89b-12d3-a456-426614174000/?access_token=secret',
      }]);
    }
    return jsonResponse({ detail: `unexpected route ${url}` }, 404);
  };
  const client = new SealSkinClient(config, fetchImpl);
  await assert.rejects(
    () => client.stopForUser('user-123', '123e4567-e89b-12d3-a456-426614174000'),
    /Browser session not found/,
  );
});

test('revalidates One authorization inside the per-user browser lock', async () => {
  let calls = 0;
  const client = new SealSkinClient(config, async () => {
    calls += 1;
    return jsonResponse({});
  });
  await assert.rejects(
    () => client.openForUser('one-user-1', 'https://example.com', () => false),
    /login session expired/i,
  );
  assert.equal(calls, 0);
});

test('logout cleanup stops every remote session owned by the One user', async () => {
  const homeName = sealSkinHomeName('user-logout');
  const deleted: string[] = [];
  const client = new SealSkinClient(config, async (input, init = {}) => {
    const url = String(input);
    const method = init.method || 'GET';
    if (url.endsWith('/companion/api/applications')) {
      return jsonResponse([{ id: 'chromium-app', name: 'Chromium', url_support: true }]);
    }
    if (url.endsWith('/companion/api/sessions') && method === 'GET') {
      return jsonResponse([
        {
          session_id: '123e4567-e89b-12d3-a456-426614174000',
          app_id: 'chromium-app',
          home: homeName,
          session_url: '/123e4567-e89b-12d3-a456-426614174000/?access_token=secret',
          own_origin: true,
        },
      ]);
    }
    if (url.endsWith('/companion/api/sessions/123e4567-e89b-12d3-a456-426614174000') && method === 'DELETE') {
      deleted.push(url);
      return new Response(null, { status: 204 });
    }
    return jsonResponse({ detail: `unexpected route ${url}` }, 404);
  });
  await client.stopAllForUser('user-logout');
  assert.equal(deleted.length, 1);
});
