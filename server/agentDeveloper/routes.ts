/**
 * ONE AUTONOMOUS INTELLIGENCE · One Developer 接口（子任务 F）
 *
 * - POST /api/agent-developer/propose   登录后生成本地提案（不写文件）
 * - POST /api/agent-developer/apply     应用提案：confirm:true + Boss（接线方注入 isBoss 时强制）
 * - GET  /api/agent-developer/runs      运行记录列表
 * - GET  /api/agent-developer/runs/:id/report  Markdown 报告（?format=md 返回纯文本）
 * - POST /api/agent-developer/github/pr 四重门：开关 ONE_AGENT_DEVELOPER_GITHUB_WRITE
 *   + Boss + confirm:true + token；只建分支+提交+开 PR，绝不合并/推 main/部署。
 */
import type { Express, Request } from 'express';
import { devService, type DevService } from './devService.ts';
import { createBranchAndPr, isGithubWriteEnabled, type GithubTokenFn } from './githubFlow.ts';

export interface AgentDeveloperRouteDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  isBoss?: (req: Request) => boolean;
  /** 测试注入用；缺省走默认单例 */
  service?: DevService;
  github?: {
    tokenFn?: GithubTokenFn;
    fetchFn?: typeof fetch;
    repo?: string;
  };
}

export function registerAgentDeveloperRoutes(app: Express, deps: AgentDeveloperRouteDeps): void {
  const service = deps.service || devService;

  function requireLogin(req: Request, res: any): { id: string } | null {
    const user = deps.getSessionUser(req);
    if (!user?.id) {
      res.status(401).json({ success: false, error: '请先登录再使用 ONE AI 自主开发。' });
      return null;
    }
    return user;
  }

  function bossFlag(req: Request): boolean {
    return deps.isBoss ? deps.isBoss(req) === true : false;
  }

  app.post('/api/agent-developer/propose', async (req, res) => {
    const user = requireLogin(req, res);
    if (!user) return;
    const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
    if (goal.length < 4) {
      return res.status(400).json({ success: false, error: '请填写清晰的开发目标（至少 4 个字符）。' });
    }
    const files = Array.isArray(req.body?.files) ? req.body.files.map(String).slice(0, 6) : undefined;
    const run = await service.devPropose({ goal, files, userId: user.id });
    return res.json({ success: run.status === 'proposed', run });
  });

  app.post('/api/agent-developer/apply', async (req, res) => {
    const user = requireLogin(req, res);
    if (!user) return;
    if (req.body?.confirm !== true) {
      return res.status(400).json({
        success: false,
        error: '应用提案需要明确确认（confirm 必须为 true），ONE AI 不会擅自改文件。',
        needsConfirm: true,
      });
    }
    if (deps.isBoss && !bossFlag(req)) {
      return res.status(403).json({ success: false, error: '只有 Boss 本人可以批准应用自主开发提案。' });
    }
    const proposalId = typeof req.body?.proposalId === 'string' ? req.body.proposalId.trim() : '';
    if (!proposalId) {
      return res.status(400).json({ success: false, error: '缺少 proposalId。' });
    }
    try {
      const run = await service.devApply(proposalId, {
        userId: user.id,
        runTsc: req.body?.runTsc !== false,
        testScripts: Array.isArray(req.body?.testScripts) ? req.body.testScripts.map(String) : undefined,
      });
      return res.json({ success: run.status === 'applied_verified', run });
    } catch (err: any) {
      return res.status(404).json({ success: false, error: err?.message || '提案不存在。' });
    }
  });

  app.post('/api/agent-developer/apply-repair', async (req, res) => {
    const user = requireLogin(req, res);
    if (!user) return;
    if (req.body?.confirm !== true) {
      return res.status(400).json({
        success: false,
        error: '应用提案需要明确确认（confirm 必须为 true），ONE AI 不会擅自改文件。',
        needsConfirm: true,
      });
    }
    if (deps.isBoss && !bossFlag(req)) {
      return res.status(403).json({ success: false, error: '只有 Boss 本人可以批准应用自主开发提案。' });
    }
    const proposalId = typeof req.body?.proposalId === 'string' ? req.body.proposalId.trim() : '';
    if (!proposalId) {
      return res.status(400).json({ success: false, error: '缺少 proposalId。' });
    }
    try {
      const result = await service.devApplyWithRepair(proposalId, {
        userId: user.id,
        runTsc: req.body?.runTsc !== false,
        testScripts: Array.isArray(req.body?.testScripts) ? req.body.testScripts.map(String) : undefined,
        maxRepairRounds: typeof req.body?.maxRepairRounds === 'number' ? req.body.maxRepairRounds : undefined,
      });
      return res.json({
        success: result.finalRun.status === 'applied_verified',
        run: result.finalRun,
        rounds: result.rounds.map((r) => ({ runId: r.runId, status: r.status })),
        repaired: result.repaired,
      });
    } catch (err: any) {
      return res.status(404).json({ success: false, error: err?.message || '提案不存在。' });
    }
  });

  app.get('/api/agent-developer/runs', (req, res) => {
    const user = requireLogin(req, res);
    if (!user) return;
    return res.json({ success: true, runs: service.listRuns(30) });
  });

  app.get('/api/agent-developer/runs/:id/report', (req, res) => {
    const user = requireLogin(req, res);
    if (!user) return;
    const report = service.devReport(req.params.id);
    if (report === null) {
      return res.status(404).json({ success: false, error: '未找到该运行记录。' });
    }
    if (req.query.format === 'md') {
      res.type('text/markdown; charset=utf-8').send(report);
      return;
    }
    return res.json({ success: true, report });
  });

  app.post('/api/agent-developer/github/pr', async (req, res) => {
    const user = requireLogin(req, res);
    if (!user) return;
    const result = await createBranchAndPr(
      {
        branchName: typeof req.body?.branchName === 'string' ? req.body.branchName : '',
        files: Array.isArray(req.body?.files) ? req.body.files : [],
        title: typeof req.body?.title === 'string' ? req.body.title : '',
        body: typeof req.body?.body === 'string' ? req.body.body : undefined,
      },
      {
        isBoss: deps.isBoss ? bossFlag(req) : false,
        confirm: req.body?.confirm === true,
        tokenFn: deps.github?.tokenFn,
        fetchFn: deps.github?.fetchFn,
        repo: deps.github?.repo,
      }
    );
    if (!result.ok) {
      const status = isGithubWriteEnabled() ? 400 : 403;
      return res.status(status).json({ success: false, error: result.reason });
    }
    return res.json({ success: true, ...result });
  });
}
