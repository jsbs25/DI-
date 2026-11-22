import express from 'express';
import type { User } from '../../src/types/index.ts';
import { requireAdminMiddleware, isSelfDevAllowed } from './quotaAndSecurity.ts';
import { selfDevDb } from './selfDevDb.ts';
import {
  getSelfDevOverview,
  getSelfDevTrainingStatus,
  listRepoTree,
  readRepoFile,
  rollbackSnapshot,
  runSelfDevTask,
  runSelfDevTrainingStep,
  runValidationGates,
  searchRepoCode,
  startSelfDevAutoTrainingLoop,
  validateRepoPath,
} from './selfDevEngine.ts';

export function createOneAiSelfDevRouter(resolveSessionUser: (req: express.Request) => User | undefined) {
  const router = express.Router();

  router.use((req, res, next) => {
    const admin = requireAdminMiddleware(resolveSessionUser, req, res);
    if (!admin) return;
    if (!isSelfDevAllowed(admin)) {
      res.status(403).json({ success: false, error: '权限不足：该功能仅指定管理员账号可用。' });
      return;
    }
    (req as any).__oneAiAdmin = admin;
    next();
  });

  router.get('/overview', (_req, res) => {
    res.json({ success: true, ...getSelfDevOverview() });
  });

  router.get('/tree', (req, res) => {
    const limit = Math.max(1, Math.min(2000, Number(req.query.limit) || 500));
    res.json({ success: true, files: listRepoTree(limit) });
  });

  router.get('/file', (req, res) => {
    const p = String(req.query.path || '');
    const result = readRepoFile(p, Math.max(200, Math.min(40000, Number(req.query.maxChars) || 12000)));
    if (!result.ok) return res.status(400).json({ success: false, error: result.error });
    res.json({ success: true, ...result });
  });

  router.get('/search', (req, res) => {
    const q = String(req.query.q || '');
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    res.json({ success: true, results: searchRepoCode(q, limit) });
  });

  router.post('/validate', (_req, res) => {
    const validation = runValidationGates();
    res.json({ success: true, validation });
  });

  router.post('/tasks', async (req, res) => {
    const admin = (req as any).__oneAiAdmin as User;
    const goal = String(req.body?.goal || '').trim();
    if (!goal) return res.status(400).json({ success: false, error: 'goal is required' });
    const focusFiles = Array.isArray(req.body?.focusFiles) ? req.body.focusFiles.map((x: any) => String(x)) : [];
    const mode = req.body?.mode === 'apply' ? 'apply' : 'plan_only';
    const autoRollbackOnFail = req.body?.autoRollbackOnFail !== false;
    const allowSensitive = req.body?.allowSensitive === true;
    const result = await runSelfDevTask({ req, user: admin, goal, focusFiles, mode, allowSensitive, autoRollbackOnFail });
    res.json({ success: result.task.status === 'completed', task: result.task, previews: result.previews, validation: result.validation });
  });

  router.get('/tasks', (req, res) => {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    res.json({ success: true, tasks: selfDevDb.listTasks(limit) });
  });

  router.get('/tasks/:id', (req, res) => {
    const task = selfDevDb.getTask(String(req.params.id));
    if (!task) return res.status(404).json({ success: false, error: 'Task not found' });
    res.json({ success: true, task });
  });

  router.get('/snapshots', (req, res) => {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    res.json({ success: true, snapshots: selfDevDb.listSnapshots(limit) });
  });

  router.post('/snapshots/:id/rollback', (req, res) => {
    try {
      const snap = rollbackSnapshot(String(req.params.id));
      res.json({ success: true, snapshot: snap });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Rollback failed' });
    }
  });

  router.get('/todos', (_req, res) => {
    res.json({ success: true, todos: selfDevDb.listTodos(100) });
  });

  router.post('/todos', (req, res) => {
    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ success: false, error: 'title is required' });
    const todo = selfDevDb.upsertTodo({
      id: req.body?.id ? String(req.body.id) : undefined,
      title,
      detail: String(req.body?.detail || ''),
      filePath: req.body?.filePath ? String(req.body.filePath) : null,
      status: req.body?.status === 'done' ? 'done' : 'open',
      source: String(req.body?.source || 'manual'),
    });
    res.json({ success: true, todo });
  });

  router.delete('/todos/:id', (req, res) => {
    selfDevDb.deleteTodo(String(req.params.id));
    res.json({ success: true });
  });

  router.get('/training', (_req, res) => {
    res.json({ success: true, training: selfDevDb.listTraining(200), status: getSelfDevTrainingStatus() });
  });

  router.post('/training', (req, res) => {
    const title = String(req.body?.title || '').trim();
    const content = String(req.body?.content || '').trim();
    if (!title || !content) return res.status(400).json({ success: false, error: 'title and content are required' });
    const kindRaw = String(req.body?.kind || 'instruction');
    const kind = ['instruction', 'example', 'feedback', 'rule'].includes(kindRaw) ? kindRaw as any : 'instruction';
    const item = selfDevDb.upsertTraining({
      id: req.body?.id ? String(req.body.id) : undefined,
      kind,
      title,
      content,
      tags: Array.isArray(req.body?.tags) ? req.body.tags.map((t: any) => String(t)) : [],
      enabled: req.body?.enabled !== false,
    });
    res.json({ success: true, item });
  });

  router.delete('/training/:id', (req, res) => {
    selfDevDb.deleteTraining(String(req.params.id));
    res.json({ success: true });
  });

  router.post('/training/run', async (req, res) => {
    const trigger = req.body?.trigger === 'auto' ? 'auto' : 'manual';
    const result = await runSelfDevTrainingStep({ trigger });
    res.json({ ...result, status: getSelfDevTrainingStatus() });
  });

  router.get('/training/status', (_req, res) => {
    res.json({ success: true, status: getSelfDevTrainingStatus() });
  });

  router.post('/training/settings', (req, res) => {
    const settings = selfDevDb.setAutoTrainSettings({
      enabled: req.body?.enabled,
      intervalMinutes: req.body?.intervalMinutes,
      maxStepsPerDay: req.body?.maxStepsPerDay,
    });
    startSelfDevAutoTrainingLoop();
    res.json({ success: true, status: getSelfDevTrainingStatus(), settings });
  });

  return router;
}
