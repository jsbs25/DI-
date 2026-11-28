/**
 * ONE AUTONOMOUS INTELLIGENCE · Developer 多轮自愈验收。
 * 运行：npx tsx scripts/test_oai_dev_repair.ts
 *
 * 1) 首轮验证失败回滚 → 失败信息喂回模型 → 修复轮验证通过（repaired=true）；
 * 2) 验证永远失败 → 修复轮次有界耗尽（首轮+2 修复），最终 rolled_back，不带病保留；
 * 3) 首轮即通过 → 不触发修复（模型只调 1 次）。
 * stub 引擎+stub 模型+临时 DB，绝不真调模型、付费 0。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oai-dev-repair-'));
const devDbPath = path.join(tmpDir, 'one_ai.db');
process.env.EARTH_ONE_AI_DB_FILE = devDbPath;

let failures = 0;
let total = 0;
function check(label: string, ok: boolean, detail = '') {
  total += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const { createDevService } = await import('../server/agentDeveloper/devService.ts');

function makeStubEngine(calls: string[]) {
  let snapSeq = 0;
  return {
    scanRepository: () => ({
      generatedAt: '',
      totalFiles: 3,
      totalLines: 30,
      byArea: { src: { files: 1, lines: 10 }, server: { files: 1, lines: 10 }, scripts: { files: 1, lines: 10 }, root: { files: 0, lines: 0 } },
      largestFiles: [],
      apiRoutes: [],
      testScripts: [],
      allFiles: [],
    }),
    searchCodeInRepo: () => [],
    readRepoFileSlice: () => ({ ok: false, error: 'stub' }),
    validateAndPreviewOperations: (ops: any[]) => ({
      ok: true,
      operations: ops.map((o) => ({ ...o, diffPreview: 'stub diff', additions: 1, deletions: 0 })),
    }),
    createSnapshotForOperations: () => {
      snapSeq += 1;
      calls.push(`snapshot:${snapSeq}`);
      return { snapshotId: `snap_repair_${snapSeq}`, runId: null, userId: 'u', summary: '', files: [], status: 'active', createdAt: '', restoredAt: null };
    },
    applyValidatedOperations: () => {
      calls.push('apply');
    },
    rollbackSnapshot: (id: string) => {
      calls.push(`rollback:${id}`);
      return { ok: true, restoredFiles: ['scripts/x.ts'] };
    },
    runVerificationSuite: async () => ({ passed: true, checks: [], ranAt: new Date().toISOString() }),
  } as any;
}

const passVerify = async () => ({
  passed: true,
  checks: [{ name: 'stub tsc', command: 'tsc --noEmit', ok: true, exitCode: 0, durationMs: 1, output: '0 errors' }],
  ranAt: new Date().toISOString(),
});
const failVerify = async () => ({
  passed: false,
  checks: [
    {
      name: 'stub tsc',
      command: 'tsc --noEmit',
      ok: false,
      exitCode: 2,
      durationMs: 1,
      output: 'error TS2304: Cannot find name',
      diagnostics: [{ file: 'scripts/x.ts', line: 3, col: 5, code: 'TS2304', message: "Cannot find name 'foo'." }],
    },
  ],
  ranAt: new Date().toISOString(),
});

function makeModel(prompts: string[]) {
  return async (prompt: string) => {
    prompts.push(prompt);
    return JSON.stringify({
      diagnosis: '夹具诊断',
      plan: ['新建夹具文件'],
      operations: [{ path: 'scripts/test_oai_fixture.ts', action: 'create', content: 'export const y = 2;\n', rationale: '夹具' }],
    });
  };
}

// 1) 首轮失败 → 修复轮成功
{
  const calls: string[] = [];
  const prompts: string[] = [];
  let verifyCalls = 0;
  const svc = createDevService({
    dbPath: devDbPath,
    engine: makeStubEngine(calls),
    verificationFn: async () => {
      verifyCalls += 1;
      return verifyCalls === 1 ? failVerify() : passVerify();
    },
  });
  const modelFn = makeModel(prompts);
  const prop = await svc.devPropose({ goal: '新增夹具模块自愈测试', userId: 'boss1', modelFn });
  const result = await svc.devApplyWithRepair(prop.runId, { userId: 'boss1', modelFn });
  check('自愈：最终 applied_verified', result.finalRun.status === 'applied_verified', result.finalRun.status);
  check('自愈：共 2 轮（首轮+1 修复）', result.rounds.length === 2, String(result.rounds.length));
  check('自愈：首轮 rolled_back、修复轮成功', result.rounds[0].status === 'rolled_back' && result.rounds[1].status === 'applied_verified');
  check('自愈：repaired=true', result.repaired === true);
  check('自愈：首轮失败已回滚', calls.some((c) => c.startsWith('rollback:')), calls.join(','));
  check('自愈：每轮独立快照', calls.filter((c) => c.startsWith('snapshot:')).length === 2, calls.join(','));
  check(
    '自愈：修复提示词含失败诊断',
    prompts.length === 2 && prompts[1].includes('自愈修复第 1 轮') && prompts[1].includes('TS2304'),
    `prompts=${prompts.length}`
  );
  svc.close();
}

// 2) 永远失败 → 轮次有界耗尽
{
  const calls: string[] = [];
  const prompts: string[] = [];
  const svc = createDevService({
    dbPath: devDbPath,
    engine: makeStubEngine(calls),
    verificationFn: failVerify,
  });
  const modelFn = makeModel(prompts);
  const prop = await svc.devPropose({ goal: '新增夹具模块耗尽测试', userId: 'boss1', modelFn });
  const result = await svc.devApplyWithRepair(prop.runId, { userId: 'boss1', modelFn, maxRepairRounds: 2 });
  check('耗尽：最终 rolled_back', result.finalRun.status === 'rolled_back', result.finalRun.status);
  check('耗尽：共 3 轮（首轮+2 修复）', result.rounds.length === 3, String(result.rounds.length));
  check('耗尽：repaired=false', result.repaired === false);
  check('耗尽：每轮都回滚不带病保留', calls.filter((c) => c.startsWith('rollback:')).length === 3, calls.join(','));
  svc.close();
}

// 3) 首轮即通过 → 不触发修复
{
  const calls: string[] = [];
  const prompts: string[] = [];
  const svc = createDevService({
    dbPath: devDbPath,
    engine: makeStubEngine(calls),
    verificationFn: passVerify,
  });
  const modelFn = makeModel(prompts);
  const prop = await svc.devPropose({ goal: '新增夹具模块直通测试', userId: 'boss1', modelFn });
  const result = await svc.devApplyWithRepair(prop.runId, { userId: 'boss1', modelFn });
  check('直通：applied_verified 且只 1 轮', result.finalRun.status === 'applied_verified' && result.rounds.length === 1);
  check('直通：模型只调 1 次（无修复提案）', prompts.length === 1, String(prompts.length));
  check('直通：无回滚', !calls.some((c) => c.startsWith('rollback:')));
  svc.close();
}

console.log(`\n结果：${total - failures}/${total} 通过`);
if (failures > 0) process.exit(1);
