/**
 * One Sentinel 安全管理 · 权限分级模型（纯函数，可测）。
 *
 * Tier 由低到高：read（只读）< dev（研发：读代码/写工作区）
 *   < repo_write（仓库写入：推分支/开 PR）< deploy（生产部署/合并 main）
 *   < prod_data（生产数据操作/删除）。
 *
 * 规则（与现有 toolRegistry 的 sideEffect / requiresConfirm 对齐）：
 * - deploy、prod_data：仅 Boss，且永远 needsConfirm；
 * - repo_write：仅 Boss，且 needsConfirm；
 * - 行为者 tier 低于动作 requiredTier → 不允许（Boss 视为拥有全部 tier，
 *   但高危 tier 的确认门不因 Boss 身份免除）；
 * - sideEffect 为 write/external → 默认 needsConfirm；
 * - read → 放行、无需确认。
 */
import type { ToolSideEffect } from '../ai/toolRegistry.ts';

export type PermissionTier = 'read' | 'dev' | 'repo_write' | 'deploy' | 'prod_data';

export const TIER_ORDER: Record<PermissionTier, number> = {
  read: 0,
  dev: 1,
  repo_write: 2,
  deploy: 3,
  prod_data: 4,
};

export const PERMISSION_TIERS: PermissionTier[] = ['read', 'dev', 'repo_write', 'deploy', 'prod_data'];

/** 仅 Boss 可执行的 tier */
export const BOSS_ONLY_TIERS: ReadonlySet<PermissionTier> = new Set(['repo_write', 'deploy', 'prod_data']);

/** 无论谁执行都必须先确认的 tier */
export const ALWAYS_CONFIRM_TIERS: ReadonlySet<PermissionTier> = new Set(['repo_write', 'deploy', 'prod_data']);

export interface PermissionContext {
  userId?: string | null;
  isBoss?: boolean;
  /** 行为者被授予的权限等级 */
  tier: PermissionTier;
}

export interface PermissionAction {
  /** 本动作需要的最低等级 */
  requiredTier: PermissionTier;
  sideEffect: ToolSideEffect;
  toolName?: string;
}

export interface PermissionResult {
  allowed: boolean;
  needsConfirm: boolean;
  reason: string;
}

export function checkPermission(ctx: PermissionContext, action: PermissionAction): PermissionResult {
  const isBoss = ctx.isBoss === true;
  const required = action.requiredTier;

  // 1) Boss 专属 tier：非 Boss 一律拒绝（确认也救不回来）
  if (BOSS_ONLY_TIERS.has(required) && !isBoss) {
    return {
      allowed: false,
      needsConfirm: false,
      reason: `「${required}」等级的操作只有 Boss 本人能做，当前账号没有这个权限。`,
    };
  }

  // 2) tier 不足：Boss 视为全等级，非 Boss 按授予等级判定
  const effectiveTierLevel = isBoss ? TIER_ORDER.prod_data : TIER_ORDER[ctx.tier];
  if (effectiveTierLevel < TIER_ORDER[required]) {
    return {
      allowed: false,
      needsConfirm: false,
      reason: `权限等级不足：本操作需要「${required}」等级，当前只有「${ctx.tier}」等级。`,
    };
  }

  // 3) 确认门：高危 tier 永远确认；write/external 副作用默认确认；read 放行
  if (ALWAYS_CONFIRM_TIERS.has(required)) {
    return {
      allowed: true,
      needsConfirm: true,
      reason: `「${required}」属于高风险操作，执行前必须由 Boss 亲自确认。`,
    };
  }
  if (action.sideEffect === 'write' || action.sideEffect === 'external') {
    return {
      allowed: true,
      needsConfirm: true,
      reason: '这个操作会改动数据或对外发送内容，执行前需要先确认。',
    };
  }
  return { allowed: true, needsConfirm: false, reason: '只读操作，直接放行。' };
}

/** 供前端展示的权限矩阵 */
export const PERMISSION_MATRIX = [
  {
    tier: 'read' as PermissionTier,
    labelZh: '只读',
    description: '查资料、读文件、看状态，不改动任何东西',
    bossOnly: false,
    alwaysConfirm: false,
    sideEffects: ['read'],
    examples: ['查天气', '读工作区文件', '查 GitHub 仓库'],
  },
  {
    tier: 'dev' as PermissionTier,
    labelZh: '研发',
    description: '在工作区里写代码、写文件、生成图片等本地研发动作',
    bossOnly: false,
    alwaysConfirm: false,
    sideEffects: ['write'],
    examples: ['写工作区文件', '生成图片文件', '建日历提醒'],
  },
  {
    tier: 'repo_write' as PermissionTier,
    labelZh: '仓库写入',
    description: '推分支、开 PR 等会改动代码仓库的动作',
    bossOnly: true,
    alwaysConfirm: true,
    sideEffects: ['write', 'external'],
    examples: ['推送开发分支', '创建 Pull Request'],
  },
  {
    tier: 'deploy' as PermissionTier,
    labelZh: '生产部署',
    description: '合并 main、触发生产部署等会改变线上网站的动作',
    bossOnly: true,
    alwaysConfirm: true,
    sideEffects: ['external'],
    examples: ['合并到 main', '触发生产部署'],
  },
  {
    tier: 'prod_data' as PermissionTier,
    labelZh: '生产数据',
    description: '操作或删除生产数据（账号、钥匙码、存档等）',
    bossOnly: true,
    alwaysConfirm: true,
    sideEffects: ['write', 'external'],
    examples: ['删除生产数据', '批量改账号状态'],
  },
];
