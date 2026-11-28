/**
 * ONE 自主智能体执行核心 · 开关集中默认值（2026-11-28 用户下令「全部开了」）
 *
 * 背景：里程碑①–⑤+第二阶段的开关原为纯环境变量（=== '1' 才开、默认关），
 * 生产环境变量在服务器面板里，部署流程不碰 .env，助手侧无法直接改生产 env。
 * 故把「打开」落成代码侧集中默认值，环境变量仍可双向覆盖，随时可回滚：
 * - 环境变量 === '1' → 开（覆盖默认值）
 * - 环境变量 === '0' → 关（覆盖默认值；回滚演练/紧急关闭走这条）
 * - 环境变量未设 → 用下方默认值
 *
 * 打开记录（打开前 → 打开后，2026-11-28）：
 * - ONE_AI_TOOL_REGISTRY   关 → 开
 * - ONE_AI_TEXT_TOOLS      关 → 开（任务持久化③随此开关）
 * - ONE_AI_PLANNER         关 → 开
 * - ONE_AI_ERROR_RECOVERY  关 → 开
 * - ONE_AI_VERIFIER        关 → 开
 * - ONE_AI_TEACHER_DISTILL 关 → 开
 * - ONE_AI_TOOLBOX         关 → 开
 * - ONE_AI_PERSONA_STATE   关 → 开
 * - ONE_AI_SEMANTIC_MEMORY 关 → 保持关（前端尚未接身份令牌签发：服务端签发接口
 *   POST /api/ai/memory-identity 已在，但前端从不调用、也不带 memoryToken；
 *   此时打开会让匿名语音用户全部落到共享 guest 记忆空间。待前端接线后再开。）
 *
 * 费用防线不在此列：ONE_AI_ALLOW_PAID 仍为纯环境变量、默认关
 * （quotaAndSecurity.isBossPaidEndpointsEnabled），付费调用必须为 0。
 * 权限边界不变：开开关不授予删除/部署等高风险权限（工具确认门照旧）。
 */

const SWITCH_DEFAULTS: Record<string, boolean> = {
  ONE_AI_TOOL_REGISTRY: true,
  ONE_AI_TEXT_TOOLS: true,
  ONE_AI_PLANNER: true,
  ONE_AI_ERROR_RECOVERY: true,
  ONE_AI_VERIFIER: true,
  ONE_AI_TEACHER_DISTILL: true,
  ONE_AI_TOOLBOX: true,
  ONE_AI_PERSONA_STATE: true,
  ONE_AI_SEMANTIC_MEMORY: false,
};

export function isOneAiSwitchOn(name: string): boolean {
  const v = process.env[name];
  if (v === '1') return true;
  if (v === '0') return false;
  return SWITCH_DEFAULTS[name] === true;
}
