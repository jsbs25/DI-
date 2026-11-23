import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

async function getAvailablePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to reserve a local port.');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

async function main() {
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-selfdev-test-'));
  const dataFile = path.join(testDir, 'server_data.json');
  const selfDevDbFile = path.join(testDir, 'self_dev.db');

  // Isolate module-level storage paths before dynamic imports
  process.env.EARTH_ONE_DATA_DIR = testDir;
  process.env.EARTH_ONE_DATA_FILE = dataFile;
  process.env.EARTH_ONE_SELF_DEV_DB_FILE = selfDevDbFile;
  process.env.EARTH_ONE_SKIP_OLLAMA_DETECTION = 'true';

  const {
    validateRepoPath,
    scanRepository,
    searchCodeInRepo,
    readRepoFileSlice,
    computeUnifiedDiff,
    validateAndPreviewOperations,
    createSnapshotForOperations,
    applyValidatedOperations,
    rollbackSnapshot,
    getSelfDevRepoLinks,
  } = await import('../server/oneAi/selfDevEngine.ts');

  const { SelfDevDatabase } = await import('../server/oneAi/selfDevDb.ts');

  let passed = 0;
  function check(cond: unknown, label: string) {
    assert.ok(cond, label);
    passed += 1;
  }

  const fixtureRelPath = 'scripts/test_selfdev_tmp_fixture.ts';
  const fixtureAbsPath = path.join(process.cwd(), fixtureRelPath);

  try {
    // 1. Sandbox path validation rules
    check(!validateRepoPath('.env', 'read').ok, 'Blocks reading .env');
    check(validateRepoPath('.env.example', 'read').ok, 'Allows reading .env.example');
    check(!validateRepoPath('../package.json', 'read').ok, 'Blocks parent directory traversal');
    check(!validateRepoPath('node_modules/react/index.js', 'read').ok, 'Blocks node_modules');
    check(!validateRepoPath('server_data/self_dev.db', 'read').ok, 'Blocks server_data');
    check(!validateRepoPath('.git/config', 'read').ok, 'Blocks .git');
    check(!validateRepoPath('server/oneAi/quotaAndSecurity.ts', 'write').ok, 'Protects quotaAndSecurity.ts from AI write');
    check(!validateRepoPath('server/oneAi/selfDevEngine.ts', 'write').ok, 'Protects selfDevEngine.ts from AI write');
    check(!validateRepoPath('scripts/payload.exe', 'write').ok, 'Blocks non-code extensions on write');
    check(validateRepoPath('src/components/ai/AIHub.tsx', 'read').ok, 'Allows reading src files');
    check(validateRepoPath('src/components/ai/AIHub.tsx', 'write').ok, 'Allows validating src writes');

    // 2. Real repository inspection tools
    const repoMap = scanRepository();
    check(repoMap.totalFiles >= 30 && repoMap.totalLines >= 1000, 'scanRepository indexes real project files and lines');
    check(repoMap.apiRoutes.some((r) => r.path.includes('/api/')), 'scanRepository extracts real API routes');
    check(repoMap.testScripts.some((s) => s.includes('scripts/test_')), 'scanRepository detects test scripts');

    const slice = readRepoFileSlice('package.json', 1, 30);
    check(slice.ok && Boolean(slice.numberedContent?.includes('1:')), 'readRepoFileSlice returns numbered source lines');

    const grepHits = searchCodeInRepo('validateRepoPath', { pathPrefix: 'server/oneAi/' });
    check(grepHits.length >= 1, 'searchCodeInRepo locates symbols across codebase');

    const diffRes = computeUnifiedDiff('demo.ts', 'const a = 1;\nconst b = 2;', 'const a = 1;\nconst b = 3;\nconst c = 4;');
    check(diffRes.additions === 2 && diffRes.deletions === 1 && diffRes.diff.includes('+ const b = 3;'), 'computeUnifiedDiff computes accurate additions/deletions');

    const links = getSelfDevRepoLinks(['src/components/ai/SelfDevStudio.tsx']);
    check(
      links.repoHome === 'https://github.com/jsbs25/DI-' &&
      links.modifiedBlobUrls[0]?.blobUrl === 'https://github.com/jsbs25/DI-/blob/main/src/components/ai/SelfDevStudio.tsx',
      'getSelfDevRepoLinks builds exact GitHub repository and blob URLs'
    );

    // 3. Atomic patch validation, snapshot, apply, and rollback (create -> rollback delete)
    const createPreview = validateAndPreviewOperations([
      {
        path: fixtureRelPath,
        action: 'create',
        rationale: 'Temporary regression fixture',
        content: 'export const selfDevFixtureVersion = 1;\nexport const status = "init";\n',
      },
    ]);
    check(createPreview.ok, 'validateAndPreviewOperations accepts valid create op');
    if (createPreview.ok) {
      const snap1 = createSnapshotForOperations('test_admin', null, 'Create temp fixture', createPreview.operations);
      applyValidatedOperations(createPreview.operations, snap1);
      check(fs.existsSync(fixtureAbsPath), 'applyValidatedOperations writes created fixture to disk');
      const rb1 = rollbackSnapshot(snap1.snapshotId, 'test_admin');
      check(rb1.ok && !fs.existsSync(fixtureAbsPath), 'rollbackSnapshot deletes newly created fixture when existedBefore=false');
    }

    // 4. Atomic patch + rollback on existing file (modify -> rollback restore original)
    const originalBody = 'export const alpha = 10;\nexport const beta = 20;\n';
    fs.writeFileSync(fixtureAbsPath, originalBody, 'utf8');
    const badReplace = validateAndPreviewOperations([
      {
        path: fixtureRelPath,
        action: 'replace',
        searchBlock: 'export const missing = 999;',
        replaceBlock: 'export const missing = 0;',
      },
    ]);
    check(!badReplace.ok, 'validateAndPreviewOperations rejects non-matching searchBlock');

    const replacePreview = validateAndPreviewOperations([
      {
        path: fixtureRelPath,
        action: 'replace',
        rationale: 'Update beta value',
        searchBlock: 'export const beta = 20;',
        replaceBlock: 'export const beta = 42;',
      },
    ]);
    check(replacePreview.ok, 'validateAndPreviewOperations validates exact replace op');
    if (replacePreview.ok) {
      const snap2 = createSnapshotForOperations('test_admin', null, 'Modify temp fixture', replacePreview.operations);
      applyValidatedOperations(replacePreview.operations, snap2);
      check(fs.readFileSync(fixtureAbsPath, 'utf8').includes('beta = 42'), 'applyValidatedOperations modifies target block');
      const rb2 = rollbackSnapshot(snap2.snapshotId, 'test_admin');
      check(rb2.ok && fs.readFileSync(fixtureAbsPath, 'utf8') === originalBody, 'rollbackSnapshot restores exact original content');
    }

    // 5. Isolated SQLite SelfDevDatabase CRUD
    const customDb = new SelfDevDatabase(path.join(testDir, 'unit_crud.db'));
    const now = new Date().toISOString();
    customDb.upsertRun({
      runId: 'run_unit_1',
      userId: 'admin_1',
      goal: 'Unit test run',
      mode: 'plan',
      status: 'proposed',
      providerUsed: 'gemini',
      diagnosis: 'Unit diagnosis',
      plan: ['Step 1'],
      inspectedFiles: ['package.json'],
      operations: [],
      steps: [],
      verification: null,
      repairAttempts: 0,
      snapshotId: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    });
    check(customDb.getRun('run_unit_1')?.goal === 'Unit test run', 'SelfDevDatabase persists and reads runs');
    customDb.replaceOpenAuditBacklog([
      {
        proposalId: 'prop_unit_1',
        title: 'Improve coverage',
        category: 'testing',
        severity: 'medium',
        evidence: 'unit test',
        targetFiles: ['scripts/test_ai_self_dev.ts'],
        suggestedGoal: 'Add regression assertions',
        status: 'open',
        createdAt: now,
        updatedAt: now,
      },
    ]);
    check(customDb.listBacklog(10).length === 1, 'SelfDevDatabase stores audit backlog');
    customDb.updateBacklogStatus('prop_unit_1', 'completed');
    check(customDb.listBacklog(10)[0]?.status === 'completed', 'SelfDevDatabase updates backlog status');

    // 6. Isolated HTTP RBAC enforcement on /api/admin/ai/self-dev/*
    const port = await getAvailablePort();
    const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(port),
        EARTH_ONE_DATA_DIR: testDir,
        EARTH_ONE_DATA_FILE: dataFile,
        EARTH_ONE_SELF_DEV_DB_FILE: selfDevDbFile,
        EARTH_ONE_SKIP_BOOK_HARVEST: 'true',
        EARTH_ONE_SKIP_OLLAMA_DETECTION: 'true',
        GEMINI_API_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let childLogs = '';
    child.stdout?.on('data', (d) => { childLogs = (childLogs + d.toString()).slice(-8000); });
    child.stderr?.on('data', (d) => { childLogs = (childLogs + d.toString()).slice(-8000); });

    try {
      let ready = false;
      for (let i = 0; i < 60; i++) {
        if (child.exitCode !== null) {
          throw new Error(`Isolated server exited unexpectedly:\n${childLogs}`);
        }
        try {
          const r = await fetch(`http://127.0.0.1:${port}/api/ai/models`, { signal: AbortSignal.timeout(2000) });
          if (r.ok) {
            ready = true;
            break;
          }
        } catch {
          await sleep(250);
        }
      }
      check(ready, 'Isolated server started cleanly');

      const unauthOverview = await fetch(`http://127.0.0.1:${port}/api/admin/ai/self-dev/overview`, {
        signal: AbortSignal.timeout(3000),
      });
      check(unauthOverview.status === 401, 'Unauthenticated GET /api/admin/ai/self-dev/overview returns 401');

      const unauthAudit = await fetch(`http://127.0.0.1:${port}/api/admin/ai/self-dev/audit`, {
        method: 'POST',
        signal: AbortSignal.timeout(3000),
      });
      check(unauthAudit.status === 401, 'Unauthenticated POST /api/admin/ai/self-dev/audit returns 401');
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        await Promise.race([exited, sleep(3000)]);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      }
    }

    console.log(`AI Self-Dev regression: ${passed} passed, 0 failed.`);
  } finally {
    if (fs.existsSync(fixtureAbsPath)) {
      fs.unlinkSync(fixtureAbsPath);
    }
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('AI Self-Dev regression failed:', err);
  process.exitCode = 1;
});
