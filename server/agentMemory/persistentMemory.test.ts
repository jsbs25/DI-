import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { closeRuntimeDb } from '../agentRuntime/runtimeDb.ts';
import {
  createPersistentFact,
  deletePersistentFact,
  listPersistentFacts,
  queryPersistentFacts,
  updatePersistentFact,
} from './persistentMemory.ts';

test('M4 Persistent Memory enforces guest block, strict user isolation, recall attribution, edit, and permanent deletion', async () => {
  const tmpFile = path.join(os.tmpdir(), `one_persistent_mem_${Date.now()}.db`);
  process.env.EARTH_ONE_AI_DB_FILE = tmpFile;
  process.env.ONE_MEMORY_DISABLE_LOCAL_EMBED = '1';
  closeRuntimeDb();

  try {
    // 1. Guest user is forbidden from storing long-term memory
    const guestRes = await createPersistentFact({
      userId: 'guesttemp:12345',
      content: 'Guest secret preference',
      skipVector: true,
    });
    assert.equal(guestRes.ok, false);
    assert.equal(guestRes.error, 'guest_memory_forbidden');

    // 2. Store facts for user_alpha and user_beta
    const f1 = await createPersistentFact({
      userId: 'user_alpha',
      content: '偏好瑞士极简声学设计风格，拒绝圆球渐变',
      category: 'preference',
      source: 'conversation_01',
      skipVector: true,
    });
    assert.equal(f1.ok, true);
    assert.ok(f1.fact?.id);

    const f2 = await createPersistentFact({
      userId: 'user_beta',
      content: '用户B的私有财务预算为五十万元',
      category: 'project',
      source: 'private_note',
      skipVector: true,
    });
    assert.equal(f2.ok, true);

    // 3. Cross-user isolation: user_alpha never recalls user_beta's facts
    const betaLeak = await queryPersistentFacts({
      userId: 'user_alpha',
      query: '私有财务预算',
      skipVector: true,
    });
    assert.equal(betaLeak.length, 0);

    // 4. Recall returns source attribution and timestamp
    const recall = await queryPersistentFacts({
      userId: 'user_alpha',
      query: '瑞士极简声学',
      skipVector: true,
    });
    assert.equal(recall.length, 1);
    assert.equal(recall[0].fact.source, 'conversation_01');
    assert.ok(recall[0].fact.createdAt > 0);

    // 5. Inline edit updates searchable text
    const edited = await updatePersistentFact({
      userId: 'user_alpha',
      factId: f1.fact!.id,
      content: '偏好莱卡机械刻度与黑白极简排版',
      skipVector: true,
    });
    assert.equal(edited.ok, true);
    const recallEdited = await queryPersistentFacts({
      userId: 'user_alpha',
      query: '莱卡机械刻度',
      skipVector: true,
    });
    assert.equal(recallEdited.length, 1);

    // 6. Hard delete guarantees non-recallable
    const del = deletePersistentFact('user_alpha', f1.fact!.id);
    assert.equal(del.deleted, true);
    const afterDel = await queryPersistentFacts({
      userId: 'user_alpha',
      query: '莱卡机械刻度',
      skipVector: true,
    });
    assert.equal(afterDel.length, 0);
    assert.equal(listPersistentFacts('user_alpha').length, 0);
  } finally {
    closeRuntimeDb();
    try { fs.unlinkSync(tmpFile); } catch {}
    delete process.env.EARTH_ONE_AI_DB_FILE;
    delete process.env.ONE_MEMORY_DISABLE_LOCAL_EMBED;
  }
});
