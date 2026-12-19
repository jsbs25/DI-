import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import express from 'express';
import { UnifiedCoreStore } from './store.ts';
import { registerUnifiedCoreRoutes } from './routes.ts';
import { parseSafePublicUrlSync } from '../urlSafety.ts';

interface MockUser {
  id: string;
  memberNumber: string;
  displayName: string;
}

const USER_001: MockUser = { id: 'user_00001', memberNumber: '00001', displayName: '001' };
const USER_002: MockUser = { id: 'user_00002', memberNumber: '00002', displayName: '002' };
const USER_003: MockUser = { id: 'user_00003', memberNumber: '00003', displayName: 'Member 003' };

function createTestHarness() {
  const tmpFile = path.join(os.tmpdir(), `one_unified_v3_test_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
  const coreStore = new UnifiedCoreStore(tmpFile);

  const mockBooks: any[] = [
    {
      id: 'pub_book_1',
      title: 'Al-Muqaddimah Public Classic',
      author: 'Ibn Khaldun',
      description: 'Public historical sociology classic',
      category: 'History',
      language: 'Arabic',
    },
    {
      id: 'priv_001_book',
      title: 'Private 001 Research Manuscript',
      author: '001',
      description: 'Confidential 001 notes on Jordanian Arabic',
      origin: 'user_upload',
      ownerId: USER_001.id,
      uploadedByUserId: USER_001.id,
    },
  ];
  const mockShelf: Array<{ userId: string; bookId: string; status: string }> = [];
  const mockMessages = [
    {
      id: 'm_couple_1',
      conversationId: 'conv_001_002',
      senderId: USER_001.id,
      content: 'Secret couple dinner plan at Amman',
      timestamp: new Date().toISOString(),
    },
    {
      id: 'm_member_3',
      conversationId: 'conv_003_public',
      senderId: USER_003.id,
      content: 'Member 003 study note about Amman',
      timestamp: new Date().toISOString(),
    },
  ];

  const mockStore = {
    books: mockBooks,
    bookAnnotations: [
      {
        id: 'ann_001',
        userId: USER_001.id,
        bookId: 'priv_001_book',
        selectedText: 'Amman dialect morphology',
        note: 'Only visible to 001',
        createdAt: new Date().toISOString(),
      },
    ],
    messages: mockMessages,
    addBook(book: any) {
      mockBooks.unshift(book);
      return book;
    },
    addToBookShelf(userId: string, bookId: string, status: string) {
      mockShelf.push({ userId, bookId, status });
      return { userId, bookId, status };
    },
    getConversationsForUser(userId: string) {
      if (userId === USER_001.id || userId === USER_002.id) {
        return [{ id: 'conv_001_002', name: 'Couple Direct' }];
      }
      return [{ id: 'conv_003_public', name: 'Member 003 Room' }];
    },
  };

  const app = express();
  app.use(express.json());
  registerUnifiedCoreRoutes(app, {
    store: mockStore,
    coreStore,
    getSessionUser: (req) => {
      const token = req.headers['x-test-user'];
      if (token === '001') return USER_001;
      if (token === '002') return USER_002;
      if (token === '003') return USER_003;
      return undefined;
    },
    verifyMutationOrigin: () => true,
  });

  const server = http.createServer(app);
  return {
    server,
    coreStore,
    mockBooks,
    mockShelf,
    tmpFile,
    async start(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const addr = server.address() as { port: number };
      return `http://127.0.0.1:${addr.port}`;
    },
    async close() {
      await coreStore.flush();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      try { fs.unlinkSync(tmpFile); } catch {}
    },
  };
}

test('001/002 & per-user privacy isolation across Personal OS, Knowledge Links, Private Books, and Messages', async () => {
  const h = createTestHarness();
  const base = await h.start();
  try {
    // Guest cannot access private Personal OS endpoints
    const guestTasks = await fetch(`${base}/api/unified/personal-os/tasks`);
    assert.equal(guestTasks.status, 401);

    // 001 creates a private task
    const create001 = await fetch(`${base}/api/unified/personal-os/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': '001' },
      body: JSON.stringify({ title: 'Amman private itinerary for 001' }),
    });
    assert.equal(create001.status, 201);
    const task001 = (await create001.json()).task;

    // 002 and 003 must NOT see 001's personal task
    const tasks002 = await (await fetch(`${base}/api/unified/personal-os/tasks`, { headers: { 'x-test-user': '002' } })).json();
    assert.equal(tasks002.tasks.length, 0);

    // 002 cannot delete 001's task
    const delBy002 = await fetch(`${base}/api/unified/personal-os/tasks/${task001.id}`, {
      method: 'DELETE',
      headers: { 'x-test-user': '002' },
    });
    assert.equal(delBy002.status, 404);

    // Unified Search for "Amman":
    // - 003 MUST NOT see 001/002 couple messages, 001 private books, 001 annotations, or 001 tasks
    const search003 = await (
      await fetch(`${base}/api/unified/search?q=Amman`, { headers: { 'x-test-user': '003' } })
    ).json();
    assert.equal(search003.success, true);
    assert.ok(search003.results.every((r: any) => !String(r.snippet || '').includes('Secret couple')));
    assert.ok(search003.results.every((r: any) => !String(r.title || '').includes('001')));
    assert.ok(search003.results.some((r: any) => String(r.snippet || '').includes('Member 003')));

    // - Guest MUST NOT see private books, annotations, or messages
    const searchGuest = await (await fetch(`${base}/api/unified/search?q=Private`)).json();
    assert.equal(searchGuest.results.length, 0);

    // - 001 sees their own task, annotation, and couple conversation hit
    const search001 = await (
      await fetch(`${base}/api/unified/search?q=Amman`, { headers: { 'x-test-user': '001' } })
    ).json();
    assert.ok(search001.results.some((r: any) => r.type === 'task' && r.title.includes('001')));
    assert.ok(search001.results.some((r: any) => r.type === 'annotation'));
    assert.ok(search001.results.some((r: any) => r.type === 'message' && String(r.snippet).includes('Secret couple')));
  } finally {
    await h.close();
  }
});

test('Unified Search caching returns warm cache hits with real elapsedMs', async () => {
  const h = createTestHarness();
  const base = await h.start();
  try {
    const first = await (await fetch(`${base}/api/unified/search?q=Muqaddimah`)).json();
    assert.equal(first.cached, false);
    assert.equal(first.results.length, 1);
    assert.ok(typeof first.elapsedMs === 'number' && first.elapsedMs >= 0);

    const second = await (await fetch(`${base}/api/unified/search?q=Muqaddimah`)).json();
    assert.equal(second.cached, true);
    assert.equal(second.results.length, 1);
    assert.ok(second.elapsedMs <= first.elapsedMs + 5);
  } finally {
    await h.close();
  }
});

test('Research Save-to-Library creates private user-scoped book + Knowledge Link invisible to other users', async () => {
  const h = createTestHarness();
  const base = await h.start();
  try {
    const savedRep = h.coreStore.saveResearchReport(USER_001.id, {
      query: 'Levantine Arabic roots',
      title: 'Levantine Arabic Root Study',
      summary: 'Comparison of MSA and Jordanian verb forms.',
      keyFindings: ['B-prefix marks present tense in Levantine.'],
      sections: [{ heading: 'Morphology', content: 'Detailed analysis of بكتب vs أكتب.' }],
      sources: [
        {
          title: 'Arabic Linguistics Reference',
          url: 'https://example.org/arabic',
          snippet: 'Verified linguistics reference',
          domain: 'example.org',
          verified: true,
        },
      ],
    });

    const saveRes = await fetch(`${base}/api/unified/research/reports/${savedRep.id}/save-to-library`, {
      method: 'POST',
      headers: { 'x-test-user': '001' },
    });
    assert.equal(saveRes.status, 200);
    const payload = await saveRes.json();
    assert.equal(payload.success, true);
    assert.ok(payload.bookId);
    assert.equal(payload.link.sourceType, 'research');
    assert.equal(payload.link.targetType, 'book');

    // Book is strictly owned by 001
    const createdBook = h.mockBooks.find((b) => b.id === payload.bookId);
    assert.equal(createdBook.ownerId, USER_001.id);
    assert.equal(createdBook.uploadedByUserId, USER_001.id);
    assert.equal(h.mockShelf.some((s) => s.userId === USER_001.id && s.bookId === payload.bookId), true);

    // 002 cannot see 001's saved research book or knowledge link
    const search002 = await (
      await fetch(`${base}/api/unified/search?q=Levantine`, { headers: { 'x-test-user': '002' } })
    ).json();
    assert.equal(search002.results.length, 0);

    const links002 = await (
      await fetch(`${base}/api/unified/knowledge-links`, { headers: { 'x-test-user': '002' } })
    ).json();
    assert.equal(links002.links.length, 0);
  } finally {
    await h.close();
  }
});

test('Research URL extractor blocks private/loopback/metadata addresses', async () => {
  const h = createTestHarness();
  const base = await h.start();
  try {
    for (const unsafeUrl of [
      'http://127.0.0.1:3000/api/unified/context',
      'http://localhost:3000/',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/admin',
      'file:///etc/passwd',
    ]) {
      assert.equal(parseSafePublicUrlSync(unsafeUrl), null);
      const res = await fetch(`${base}/api/unified/research/extract-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: unsafeUrl }),
      });
      assert.equal(res.status, 400);
    }
  } finally {
    await h.close();
  }
});

test('AI Task Lifecycle, Authorized Consent, and Media State persist cleanly per user', async () => {
  const h = createTestHarness();
  const base = await h.start();
  try {
    // AI Task lifecycle distinguishes failed vs succeeded
    const failRes = await fetch(`${base}/api/unified/ai/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': '001' },
      body: JSON.stringify({
        goal: 'Fetch broken feed',
        model: 'gemini-helium',
        status: 'failed',
        error: 'Upstream timeout',
        steps: [{ id: 's1', label: 'Fetch URL', status: 'failed', detail: 'Timeout' }],
      }),
    });
    assert.equal(failRes.status, 200);
    const failedTask = (await failRes.json()).task;
    assert.equal(failedTask.status, 'failed');
    assert.equal(failedTask.error, 'Upstream timeout');

    // Authorized consent update
    const consentRes = await fetch(`${base}/api/unified/consent`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-user': '001' },
      body: JSON.stringify({ sharePersonalOsWithAi: true, shareLibraryWithLanguage: false }),
    });
    assert.equal(consentRes.status, 200);
    const consent = (await consentRes.json()).consent;
    assert.equal(consent.sharePersonalOsWithAi, true);
    assert.equal(consent.shareLibraryWithLanguage, false);

    // Media playback state persistence
    const mediaRes = await fetch(`${base}/api/unified/media/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': '001' },
      body: JSON.stringify({
        kind: 'music',
        itemId: 'trk_42',
        title: 'Fairuz Morning',
        positionSec: 94,
        durationSec: 240,
        subtitleLang: 'ar',
      }),
    });
    assert.equal(mediaRes.status, 200);
    const ctx001 = await (await fetch(`${base}/api/unified/context`, { headers: { 'x-test-user': '001' } })).json();
    assert.equal(ctx001.context.mediaState.itemId, 'trk_42');
    assert.equal(ctx001.context.mediaState.positionSec, 94);
    assert.equal(ctx001.context.activeAiTask.status, 'failed');
  } finally {
    await h.close();
  }
});
