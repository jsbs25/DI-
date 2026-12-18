/**
 * ONE 自我开发工厂 (Token Refinery) — Express API Routes (/api/ai/refinery/*)
 *
 * Security:
 *  - CSRF origin verification on all state-mutating endpoints.
 *  - Bounded inputs & parameterized SQLite queries via tokenRefinery.ts.
 *  - Zero third-party provider names or secrets exposed in any response.
 */
import type { Express, Request, Response } from 'express';
import {
  calibrateFreeNodes,
  createPromptDnaRecipe,
  deletePromptDnaRecipe,
  evolveNewPromptDnaFromCorpus,
  exportDistilledCorpusJsonl,
  getRefineryOverview,
  REFINERY_LANES,
  togglePromptDnaRecipe,
  updateRefineryConfig,
  type RefineryLane,
} from './tokenRefinery.ts';

export interface TokenRefineryRouteDeps {
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
}

function isValidLane(val: unknown): val is RefineryLane {
  return typeof val === 'string' && REFINERY_LANES.some((l) => l.id === val);
}

export function mountTokenRefineryRoutes(app: Express, deps: TokenRefineryRouteDeps) {
  const { verifyMutationOrigin } = deps;

  // 1. Live Factory Snapshot (Lanes, Ranked Nodes, Prompt DNA, Recent Runs, Corpus Summary)
  app.get('/api/ai/refinery/overview', (_req, res) => {
    try {
      const overview = getRefineryOverview();
      res.json({ ok: true, overview });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '工厂状态加载失败') });
    }
  });

  // 2. Update Refinery Strategy (smart / max_refine / speed_first) & Auto-Evolution Switches
  app.patch('/api/ai/refinery/config', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const body = req.body || {};
      const config = updateRefineryConfig({
        strategy: body.strategy,
        autoDistillCorpus: typeof body.autoDistillCorpus === 'boolean' ? body.autoDistillCorpus : undefined,
        autoEvolveDna: typeof body.autoEvolveDna === 'boolean' ? body.autoEvolveDna : undefined,
      });
      res.json({ ok: true, config });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '工厂策略更新失败') });
    }
  });

  // 3. Trigger Live Micro-Benchmark Calibration Across All Free Compute Nodes
  app.post('/api/ai/refinery/calibrate', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const calibration = await calibrateFreeNodes();
      const overview = getRefineryOverview();
      res.json({ ok: true, calibration, overview });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '算力节点校准失败') });
    }
  });

  // 4. Create Custom Prompt DNA Training Rule
  app.post('/api/ai/refinery/dna', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const body = req.body || {};
      const lane = body.lane === 'all' || isValidLane(body.lane) ? body.lane : 'all';
      const recipe = createPromptDnaRecipe({
        lane,
        title: String(body.title || ''),
        directive: String(body.directive || ''),
        origin: 'user',
      });
      res.status(201).json({ ok: true, recipe });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || '创建培训规则失败') });
    }
  });

  // 5. Toggle Prompt DNA Rule Enabled / Disabled
  app.patch('/api/ai/refinery/dna/:id', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const id = String(req.params.id || '').trim();
      if (!id) return res.status(400).json({ ok: false, error: '缺少规则编号' });
      const enabled = Boolean(req.body?.enabled);
      const updated = togglePromptDnaRecipe(id, enabled);
      if (!updated) return res.status(404).json({ ok: false, error: '未找到该培训规则' });
      res.json({ ok: true, id, enabled });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '更新规则状态失败') });
    }
  });

  // 6. Delete Prompt DNA Rule
  app.delete('/api/ai/refinery/dna/:id', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const id = String(req.params.id || '').trim();
      if (!id) return res.status(400).json({ ok: false, error: '缺少规则编号' });
      const deleted = deletePromptDnaRecipe(id);
      res.json({ ok: true, deleted });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '删除规则失败') });
    }
  });

  // 7. Auto-Evolve a Brand-New Prompt DNA Rule from High-Score Distilled Corpus
  app.post('/api/ai/refinery/evolve-dna', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const lane = isValidLane(req.body?.lane) ? req.body.lane : undefined;
      const result = await evolveNewPromptDnaFromCorpus(lane);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '自动提炼规则失败') });
    }
  });

  // 8. Export Private Distilled Fine-Tuning Dataset (SFT ChatML or DPO JSONL)
  app.get('/api/ai/refinery/export', (req, res) => {
    try {
      const rawFmt = String(req.query.format || 'sft').toLowerCase();
      const format = rawFmt === 'dpo' ? 'dpo' : rawFmt === 'all' ? 'all' : 'sft';
      const lane = isValidLane(req.query.lane) ? req.query.lane : undefined;
      const exported = exportDistilledCorpusJsonl({ format, lane });

      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('X-Refinery-Line-Count', String(exported.lineCount));
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.content);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '语料导出失败') });
    }
  });
}
