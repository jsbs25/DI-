/**
 * ONE 自主智能体执行核心 · 里程碑④ 结果验证（ResultVerifier）
 *
 * 两层验证（架构模块 8）：
 * 1. 确定性检查（默认，每任务都跑，随执行引擎开关走，零模型成本）：
 *    按 ToolDef.verify 规则检查——文件类查文件存在且非空、搜索类查结果条数>0 且带来源、
 *    发送类查确认记录；无规则的工具默认"ok:true 即通过"。
 * 2. 模型自检（仅深度任务，开关 ONE_AI_VERIFIER）：一次便宜调用，
 *    输入=目标+各步结果摘要，输出结构化判定 {achieved, gaps}，
 *    经路由按 taskType 选端点（与执行天然错开），temperature 0.1。
 *    失败 → 交 errorRecovery 返工 1 轮（agentExecutor 执行）。
 *
 * 落点：验证结论存 agent_task_sessions.result_json（{verified, checks, gaps, modelCheck}）；
 * 最终回复必须引用证据（来源链接/文件路径/执行记录），无证据的结论降级为"未确认"
 * 表述——该要求经 buildEvidencePromptSection 写进执行引擎收尾提示词。
 *
 * 定版不动：ONE AI 自称（自检提示词不出现其他模型名）、免费额度（自检只对深度任务、
 * 计入任务预算）、诚实不编造（验证不过绝不谎报完成）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { oneAiRouter } from '../oneAi/router.ts';
import type { UnifiedMessage, UserTier } from '../oneAi/types.ts';
import { extractJsonObjectFromText } from './unifiedAiCore.ts';
import type { ToolDef } from './toolRegistry.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';
import { guardFactReply } from './factGate.ts';

/** 开关：2026-11-28 起默认开（见 oneAiSwitches.ts），环境变量 =0 可关。开 → 深度任务加模型自检层；关 → 只剩确定性检查（随引擎走）。 */
export function isVerifierEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AI_VERIFIER');
}

export interface StepCheck {
  step: number;
  tool: string;
  pass: boolean;
  evidence: string;
}

export interface ModelSelfCheck {
  achieved: boolean;
  gaps: string[];
  endpointId: string | null;
}

export interface VerifyConclusion {
  verified: boolean;
  checks: StepCheck[];
  gaps: string[];
  modelCheck: ModelSelfCheck | null;
}

export interface VerifyContext {
  /** create_file 磁盘核对用（与 toolExecutor 同口径推导工作区目录） */
  authUserId?: string;
  urlProfileKey?: string;
}

function hasNonEmptyString(v: unknown): boolean {
  return typeof v === 'string' && v.trim().length > 0;
}

/** 与 toolExecutor.create_file 相同的工作区目录推导（只读核对用） */
export function resolveAiFileScopeId(ctx: VerifyContext): string {
  if (ctx.authUserId) {
    return `user_${ctx.authUserId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
  }
  const ck = String(ctx.urlProfileKey || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
  return ck.length >= 8 ? (ck.startsWith('anon_') ? ck : `anon_${ck}`) : '';
}

/** 文件存在且非空（确定性检查：create_file 专用；查不到目录时返回 null 表示无法核对） */
export function checkCreatedFileOnDisk(
  fileName: string,
  ctx: VerifyContext
): { exists: boolean; size: number } | null {
  const scopeId = resolveAiFileScopeId(ctx);
  const safeName = path.basename(String(fileName || ''));
  if (!scopeId || !safeName) return null;
  try {
    const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    const target = path.resolve(dir, safeName);
    if (!target.startsWith(dir)) return { exists: false, size: 0 };
    const stat = fs.statSync(target);
    return { exists: stat.isFile(), size: stat.size };
  } catch {
    return { exists: false, size: 0 };
  }
}

/**
 * 单步确定性检查：ToolDef.verify 优先，其次按工具名内置规则，再无规则默认 ok 即过。
 * 客户端下发动作（dispatched）通过但证据标明"未回读确认"，不谎称已确认。
 */
export function verifyToolResult(
  def: ToolDef | undefined,
  result: Record<string, unknown>,
  ctx: VerifyContext = {}
): { pass: boolean; evidence: string } {
  const toolName = def?.name || '';
  const ok = result?.ok === true;

  if (def?.verify) {
    try {
      const out = def.verify(result || {});
      if (typeof out === 'boolean') {
        return { pass: out, evidence: out ? '工具自带规则核对通过' : '工具自带规则核对未通过' };
      }
      return { pass: out.pass === true, evidence: String(out.evidence || (out.pass ? '工具自带规则核对通过' : '工具自带规则核对未通过')) };
    } catch {
      return { pass: false, evidence: '工具自带核对规则执行出错' };
    }
  }

  if (!ok) return { pass: false, evidence: '工具返回未成功' };

  switch (toolName) {
    case 'create_file': {
      const fileName = hasNonEmptyString(result.fileName) ? String(result.fileName) : '';
      const downloadUrl = hasNonEmptyString(result.downloadUrl) ? String(result.downloadUrl) : '';
      if (!fileName && !downloadUrl) {
        return { pass: false, evidence: '工具称成功但没有文件名/下载地址，文件未确认' };
      }
      const disk = fileName ? checkCreatedFileOnDisk(fileName, ctx) : null;
      if (disk && (!disk.exists || disk.size <= 0)) {
        return { pass: false, evidence: `文件 ${fileName} 在工作区不存在或为空` };
      }
      return {
        pass: true,
        evidence: disk ? `文件 ${fileName} 已存在（${disk.size} 字节）` : `文件 ${fileName || downloadUrl} 已创建（未做磁盘核对）`,
      };
    }
    case 'web_research': {
      const results = Array.isArray(result.results) ? (result.results as Array<Record<string, unknown>>) : [];
      const withUrl = results.filter((r) => hasNonEmptyString(r?.url)).length;
      if (withUrl > 0) return { pass: true, evidence: `查到 ${withUrl} 条带链接的来源` };
      if (hasNonEmptyString(result.pageText)) return { pass: true, evidence: '已打开页面并读到正文' };
      return { pass: false, evidence: '搜索结果为空，没有来源可引用' };
    }
    case 'lookup_live_knowledge':
      return hasNonEmptyString(result.answer)
        ? { pass: true, evidence: '实时知识有实质答案' }
        : { pass: false, evidence: '实时知识答案为空' };
    case 'generate_image_file':
    case 'set_companion_avatar': {
      // 生图必须有真实文件/地址才算完成（按 create_file 同口径做磁盘核对）
      const fileName = hasNonEmptyString(result.fileName) ? String(result.fileName) : '';
      const downloadUrl = hasNonEmptyString(result.downloadUrl) ? String(result.downloadUrl) : '';
      const avatarUrl = hasNonEmptyString(result.avatarUrl) ? String(result.avatarUrl) : '';
      if (!fileName && !downloadUrl && !avatarUrl) {
        return { pass: false, evidence: '工具称生图成功但没有文件/图片地址，图片未确认' };
      }
      const disk = fileName ? checkCreatedFileOnDisk(fileName, ctx) : null;
      if (disk && (!disk.exists || disk.size <= 0)) {
        return { pass: false, evidence: `图片文件 ${fileName} 在工作区不存在或为空` };
      }
      return {
        pass: true,
        evidence: disk ? `图片 ${fileName} 已存在（${disk.size} 字节）` : `图片 ${fileName || downloadUrl || avatarUrl} 已生成（未做磁盘核对）`,
      };
    }
    case 'get_weather': {
      // 天气必须真有数值温度才算查到（结构化结果，无温度=没查到，不许模型凭感觉报温度）
      if (typeof result.temperatureC === 'number') {
        const loc = hasNonEmptyString(result.location) ? String(result.location) : '当地';
        return { pass: true, evidence: `${loc} 天气有真实数值（${result.temperatureC}°C）` };
      }
      return { pass: false, evidence: '天气结果没有温度数值，未确认' };
    }
    case 'search_movies': {
      const movies = Array.isArray(result.movies) ? result.movies : [];
      return movies.length > 0
        ? { pass: true, evidence: `影视目录命中 ${movies.length} 部` }
        : { pass: false, evidence: '影视目录没有命中' };
    }
    case 'send_to_partner':
      // handler 的 ok 来自传话通道真实送达结果（sendPartnerDelivery），即确认记录
      return { pass: true, evidence: '传话通道已确认送达' };
    case 'recall_or_save_memory':
      if (result.saved === true) return { pass: true, evidence: '记忆已保存' };
      return { pass: true, evidence: Array.isArray(result.memories) && result.memories.length > 0 ? `召回 ${result.memories.length} 条记忆` : '无匹配记忆（属实）' };
    case 'workspace_files': {
      // 里程碑⑤：write 按 create_file 同口径做磁盘核对；delete 核对文件确已不存在；list/read 以 ok 为准
      const action = String(result.action || '');
      if (action === 'write') {
        const fileName = hasNonEmptyString(result.fileName) ? String(result.fileName) : '';
        if (!fileName) return { pass: false, evidence: '工具称写入成功但没有文件名，文件未确认' };
        const disk = checkCreatedFileOnDisk(fileName, ctx);
        if (disk && (!disk.exists || disk.size <= 0)) {
          return { pass: false, evidence: `文件 ${fileName} 在工作区不存在或为空` };
        }
        return { pass: true, evidence: disk ? `文件 ${fileName} 已存在（${disk.size} 字节）` : `文件 ${fileName} 已写入（未做磁盘核对）` };
      }
      if (action === 'delete') {
        const deleted = hasNonEmptyString(result.deleted) ? String(result.deleted) : '';
        if (!deleted) return { pass: false, evidence: '工具称删除成功但没有文件名，删除未确认' };
        const disk = checkCreatedFileOnDisk(deleted, ctx);
        if (disk && disk.exists) return { pass: false, evidence: `文件 ${deleted} 删除后仍在工作区` };
        return { pass: true, evidence: `文件 ${deleted} 已确认删除` };
      }
      return { pass: true, evidence: '工作区文件操作返回成功' };
    }
    case 'github_read':
      return hasNonEmptyString(result.summary) || hasNonEmptyString(result.content)
        ? { pass: true, evidence: 'GitHub 只读查询有实质结果' }
        : { pass: false, evidence: 'GitHub 查询结果为空' };
    case 'memory_search':
      return { pass: true, evidence: Array.isArray(result.memories) && result.memories.length > 0 ? `检索到 ${result.memories.length} 条记忆` : '无匹配记忆（属实）' };
    case 'submit_homework': {
      const mode = String(result.mode || '');
      if (mode === 'inspect') {
        const forms = Array.isArray(result.detectedForms) ? result.detectedForms.length : 0;
        return { pass: true, evidence: forms > 0 ? `已检查作业页面，识别到 ${forms} 个表单` : '已检查作业页面（未发现标准静态表单）' };
      }
      if (hasNonEmptyString(result.submittedTo)) {
        const receipt = hasNonEmptyString(result.receiptFile) ? `，回执 ${String(result.receiptFile)}` : '';
        return { pass: true, evidence: `作业已提交至 ${String(result.submittedTo)}（HTTP ${String(result.status ?? '200')}）${receipt}` };
      }
      if (hasNonEmptyString(result.fileName)) {
        const disk = checkCreatedFileOnDisk(String(result.fileName), ctx);
        if (disk && (!disk.exists || disk.size <= 0)) {
          return { pass: false, evidence: `作业文件 ${String(result.fileName)} 在工作区不存在或为空` };
        }
        return { pass: true, evidence: `作业草稿 ${String(result.fileName)} 已保存至工作区` };
      }
      return { pass: false, evidence: '未确认作业草稿保存或外部提交结果' };
    }
    case 'vps_run_command': {
      // 云端命令：必须真有 stdout/stderr 字段与退出码证据，空壳成功不算过
      // （2026-11-29 假日期事件：模型在工具失败后编造 epoch，核对层必须先把空结果拦下）
      const hasStdoutField = typeof result.stdout === 'string';
      const stdoutText = hasStdoutField ? String(result.stdout).trim() : '';
      const stderrText = typeof result.stderr === 'string' ? String(result.stderr).trim() : '';
      const hasExitCode = typeof result.exitCode === 'number';
      if (!hasStdoutField) {
        return { pass: false, evidence: '云端命令称成功但没有 stdout 字段，输出未确认' };
      }
      if (!stdoutText && !stderrText && !hasExitCode) {
        return { pass: false, evidence: '云端命令称成功但 stdout/stderr 均为空且无退出码，输出未确认' };
      }
      return {
        pass: true,
        evidence: `云端命令有真实输出（退出码 ${hasExitCode ? String(result.exitCode) : '无'}，stdout ${stdoutText.length} 字符）`,
      };
    }
    case 'vps_browser_act': {
      // 真浏览器：必须有动作结果数组且至少一个动作成功，空 results 不算过
      const results = Array.isArray(result.results) ? (result.results as Array<Record<string, unknown>>) : [];
      if (results.length === 0) {
        return { pass: false, evidence: '真浏览器称成功但没有动作结果，页面内容未确认' };
      }
      const okCount = results.filter((r) => r?.ok === true).length;
      if (okCount === 0) {
        return { pass: false, evidence: '真浏览器动作全部失败，页面内容未确认' };
      }
      const extracted = results.filter((r) => hasNonEmptyString(r?.text)).length;
      return {
        pass: true,
        evidence: `真浏览器 ${okCount}/${results.length} 个动作成功${extracted ? `，提取到 ${extracted} 段页面文本` : ''}`,
      };
    }
    case 'vps_net_diag': {
      // 网络诊断：必须有 diag 实质字段（解析/证书/HTTP/出口 IP 至少一项），只有「无结果」不算过
      const diag = (result.diag && typeof result.diag === 'object' ? result.diag : null) as Record<string, unknown> | null;
      if (!diag) {
        return { pass: false, evidence: '网络诊断称成功但没有诊断数据，结果未确认' };
      }
      const hasSubstance =
        (Array.isArray(diag.lookup) && diag.lookup.length > 0) ||
        Boolean(diag.tls) ||
        Boolean(diag.http) ||
        hasNonEmptyString(diag.egressIp) ||
        hasNonEmptyString(diag.lookupError) ||
        hasNonEmptyString(diag.tlsError) ||
        hasNonEmptyString(diag.httpError);
      return hasSubstance
        ? { pass: true, evidence: '网络诊断有实质数据' }
        : { pass: false, evidence: '网络诊断数据为空，结果未确认' };
    }
    case 'browser_session': {
      const results = Array.isArray(result.results) ? (result.results as Array<Record<string, unknown>>) : [];
      if (result.closed === true) return { pass: true, evidence: '浏览器会话已关闭' };
      if (results.length === 0) {
        return { pass: false, evidence: '真浏览器会话称成功但没有动作结果，页面内容未确认' };
      }
      const okCount = results.filter((r) => r?.ok === true).length;
      if (okCount === 0) {
        return { pass: false, evidence: '真浏览器会话动作全部失败，页面内容未确认' };
      }
      const extracted = results.filter((r) => hasNonEmptyString(r?.text)).length;
      return {
        pass: true,
        evidence: `真浏览器会话 ${okCount}/${results.length} 个动作成功${extracted ? `，提取到 ${extracted} 段页面文本` : ''}`,
      };
    }
    case 'workspace_exec': {
      const hasStdoutField = typeof result.stdout === 'string';
      const hasExitCode = typeof result.exitCode === 'number';
      if (!hasStdoutField || !hasExitCode) {
        return { pass: false, evidence: '工作区命令缺少 stdout 或退出码，输出未确认' };
      }
      if (result.exitCode !== 0) {
        return { pass: false, evidence: `工作区命令退出码非零（${String(result.exitCode)}）` };
      }
      return {
        pass: true,
        evidence: `工作区命令执行成功（exitCode=0，stdout ${String(result.stdout).trim().length} 字符）`,
      };
    }
    case 'workspace_project': {
      if (hasNonEmptyString(result.action)) {
        return { pass: true, evidence: `工作区项目操作 ${String(result.action)} 成功` };
      }
      return { pass: false, evidence: '工作区项目操作缺少 action 确认' };
    }
    case 'background_task': {
      if (hasNonEmptyString(result.action) && (result.task || Array.isArray(result.tasks))) {
        return { pass: true, evidence: `后台任务操作 ${String(result.action)} 已确认` };
      }
      return { pass: false, evidence: '后台任务返回缺少任务状态数据' };
    }
    case 'tool_catalog': {
      if (Array.isArray(result.tools)) {
        return { pass: true, evidence: `工具目录返回 ${result.tools.length} 个工具记录` };
      }
      return { pass: false, evidence: '工具目录缺少 tools 数组' };
    }
    default:
      if (result.dispatched === true) {
        // 打开类工具（open_browser/browser_and_search）下发≠打开：没有回读证据（页面真加载+可见）
        // 不许算通过，否则「已经打开好了」假完成会一路绿灯（2026-11-29 Boss 实测 GitHub 假打开）。
        // 语音通道已改真 ack（回执 ok:true 才算），文字通道下发即回执只能降级未确认。
        if (toolName === 'open_browser' || toolName === 'browser_and_search') {
          return { pass: false, evidence: '页面打开动作已下发，但没有回读证据确认页面真打开并可见，不能说已经打开' };
        }
        return {
          pass: false,
          evidence: '客户端动作已下发，但尚未收到设备执行回执或页面状态回读；只能标记为待确认，不能算作已验证完成',
        };
      }
      return { pass: true, evidence: '工具返回成功' };
  }
}

/** 汇总确定性结论：任一步未过 → verified=false，gaps 列明哪步差什么 */
export function summarizeChecks(checks: StepCheck[]): VerifyConclusion {
  const failed = checks.filter((c) => !c.pass);
  return {
    verified: failed.length === 0,
    checks,
    gaps: failed.map((c) => `第 ${c.step} 步 ${c.tool} 未通过核对：${c.evidence}`),
    modelCheck: null,
  };
}

/**
 * 深度任务判定（模型自检触发条件）：有显式计划、或步数 ≥3、或提示词命中调研/报告/整理类。
 * 普通聊天与单步任务不自检（省额度、省延迟，硬规则）。
 */
export function isDeepTaskForVerify(params: {
  prompt: string;
  hasPlan: boolean;
  stepCount: number;
}): boolean {
  if (params.hasPlan) return true;
  if (params.stepCount >= 3) return true;
  return /(调研|研究一下|深度分析|写.*报告|整理成|一步步|分步骤)/.test(String(params.prompt || ''));
}

export interface ModelSelfCheckParams {
  goal: string;
  stepSummaries: string[];
  subjectKey: string;
  userId?: string | null;
  userTier: UserTier;
  signal?: AbortSignal;
  /** 里程碑⑤ 层1 验证异家：排除执行端点的供应商（不传时与改动前一致） */
  excludeProviders?: string[];
}

/**
 * 模型自检：经路由选端点（mode=agent-verify，与执行轮次天然错开；
 * 里程碑⑤ 起可传 excludeProviders 强制异家验证），
 * temperature 0.1、结构化输出 {achieved, gaps}。任何失败返回 null（不阻断收尾）。
 */
export async function runModelSelfCheck(
  params: ModelSelfCheckParams
): Promise<(ModelSelfCheck & { totalTokens: number }) | null> {
  const messages: UnifiedMessage[] = [
    {
      role: 'system',
      content:
        '你是 ONE AI 的结果核对员。只根据给出的任务目标和已执行步骤摘要判断目标是否真正达成，不要脑补没做过的事。只输出 JSON，不要输出其他文字。格式：{"achieved":true或false,"gaps":["还差什么，没有就空数组"]}。',
    },
    {
      role: 'user',
      content: `任务目标：${params.goal}\n\n已执行步骤摘要：\n${params.stepSummaries.join('\n') || '（没有执行任何步骤）'}`,
    },
  ];
  try {
    const routed = await oneAiRouter.executeUnifiedTurn({
      requestId: `agent_verify_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      userId: params.userId || null,
      subjectKey: params.subjectKey,
      userTier: params.userTier,
      prompt: params.goal,
      messages,
      mode: 'agent-verify',
      requiresStructuredOutput: true,
      temperature: 0.1,
      maxTokens: 600,
      stream: false,
      signal: params.signal,
      excludeProviders:
        params.excludeProviders && params.excludeProviders.length > 0 ? params.excludeProviders : undefined,
    });
    if (!routed.success || !routed.content.trim()) return null;
    const parsed = extractJsonObjectFromText<Record<string, unknown>>(routed.content);
    if (!parsed || typeof parsed.achieved !== 'boolean') return null;
    const gaps = Array.isArray(parsed.gaps) ? parsed.gaps.map((g: any) => String(g).slice(0, 120)).filter(Boolean) : [];
    return {
      achieved: parsed.achieved,
      gaps: parsed.achieved ? [] : gaps,
      endpointId: routed.selectedEndpointId,
      totalTokens: routed.totalTokens,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError' || params.signal?.aborted) throw err;
    return null;
  }
}

/**
 * 收尾提示词的证据段：最终回复必须引用证据；无证据/未过核对的结论降级为"未确认"表述。
 * 由 agentExecutor 拼进收尾决策的用户提示（写进收尾提示词，里程碑④要求）。
 */
export function buildEvidencePromptSection(conclusion: VerifyConclusion): string {
  if (conclusion.checks.length === 0) return '';
  const lines = conclusion.checks.map(
    (c) => `第 ${c.step} 步 ${c.tool}：${c.pass ? '已核对' : '未通过核对'}（${c.evidence}）`
  );
  const modelLine = conclusion.modelCheck
    ? `\n整体自检：${conclusion.modelCheck.achieved ? '目标已达成' : `目标未完全达成，还差：${conclusion.modelCheck.gaps.join('、') || '见各步核对'}`}`
    : '';
  return [
    '（系统核对结果，收尾时必须遵守）',
    lines.join('\n') + modelLine,
    '最终答复必须引用真实证据（来源链接/文件名/执行记录）；标为"未通过核对"或没有证据的部分，只能说"未确认/还没查到"，绝不谎称已完成、绝不编造。',
  ].join('\n');
}

/**
 * IP 断言归因说法：回复给出具体 IP/epoch 数值并归因于「当前/公网/云端」环境时，
 * 必须有 vps_* 步骤通过核对。2026-12-01 ipify 事件中回复说的是「公网 IP」，
 * 旧口径只认出口 IP/云端 IP，没触发——这里扩到公网/你的/现在的/当前/IP 地址。
 */
export const IP_ASSERTION_PHRASE_RE =
  /(出口\s*IP|公网\s*IP|你的\s*IP|现在的\s*IP|当前\s*IP|云端.{0,8}IP|IP\s*地址|时间戳|epoch)/i;

/**
 * 浏览类断言：回复声称已通过浏览器看到/查到具体内容（走了一趟、访问了、
 * 页面标题/内容、网页上写着…）。Boss 2026-12-01 定版：涉及网页/浏览器查到的内容，
 * 模型开口前必须先有真浏览器工具的真实返回做确认，没有就不许说（交付门）。
 */
export const BROWSER_ASSERTION_RE =
  /(走了一趟|去了一趟|访问了|打开看了|去看了.{0,12}(网页|页面|网站|ipify|浏览器)|页面.{0,8}(标题|大标题)是|页面内容(是|为|如下)|网页上(写着|显示|说)|页面上(显示|写着))/;

/** 回复是否含浏览类断言（IP 断言须说法+数值令牌齐备，纯概念解释不算） */
export function containsBrowserAssertion(text: string): boolean {
  const t = String(text || '');
  if (!t.trim()) return false;
  if (BROWSER_ASSERTION_RE.test(t)) return true;
  return IP_ASSERTION_PHRASE_RE.test(t) && extractVpsEvidenceTokens(t).length > 0;
}

/** 步骤里是否有通过核对的 vps_* 步骤（真浏览器/云端命令/网络诊断的真实返回） */
export function hasPassingVpsStep(steps: VpsStepLike[]): boolean {
  return (steps || []).some(
    (s) => (VPS_TOOL_NAMES as readonly string[]).includes(s.tool) && s.ok
  );
}

/**
 * 声称核对：回复声称副作用已完成（存好了/已发送…），但没有任何对应工具步骤
 * 通过核对 → 判定为无证据声称（模型没调工具就谎报完成也算假完成）。
 * 返回差距说明；有对应通过步骤或没声称时返回 null。
 */
export function detectUnbackedCompletionClaim(text: string, checks: StepCheck[]): string | null {
  const t = String(text || '');
  if (!t.trim()) return null;
  const hasPass = (tools: string[]) => checks.some((c) => c.pass && tools.includes(c.tool));
  if (/(已保存|存好了|保存好了|已创建|创建成功|存进.*(工作区|小电脑)|文件.*(已|已经).*(存|保存|创建))/.test(t)) {
    if (!hasPass(['create_file', 'generate_image_file', 'workspace_files', 'set_companion_avatar'])) return '回复声称文件已保存，但没有建文件步骤通过核对';
  }
  if (/(已发送|发送成功|发过去了|已经发了)/.test(t)) {
    if (!hasPass(['send_to_partner', 'messaging_and_calls'])) return '回复声称消息已发送，但没有发送步骤通过核对';
  }
  // 音乐：声称已播放/放上了，必须有 control_music_player 步骤通过核对（下发过才算数）
  if (/(放起来了|放上了|已经.*(放|播放).*(歌|音乐)|正在播放|歌.*已经.*(响|放)|单曲循环.*(设|开)|循环.*已经.*(设|开))/.test(t)) {
    if (!hasPass(['control_music_player'])) return '回复声称音乐已播放，但没有播放步骤通过核对';
  }
  // 生成视频：声称视频已生成/做好了，必须有做视频步骤通过核对（排在生图规则前，
  // 免得「视频生成好了」被生图的「生成好了」先吞掉）
  if (/(视频.{0,8}(已|已经).{0,4}(生成|做好|做完)|已生成.{0,4}视频|视频做好了|视频生成好了)/.test(t)) {
    if (!hasPass(['make_video'])) return '回复声称视频已生成，但没有做视频步骤通过核对';
  }
  // 生图：声称已画好/已生成图，必须有生图步骤通过核对
  if (/(画好了|画了一张|已经画|图.*(已|已经).*(画|生成)|已生成.*(图|图片)|图片.*已生成|生成好了)/.test(t)) {
    if (!hasPass(['generate_image', 'generate_image_file', 'set_companion_avatar'])) return '回复声称图片已生成，但没有生图步骤通过核对';
  }
  // 记忆：声称已记住/已存进记忆，必须有记忆步骤通过核对
  if (/(记住了|记下了|存进.*记忆|写进.*记忆|保存.*记忆|已经记住|记在.*(心里|脑子里|记忆里))/.test(t)) {
    if (!hasPass(['recall_or_save_memory', 'memory_search', 'memory_manage'])) return '回复声称已记住，但没有记忆步骤通过核对';
  }
  // 查资料：声称查到了/已查，必须有查资料步骤通过核对
  // （2026-12-01 驯服补说法：查好了/帮你查了/刚查了/查完了/查过了；背书工具补 #343 三工具）
  if (/(查到了|已经查|我查了|查阅了|来源如下|查到的(是|结果)|查好了|帮你查了|刚查了|查完了|查过了|我查过)/.test(t)) {
    if (!hasPass(['web_research', 'lookup_live_knowledge', 'github_read', 'fetch_page_text', 'recent_trends', 'read_workspace_document'])) return '回复声称已查到资料，但没有查资料步骤通过核对';
  }
  // 云端命令：声称已在云端电脑运行命令/给出运行输出，必须有 vps_run_command 步骤通过核对
  if (/(已运行|运行了|已执行|执行了|跑了|运行结果如下|输出如下|命令输出|云端电脑.*(运行|执行))/.test(t)) {
    if (!hasPass(['vps_run_command'])) return '回复声称已在云端电脑运行命令，但没有云端命令步骤通过核对';
  }
  // 真浏览器：声称已用真浏览器打开/访问网页、或断言页面标题/内容，必须有 vps_browser_act 步骤通过核对
  if (/((真浏览器|云端浏览器|云端真浏览器).{0,16}(打开|访问|查|看|转|已|成功))|(浏览器(已经|已)?(打开|访问)了)|(打开(了|过).{0,12}(网页|页面))|(页面.{0,8}(标题|大标题)是)/.test(t)) {
    if (!hasPass(['vps_browser_act', 'browser_session'])) return '回复声称已用真浏览器打开网页，但没有真浏览器步骤通过核对';
  }
  if (/(走了一趟|去了一趟|访问了|打开看了|去看了.{0,12}(网页|页面|网站|ipify|浏览器))/.test(t)) {
    if (!hasPass(['vps_browser_act', 'browser_session'])) return '回复声称已浏览/访问过网页，但没有真浏览器步骤通过核对';
  }
  if (IP_ASSERTION_PHRASE_RE.test(t) && extractVpsEvidenceTokens(t).length > 0) {
    if (!hasPass(['vps_run_command', 'vps_browser_act', 'vps_net_diag', 'browser_session', 'workspace_exec'])) return '回复给出了 IP/时间戳数值，但没有真执行工具步骤通过核对';
  }
  if (/(已.*(开|创建).*(PR|Pull Request)|PR.*已开|已提交到.*GitHub|已推送到.*(GitHub|仓库)|已.*合并.*(PR|main)|合并了.*PR|代码已.*(提交|推送))/.test(t)) {
    if (!hasPass(['github_write'])) return '回复声称已往 GitHub 提交/开 PR/合并，但没有 GitHub 写入步骤通过核对';
  }
  if (/(已打开|已经打开|打开好了|给你打开|为你打开|帮你打开了|打开了.{0,10}(网页|页面|视频|浏览器|网站|GitHub))/.test(t)) {
    if (!hasPass(['open_browser', 'browser_and_search', 'vps_browser_act', 'browser_session', 'watch_cinema_video', 'control_browser'])) return '回复声称页面/视频已打开，但没有打开步骤通过核对（下发不算打开）';
  }
  if (/(已拨打|已经拨打|拨打了|正在拨打|电话已拨|已经打给|拨通了)/.test(t)) {
    if (!hasPass(['send_to_partner', 'messaging_and_calls'])) return '回复声称电话已拨打，但没有拨号步骤通过核对';
  }
  if (/(已提交|已经提交|提交成功|提交好了|已经交了|交上去了)/.test(t)) {
    if (!hasPass(['vps_browser_act', 'browser_session', 'github_write'])) return '回复声称已提交，但没有提交步骤通过核对';
  }
  if (/(已删除|已经删除|删除了|删好了|已经删|删掉了)/.test(t)) {
    if (!hasPass(['workspace_files', 'workspace_project', 'memory_manage', 'recall_or_save_memory'])) return '回复声称已删除，但没有删除步骤通过核对';
  }
  // 笼统完成：声称全办完了但一个通过的步骤都没有
  if (/(办完了|都做完了|全部完成|都搞定了|三件事.*(都|全).*(完|好)|都办好了)/.test(t)) {
    if (!checks.some((c) => c.pass)) return '回复声称全部办完，但没有任何步骤通过核对';
  }
  return null;
}

/** 把声称核对结果并入结论（无证据声称 → verified=false + 一条失败检查） */
export function applyClaimCheck(conclusion: VerifyConclusion, replyText: string): VerifyConclusion {
  const gap = detectUnbackedCompletionClaim(replyText, conclusion.checks);
  if (!gap) return conclusion;
  return {
    ...conclusion,
    verified: false,
    checks: [...conclusion.checks, { step: 0, tool: '(claim)', pass: false, evidence: gap }],
    gaps: [...conclusion.gaps, gap],
  };
}

/**
 * 兜底诚实标注：模型收尾文本若对未过核对的步骤仍谎称完成且没提"未确认"，
 * 在回复末尾补一句未确认说明（确定性后处理，不调模型）。
 */
export function appendUnconfirmedNoteIfNeeded(reply: string, conclusion: VerifyConclusion): string {
  const text = String(reply || '');
  if (!text.trim()) return text;
  const failed = conclusion.checks.filter((c) => !c.pass);
  const modelGaps = conclusion.modelCheck && !conclusion.modelCheck.achieved ? conclusion.modelCheck.gaps : [];
  if (failed.length === 0 && modelGaps.length === 0) return text;
  if (/未确认|还没.{0,4}确认|没能确认|未能确认|没查到|没有查到|未查到|还没查到|未完成|没做完/.test(text)) return text;
  const claimsDone = /(已保存|已发送|已完成|已创建|查到了|保存好了|发送成功|创建成功|办完了|都做完了|放上了|放起来了|画好了|画了一张|记住了|记下了|存进.*记忆|写进.*记忆|已经.*(放|播放).*(歌|音乐)|图.*(已|已经).*(画|生成)|已经画|已运行|运行了|已执行|执行了|命令输出)/.test(text);
  if (!claimsDone && failed.length === 0) return text;
  const parts: string[] = [];
  if (failed.length > 0) {
    parts.push(`其中${failed.map((c) => `第 ${c.step} 步`).join('、')}的结果我还没能确认（${failed.map((c) => c.evidence).join('；')}）`);
  }
  if (modelGaps.length > 0) parts.push(`还差：${modelGaps.join('、')}`);
  return `${text}\n（补充说明：${parts.join('，')}，先按未确认处理，你说一声我再接着核对。）`;
}

/**
 * 旧链路直答守卫（引擎失败回退 server.ts 直答时用）：直答没有任何工具步骤，
 * 回复若声称副作用已完成（已打开/已发送/已运行…）一律是无证据声称，
 * 末尾补未确认说明；云端动作请求还过一遍 guardVpsReply（零步骤散文编造不放行）。
 */
export function guardUnbackedClaimsInDirectReply(reply: string, prompt?: string): string {
  const text = String(reply || '');
  if (!text.trim()) return text;
  const vpsGuarded = guardVpsReply(text, [], prompt);
  if (vpsGuarded.replaced) return vpsGuarded.reply;
  // 事实门（2026-12-01 驯服）：直答没有任何工具步骤，回复若断言天气/价格/书内引文/
  // 用户数据等具体事实，一律整段换诚实收尾（与 guardVpsReply 同标准，不只补未确认说明）
  const factGuarded = guardFactReply(text, [], prompt);
  if (factGuarded.replaced) return factGuarded.reply;
  const gap = detectUnbackedCompletionClaim(text, []);
  if (!gap) return text;
  if (/未确认|还没.{0,4}确认|没能确认|未能确认/.test(text)) return text;
  return `${text}\n（补充说明：刚才说的结果我还没能确认（${gap}），先按未确认处理，你说一声我再接着核对。）`;
}

/* ---------------- 云端工具内容级守卫（2026-11-29 假 IP/假日期事件后补） ----------------
 * 背景：模型在 vps_* 工具失败后编造了出口 IP 与 epoch 日期，旧核对只看「有没有通过步骤」，
 * 从不把回复里的数字/IP 与工具真输出对照。本守卫在收尾时做内容级对照：
 * - 回复里的 IPv4 / epoch 令牌必须能在 vps_* 步骤的真实结果摘要中找到；
 * - vps_* 全部失败时，若回复带令牌或声称成功 → 整段换成由错误信息拼成的诚实收尾；
 * - 有成功步骤但令牌对不上 → 换成引用真实结果的诚实收尾，错数字不许留在回复里。
 */

export const VPS_TOOL_NAMES = ['vps_run_command', 'vps_browser_act', 'vps_net_diag', 'browser_session', 'workspace_exec'] as const;

const VPS_TOOL_LABELS: Record<string, string> = {
  vps_run_command: '在云端电脑运行命令',
  vps_browser_act: '用云端真浏览器操作网页',
  vps_net_diag: '在云端电脑做网络诊断',
  browser_session: '用真浏览器会话操作网页',
  workspace_exec: '在隔离工作区执行命令',
};

/** 提取文本中的 IPv4 地址与 epoch 秒令牌（10 位、16–19 开头，约 2020–2033 年） */
export function extractVpsEvidenceTokens(text: string): string[] {
  const t = String(text || '');
  const found = new Set<string>();
  for (const m of t.matchAll(/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g)) {
    found.add(m[0]);
  }
  for (const m of t.matchAll(/\b1[6-9]\d{8}\b/g)) {
    found.add(m[0]);
  }
  return [...found];
}

/** 回复中出现、但在工具真实输出里找不到的令牌（找不到 = 无证据数值） */
export function findUnverifiedVpsTokens(replyText: string, evidenceText: string): string[] {
  const evidence = String(evidenceText || '');
  return extractVpsEvidenceTokens(replyText).filter((tok) => !evidence.includes(tok));
}

export interface VpsStepLike {
  tool: string;
  ok: boolean;
  resultSummary: string;
}

/** 从步骤结果摘要里抽错误要点（summarizeToolResultForModel 格式：…错误：<原因>） */
function vpsErrorGist(resultSummary: string): string {
  const s = String(resultSummary || '').replace(/\s+/g, ' ').trim();
  const m = s.match(/错误：(.{1,240})/);
  if (m) return m[1].trim();
  return s.slice(0, 240);
}

/** 从成功步骤摘要里抽可引用要点（去掉「工具 X 的执行结果（成功）：」前缀） */
function vpsSuccessGist(resultSummary: string): string {
  const s = String(resultSummary || '').trim();
  return s.replace(/^工具\s*\S+\s*的执行结果（成功）：\s*/, '').slice(0, 900);
}

/** 云端动作请求模式（与 agentExecutor 零工具拦截同口径）：命中说明用户要的是真执行，不是闲聊解释。
 * 2026-12-01 ipify 事件后补两支：「打开/访问/查/看 + 裸域名」（打开 ipify.org）
 * 与「查/看 IP」类问句（看看我的 IP 是多少）——原口径两支都不命中，守卫被整句绕开。 */
export const CLOUD_ACTION_PROMPT_RE =
  /((运行|执行).{0,12}(命令|date|uname|ls|cat))|((云端电脑|容器|终端).{0,12}(运行|执行|跑|命令))|((真浏览器|云端浏览器|云端真浏览器|你的浏览器).{0,20}(打开|访问|查|看|转))|((打开|访问).{0,24}(把|并把).{0,20}(原样|发给我|告诉我))|((云端电脑|容器).{0,12}(打开|访问).{0,12}(网页|页面|网站))|((打开|访问|查|看|进).{0,16}[a-z0-9][a-z0-9-]*\.[a-z]{2,})|(ipify|公网\s*IP|出口\s*IP|我的\s*IP|(查|看|看看).{0,6}IP|IP\s*是多少)/i;

/**
 * 云端工具收尾守卫：对照回复令牌与 vps_* 步骤真实输出，必要时整段换成诚实收尾。
 * 无 vps_* 步骤且提示词不是云端动作请求时原样返回（不影响普通聊天）；
 * 提示词是云端动作请求但零 vps 步骤（模型提醒两次仍不调工具）时，
 * 除非回复已如实承认没执行，否则换诚实收尾——散文式编造日期/内容也不放行。
 */
export function guardVpsReply(
  replyText: string,
  steps: VpsStepLike[],
  prompt?: string
): { reply: string; replaced: boolean; evidence?: string } {
  const reply = String(replyText || '');
  const vpsSteps = (steps || []).filter((s) => (VPS_TOOL_NAMES as readonly string[]).includes(s.tool));
  if (!reply.trim()) return { reply, replaced: false };
  if (vpsSteps.length === 0) {
    // 交付门（Boss 2026-12-01 定版）：无 vps_* 真实返回时，云端动作请求的散文编造、
    // 以及一切浏览类断言（IP/页面内容/走了一趟…）都不许交付——模型开口前必须先有
    // 真浏览器工具确认；工具没跑通就如实说没查到。
    const cloudPrompt = Boolean(prompt && CLOUD_ACTION_PROMPT_RE.test(prompt));
    const browserAssertion = containsBrowserAssertion(reply);
    // 2026-12-01 驯服补口径：页面内容类断言若有服务端真读步骤（fetch_page_text/
    // web_research/lookup_live_knowledge/read_workspace_document）通过核对，内容是真读到的，
    // 放行；但 IP/epoch 断言仍只认 vps_* 真实返回（ipify 门不放松），云端动作请求仍必须真跑。
    const ipAssertion =
      IP_ASSERTION_PHRASE_RE.test(reply) && extractVpsEvidenceTokens(reply).length > 0;
    const hasServerReadStep = (steps || []).some(
      (s) =>
        ['fetch_page_text', 'web_research', 'lookup_live_knowledge', 'read_workspace_document'].includes(s.tool) &&
        s.ok
    );
    if (browserAssertion && !cloudPrompt && !ipAssertion && hasServerReadStep) {
      return { reply, replaced: false };
    }
    if (cloudPrompt || browserAssertion) {
      const admitsNotExecuted =
        /(没执行|没有执行|没连上|没成功|没有成功|需要登录|没调|没跑|没能|无法运行|没打开|打不开|没拿到|拿不到|没查到|没有查到|未查到)/.test(reply);
      if (!admitsNotExecuted) {
        return {
          reply: '这一步我没能真正执行：云端工具没有真正跑起来，所以没有真实结果可以给你。你再说一次，我重新调工具执行。',
          replaced: true,
          evidence: cloudPrompt
            ? '用户要求云端真执行，但没有任何 vps_* 步骤（模型未调工具），回复内容无证据，已换成诚实收尾'
            : '回复含浏览类断言（IP/页面内容/浏览声称），但没有任何 vps_* 真实返回确认，已按交付门换成诚实收尾',
        };
      }
    }
    return { reply, replaced: false };
  }

  const okSteps = vpsSteps.filter((s) => s.ok);
  const failedSteps = vpsSteps.filter((s) => !s.ok);
  const evidenceText = vpsSteps.map((s) => s.resultSummary || '').join('\n');
  const unverified = findUnverifiedVpsTokens(reply, evidenceText);

  if (okSteps.length === 0) {
    // 全部失败：回复带无证据令牌或声称成功 → 由错误信息拼诚实收尾，不许自由发挥数值
    const claimsSuccess =
      /(已运行|运行了|已执行|执行了|已打开|打开了|已访问|访问了|出口\s*IP|时间戳|输出如下|运行结果|活干完了|干完了)/.test(reply);
    if (unverified.length === 0 && !claimsSuccess) return { reply, replaced: false };
    const lines = failedSteps.map(
      (s) => `${VPS_TOOL_LABELS[s.tool] || s.tool}没成功：${vpsErrorGist(s.resultSummary)}`
    );
    return {
      reply: `这一步没成功，我没拿到真实结果。${lines.join('；')}。等云端电脑恢复后，你再让我试一次。`,
      replaced: true,
      evidence: `云端工具全部失败，回复含无证据数值或成功声称（令牌：${unverified.join('、') || '无'}），已换成诚实收尾`,
    };
  }

  if (unverified.length > 0) {
    // 有成功步骤但回复里的数值对不上真输出 → 引用真实结果重写收尾
    const gists = okSteps.map((s) => vpsSuccessGist(s.resultSummary)).filter(Boolean);
    const failNote =
      failedSteps.length > 0
        ? `\n（另外${failedSteps.map((s) => VPS_TOOL_LABELS[s.tool] || s.tool).join('、')}没成功：${failedSteps.map((s) => vpsErrorGist(s.resultSummary)).join('；')}）`
        : '';
    return {
      reply: `我把工具返回的真实结果原样发你：\n${gists.join('\n')}${failNote}`,
      replaced: true,
      evidence: `回复中的数值（${unverified.join('、')}）在云端工具真实输出中找不到，已换成引用真实结果的收尾`,
    };
  }

  return { reply, replaced: false };
}
