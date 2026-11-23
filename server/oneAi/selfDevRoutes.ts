import express from 'express';
import type { User } from '../../src/types/index.ts';
import { oneAiDb } from './db.ts';
import { selfDevDb, type SelfDevFileOperation } from './selfDevDb.ts';
import {
  applyRunAndVerify,
  getSelfDevRepoLinks,
  hasAnyCodingModelReady,
  readRepoFileSlice,
  rollbackSnapshot,
  runSelfAudit,
  runVerificationSuite,
  scanRepository,
  searchCodeInRepo,
  startSelfDevRun,
  validateAndPreviewOperations,
} from './selfDevEngine.ts';

export function createSelfDevRouter() {
  const router = express.Router();

  router.get('/overview', (req, res) => {
    const repoMap = scanRepository();
    const runs = selfDevDb.listRuns(25);
    const snapshots = selfDevDb.listSnapshots(25);
    const backlog = selfDevDb.listBacklog(40);
    const modifiedFiles = Array.from(
      new Set(
        runs
          .filter((r) => r.status === 'applied_verified')
          .flatMap((r) => r.operations.map((o) => o.path))
      )
    );

    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host');
    const currentAppUrl = process.env.APP_URL && !/MY_APP_URL/i.test(process.env.APP_URL)
      ? process.env.APP_URL.replace(/\/$/, '')
      : host
        ? `${proto}://${host}`.replace(/\/$/, '')
        : 'http://localhost:3000';

    res.json({
      success: true,
      codingModelReady: hasAnyCodingModelReady(),
      repoSummary: {
        totalFiles: repoMap.totalFiles,
        totalLines: repoMap.totalLines,
        byArea: repoMap.byArea,
        largestFiles: repoMap.largestFiles.slice(0, 8),
        apiRoutesCount: repoMap.apiRoutes.length,
        testScripts: repoMap.testScripts,
      },
      runs,
      snapshots,
      backlog,
      repoLinks: {
        ...getSelfDevRepoLinks(modifiedFiles),
        currentAppUrl,
      },
    });
  });

  router.post('/audit', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    try {
      const audit = await runSelfAudit();
      oneAiDb.recordAdminAudit(admin.id, 'self_dev_audit', 'repository', {
        totalFiles: audit.repoMap.totalFiles,
        tscOk: audit.verification.passed,
        proposalsCount: audit.proposals.length,
      });
      res.json({
        success: true,
        repoSummary: {
          totalFiles: audit.repoMap.totalFiles,
          totalLines: audit.repoMap.totalLines,
          byArea: audit.repoMap.byArea,
          largestFiles: audit.repoMap.largestFiles,
          apiRoutes: audit.repoMap.apiRoutes,
          testScripts: audit.repoMap.testScripts,
        },
        verification: audit.verification,
        proposals: audit.proposals,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || '自检执行失败' });
    }
  });

  router.get('/files/tree', (_req, res) => {
    const repoMap = scanRepository();
    res.json({
      success: true,
      totalFiles: repoMap.totalFiles,
      totalLines: repoMap.totalLines,
      files: repoMap.allFiles,
      apiRoutes: repoMap.apiRoutes,
      testScripts: repoMap.testScripts,
    });
  });

  router.get('/files/read', (req, res) => {
    const relPath = typeof req.query.path === 'string' ? req.query.path : '';
    const startLine = Number(req.query.startLine || 1);
    const endLine = Number(req.query.endLine || 240);
    const slice = readRepoFileSlice(relPath, startLine, endLine);
    if (!slice.ok) {
      return res.status(400).json({ success: false, error: slice.error });
    }
    res.json({ success: true, ...slice });
  });

  router.post('/files/search', (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const pathPrefix = typeof req.body?.pathPrefix === 'string' ? req.body.pathPrefix.trim() : undefined;
    if (!query) {
      return res.status(400).json({ success: false, error: '检索关键词不能为空。' });
    }
    const matches = searchCodeInRepo(query, {
      pathPrefix,
      maxMatches: Number(req.body?.maxMatches || 40),
      caseSensitive: Boolean(req.body?.caseSensitive),
    });
    res.json({ success: true, matches });
  });

  router.post('/verify', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const runTsc = req.body?.runTsc !== false;
    const runBuild = Boolean(req.body?.runBuild);
    const testScripts = Array.isArray(req.body?.testScripts)
      ? req.body.testScripts.map(String)
      : [];
    try {
      const verification = await runVerificationSuite({ runTsc, runBuild, testScripts });
      oneAiDb.recordAdminAudit(admin.id, 'self_dev_verify', 'workspace', {
        passed: verification.passed,
        checks: verification.checks.map((c) => ({ command: c.command, ok: c.ok })),
      });
      res.json({ success: true, verification });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || '验证命令运行失败' });
    }
  });

  router.get('/runs', (_req, res) => {
    res.json({ success: true, runs: selfDevDb.listRuns(30) });
  });

  router.get('/runs/:runId', (req, res) => {
    const run = selfDevDb.getRun(req.params.runId);
    if (!run) {
      return res.status(404).json({ success: false, error: '未找到该自主开发任务记录。' });
    }
    res.json({
      success: true,
      run,
      repoLinks: getSelfDevRepoLinks(run.operations.map((o) => o.path)),
    });
  });

  router.post('/runs', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
    if (!goal || goal.length < 4) {
      return res.status(400).json({ success: false, error: '请填写清晰的开发或优化目标（至少 4 个字符）。' });
    }
    const mode = req.body?.mode === 'autonomous' ? 'autonomous' : 'plan';
    const targetFiles = Array.isArray(req.body?.targetFiles)
      ? req.body.targetFiles.map(String)
      : undefined;
    const testScripts = Array.isArray(req.body?.testScripts)
      ? req.body.testScripts.map(String)
      : undefined;

    const run = startSelfDevRun({
      userId: admin.id,
      goal,
      mode,
      targetFiles,
      runTsc: req.body?.runTsc !== false,
      runBuild: Boolean(req.body?.runBuild),
      testScripts,
      autoRepair: req.body?.autoRepair !== false,
      autoRollbackOnFail: req.body?.autoRollbackOnFail !== false,
      proposalId: typeof req.body?.proposalId === 'string' ? req.body.proposalId : undefined,
    });

    oneAiDb.recordAdminAudit(admin.id, 'self_dev_start_run', run.runId, {
      mode,
      goal: goal.slice(0, 120),
    });

    res.status(202).json({ success: true, run });
  });

  router.post('/runs/:runId/apply', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const existing = selfDevDb.getRun(req.params.runId);
    if (!existing) {
      return res.status(404).json({ success: false, error: '自主开发任务不存在。' });
    }
    if (existing.operations.length === 0) {
      return res.status(400).json({ success: false, error: '该任务没有可应用的文件改动。' });
    }
    if (existing.status === 'running') {
      return res.status(409).json({ success: false, error: '任务仍在执行推理中，请稍候。' });
    }

    try {
      const updated = await applyRunAndVerify({
        run: existing,
        operations: existing.operations,
        adminUserId: admin.id,
        runTsc: req.body?.runTsc !== false,
        runBuild: Boolean(req.body?.runBuild),
        testScripts: Array.isArray(req.body?.testScripts) ? req.body.testScripts.map(String) : undefined,
        autoRepair: req.body?.autoRepair !== false,
        autoRollbackOnFail: req.body?.autoRollbackOnFail !== false,
      });
      res.json({
        success: updated.status === 'applied_verified',
        run: updated,
        repoLinks: getSelfDevRepoLinks(updated.operations.map((o) => o.path)),
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || '应用补丁失败' });
    }
  });

  router.post('/patch/apply', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const goal = typeof req.body?.goal === 'string' && req.body.goal.trim() ? req.body.goal.trim() : '受控补丁应用';
    const rawOps = Array.isArray(req.body?.operations) ? (req.body.operations as SelfDevFileOperation[]) : [];
    const validated = validateAndPreviewOperations(rawOps);
    if (!validated.ok) {
      return res.status(400).json({ success: false, error: validated.error });
    }

    const now = new Date().toISOString();
    const runId = `sdev_manual_${Date.now().toString(36)}`;
    const run = {
      runId,
      userId: admin.id,
      goal,
      mode: 'autonomous' as const,
      status: 'running' as const,
      providerUsed: 'direct-patch',
      diagnosis: '管理员直接提交的结构化多文件补丁',
      plan: validated.operations.map((o) => `${o.action} ${o.path}`),
      inspectedFiles: validated.operations.map((o) => o.path),
      operations: validated.operations,
      steps: [
        {
          id: `step_manual_${Date.now()}`,
          phase: 'patch' as const,
          label: `已校验 ${validated.operations.length} 个文件补丁`,
          status: 'completed' as const,
          timestamp: now,
        },
      ],
      verification: null,
      repairAttempts: 0,
      snapshotId: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };
    selfDevDb.upsertRun(run);

    const updated = await applyRunAndVerify({
      run,
      operations: validated.operations,
      adminUserId: admin.id,
      runTsc: req.body?.runTsc !== false,
      runBuild: Boolean(req.body?.runBuild),
      testScripts: Array.isArray(req.body?.testScripts) ? req.body.testScripts.map(String) : undefined,
      autoRepair: Boolean(req.body?.autoRepair),
      autoRollbackOnFail: req.body?.autoRollbackOnFail !== false,
    });

    res.json({
      success: updated.status === 'applied_verified',
      run: updated,
      repoLinks: getSelfDevRepoLinks(updated.operations.map((o) => o.path)),
    });
  });

  router.get('/snapshots', (_req, res) => {
    res.json({ success: true, snapshots: selfDevDb.listSnapshots(30) });
  });

  router.post('/snapshots/:snapshotId/rollback', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const rb = rollbackSnapshot(req.params.snapshotId, admin.id);
    if (!rb.ok) {
      return res.status(400).json({ success: false, error: rb.error });
    }
    const verifyAfter = req.body?.verifyAfter === false
      ? null
      : await runVerificationSuite({ runTsc: true, runBuild: false });
    res.json({
      success: true,
      snapshot: rb.snapshot,
      restoredFiles: rb.restoredFiles,
      verification: verifyAfter,
    });
  });

  router.patch('/backlog/:proposalId', (req, res) => {
    const status = String(req.body?.status || '').trim();
    if (!['open', 'in_progress', 'completed', 'dismissed'].includes(status)) {
      return res.status(400).json({ success: false, error: '无效的演进提案状态。' });
    }
    selfDevDb.updateBacklogStatus(req.params.proposalId, status as any);
    res.json({ success: true, backlog: selfDevDb.listBacklog(40) });
  });

  return router;
}
