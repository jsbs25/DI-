import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

// 审查第 5 批③：store.persist 防抖合并验证
// - 高频 persist() 合并成一次写盘，且落盘的是最新数据
// - flushPersist()/persistNow() 立即落盘
// - 进程退出（process.exit）前自动 flush，不丢数据
// - EARTH_ONE_PERSIST_DEBOUNCE_MS=0 时同步直写、写失败同步抛错（旧语义）
// - 落盘后 loadFromDisk 读回一致

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'earthone-persist-debounce-'));
  const dataFile = path.join(tmpRoot, 'server_data.json');
  process.env.EARTH_ONE_DATA_FILE = dataFile;
  process.env.EARTH_ONE_PERSIST_DEBOUNCE_MS = '60';

  const mod = await import(`../server/store.ts?debounce=${Date.now()}`);
  const { store } = mod as any;

  // 统计主数据文件写次数
  const origWrite = fs.writeFileSync.bind(fs);
  let writeCount = 0;
  (fs as any).writeFileSync = (file: any, data: any, opts?: any) => {
    if (String(file) === `${dataFile}.tmp`) writeCount += 1;
    return origWrite(file, data, opts);
  };

  const mkUser = (id: string, name: string) => ({
    id, username: id, displayName: name, email: `${id}@test.local`, avatar: '', bio: '',
    location: { countryCode: 'CN', countryName: 'China', cityName: 'BJ', lat: 0, lng: 0, isPublic: true },
    interests: [], followersCount: 0, followingCount: 0, tipsReceived: 0, isOnline: true,
    verified: false, joinedAt: new Date().toISOString(), linkedIdentities: [],
  });

  try {
    // 1) 高频 persist 合并：20 次调用只写一次盘，且是最新数据
    store.users = [mkUser('u1', 'v0')];
    writeCount = 0;
    for (let i = 1; i <= 20; i++) {
      store.users[0].displayName = `v${i}`;
      store.persist();
    }
    assert.equal(writeCount, 0, 'debounce window: no write yet');
    await sleep(160);
    assert.equal(writeCount, 1, `20 persists coalesced into 1 write (got ${writeCount})`);
    let onDisk = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(onDisk.users[0].displayName, 'v20', 'latest value persisted');
    console.log('[PASS] debounce coalesces 20 persists into 1 write with latest data');

    // 2) flushPersist 立即落盘
    store.users[0].displayName = 'flushed';
    store.persist();
    store.flushPersist();
    onDisk = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(onDisk.users[0].displayName, 'flushed', 'flushPersist writes immediately');
    console.log('[PASS] flushPersist writes immediately');

    // 3) persistNow 同步落盘
    store.users[0].displayName = 'now';
    store.persistNow();
    onDisk = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(onDisk.users[0].displayName, 'now', 'persistNow writes synchronously');
    console.log('[PASS] persistNow writes synchronously');

    // 4) 读回一致：清内存后 loadFromDisk 恢复（用 posts，users 会被既有清洗逻辑过滤非会员）
    store.posts = [{ id: 'p1', authorId: 'u1', content: 'round-trip', createdAt: new Date().toISOString() }];
    store.persistNow();
    store.posts = [];
    const loaded = store.loadFromDisk();
    assert.equal(loaded, true, 'loadFromDisk succeeds');
    assert.equal(store.posts.find((p: any) => p.id === 'p1')?.content, 'round-trip', 'round-trip read consistency');
    console.log('[PASS] loadFromDisk round-trip consistent');

    // 5) debounce=0 同步语义 + 写失败同步抛错
    process.env.EARTH_ONE_PERSIST_DEBOUNCE_MS = '0';
    store.users[0].displayName = 'sync';
    const before = writeCount;
    store.persist();
    assert.equal(writeCount, before + 1, 'debounce=0 writes synchronously');
    (fs as any).writeFileSync = (file: any, data: any, opts?: any) => {
      if (String(file) === `${dataFile}.tmp`) throw new Error('simulated disk failure');
      return origWrite(file, data, opts);
    };
    assert.throws(() => store.persist(), /simulated disk failure/, 'sync mode surfaces write errors');
    (fs as any).writeFileSync = (file: any, data: any, opts?: any) => {
      if (String(file) === `${dataFile}.tmp`) writeCount += 1;
      return origWrite(file, data, opts);
    };
    console.log('[PASS] debounce=0 keeps synchronous semantics and error surfacing');

    // 6) 进程退出前自动 flush（子进程：persist 后不等待直接 exit）
    const childDataFile = path.join(tmpRoot, 'child_server_data.json');
    const childScript = path.join(tmpRoot, 'child_exit_flush.mts');
    fs.writeFileSync(childScript, `
      process.env.EARTH_ONE_DATA_FILE = ${JSON.stringify(childDataFile)};
      process.env.EARTH_ONE_PERSIST_DEBOUNCE_MS = '60000';
      const { store } = await import(${JSON.stringify(path.resolve('server/store.ts'))});
      store.users = [{ id: 'cu1', username: 'cu1', displayName: 'exit-flush', email: 'c@test.local', avatar: '', bio: '', location: { countryCode: 'CN', countryName: 'China', cityName: 'BJ', lat: 0, lng: 0, isPublic: true }, interests: [], followersCount: 0, followingCount: 0, tipsReceived: 0, isOnline: true, verified: false, joinedAt: new Date().toISOString(), linkedIdentities: [] }];
      store.persist();
      process.exit(0);
    `, 'utf8');
    const child = spawn(process.execPath, ['--import', 'tsx', childScript], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
    let childErr = '';
    child.stderr.on('data', (c) => { childErr += c.toString(); });
    const exitCode: number = await new Promise((resolve) => child.on('exit', (code) => resolve(code ?? -1)));
    assert.equal(exitCode, 0, `child exits 0 (stderr: ${childErr.slice(-400)})`);
    const childDisk = JSON.parse(fs.readFileSync(childDataFile, 'utf8'));
    assert.equal(childDisk.users[0]?.displayName, 'exit-flush', 'exit flush persisted pending write');
    console.log('[PASS] process exit flushes pending debounced write (no data loss)');

    console.log('\nAll persist debounce checks passed.');
  } finally {
    (fs as any).writeFileSync = origWrite;
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
