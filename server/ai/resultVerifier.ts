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
    default:
      if (result.dispatched === true) {
        return { pass: true, evidence: '已下发到设备执行（页面动作，未回读确认）' };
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
  // 生图：声称已画好/已生成图，必须有生图步骤通过核对
  if (/(画好了|画了一张|已经画|图.*(已|已经).*(画|生成)|已生成.*(图|图片)|图片.*已生成|生成好了)/.test(t)) {
    if (!hasPass(['generate_image', 'generate_image_file', 'set_companion_avatar'])) return '回复声称图片已生成，但没有生图步骤通过核对';
  }
  // 记忆：声称已记住/已存进记忆，必须有记忆步骤通过核对
  if (/(记住了|记下了|存进.*记忆|写进.*记忆|保存.*记忆|已经记住|记在.*(心里|脑子里|记忆里))/.test(t)) {
    if (!hasPass(['recall_or_save_memory', 'memory_search', 'memory_manage'])) return '回复声称已记住，但没有记忆步骤通过核对';
  }
  // 查资料：声称查到了/已查，必须有查资料步骤通过核对
  if (/(查到了|已经查|我查了|查阅了|来源如下|查到的(是|结果))/.test(t)) {
    if (!hasPass(['web_research', 'lookup_live_knowledge', 'github_read'])) return '回复声称已查到资料，但没有查资料步骤通过核对';
  }
  // 云端命令：声称已在云端电脑运行命令/给出运行输出，必须有 vps_run_command 步骤通过核对
  if (/(已运行|运行了|已执行|执行了|跑了|运行结果如下|输出如下|命令输出|云端电脑.*(运行|执行))/.test(t)) {
    if (!hasPass(['vps_run_command'])) return '回复声称已在云端电脑运行命令，但没有云端命令步骤通过核对';
  }
  // GitHub 写入：声称已提交/已开 PR/已合并，必须有 github_write 步骤通过核对；
  // 且 github_write 永远不合并，声称「已合并/已上线」即使有提交步骤也属夸大——
  // 这里统一要求有通过步骤，无步骤一律判无证据（合并声称另有提示词铁律禁止）。
  if (/(已.*(开|创建).*(PR|Pull Request)|PR.*已开|已提交到.*GitHub|已推送到.*(GitHub|仓库)|已.*合并.*(PR|main)|合并了.*PR|代码已.*(提交|推送))/.test(t)) {
    if (!hasPass(['github_write'])) return '回复声称已往 GitHub 提交/开 PR/合并，但没有 GitHub 写入步骤通过核对';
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
