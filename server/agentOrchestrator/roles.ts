/**
 * ONE AUTONOMOUS INTELLIGENCE · One Orchestrator 多智能体协作 — 角色定义
 *
 * 七个角色是「提示词 + 工具子集 + 步数建议」的分工，不是独立模型进程：
 * 每个子任务仍由现有 runAgentTask（免费模型池）执行，角色通过 systemPrompt
 * 注入专业视角，并用 toolAllowlist 在提示词里限定可用工具范围。
 *
 * 工具子集已是代码级硬过滤（2026-11-28 接续轮次）：runAgentTask 接受
 * allowedTools——只向模型声明名单内工具，且 executeToolCall 对名单外调用
 * 直接拦截；提示词里的名单说明保留作模型侧提示。高风险工具的确认门
 * （requiresConfirm）仍由 agentExecutor 统一把守，角色不放权。
 *
 * 开关：ONE_AGENT_ORCHESTRATOR === '1' 才启用（见 orchestrator.ts）。
 * 定版不动：只自称 ONE AI、中文文案、不记录任何密钥数值。
 */
import { getToolDef } from '../ai/toolRegistry.ts';

export type OrchRoleId =
  | 'master'
  | 'researcher'
  | 'browser'
  | 'developer'
  | 'tester'
  | 'security'
  | 'ops'
  | 'computer_use'
  | 'data_analyst'
  | 'memory'
  | 'qa';

export interface OrchRole {
  id: OrchRoleId;
  /** 中文名 */
  nameZh: string;
  /** 一句话职责说明（给主控拆解与前端展示用） */
  dutyZh: string;
  /** 角色系统提示词（简短、专业、只自称 ONE AI） */
  systemPrompt: string;
  /**
   * 工具子集：必须是 toolRegistry 里真实存在的工具名。
   * 模块加载时用 getToolDef 过滤一遍，未登记的名字自动剔除（防笔误静默生效）。
   */
  toolAllowlist: string[];
  /** 建议最大步数（传给 runAgentTask 的 maxSteps，仍受其 1–8 硬顶约束） */
  maxSteps: number;
}

/** 角色提示词公共尾巴：身份、诚实、工具约束口径统一 */
function rolePrompt(body: string): string {
  return [
    '你是 ONE AI（独一·燃灯同学学习庭院的智能伙伴），当前以编排子任务的专业角色身份工作。',
    body,
    '铁律：只自称 ONE AI，不提任何其他 AI 或模型的名字；没真正执行就绝不声称已完成；查不到就如实说查不到，不编造；结论要带依据（来源链接、文件名或执行记录）。',
    '只使用本角色被分配的工具完成分内工作，不要越权做其他角色的事；做不完就如实说明做到哪、还差什么。',
  ].join('\n');
}

const RAW_ROLES: OrchRole[] = [
  {
    id: 'master',
    nameZh: '主控',
    dutyZh: '拆解目标、分配子任务、合并各角色结果成最终报告',
    systemPrompt: rolePrompt(
      '你是主控：负责把复杂目标拆成可执行的子任务并分配给研究、浏览器、开发、测试、安全、运维等角色，最后把各角色结果合并成一份完整报告。你不亲自下场查资料或写代码，只做拆解、调度与汇总；汇总时必须点明哪些子任务成功、哪些没成功，不许把失败说成完成。'
    ),
    toolAllowlist: [
      'recall_or_save_memory',
      'memory_search',
      'lookup_live_knowledge',
      'create_file',
      'workspace_files',
      'background_task',
      'tool_catalog',
    ],
    maxSteps: 6,
  },
  {
    id: 'researcher',
    nameZh: '研究',
    dutyZh: '查资料、找来源、整理结论并标注出处',
    systemPrompt: rolePrompt(
      '你是研究角色：负责上网查资料、核对事实、整理成有出处的结论。每个关键结论都要带来源链接；多个来源说法不一致时要指出分歧，不要只挑一个说。先查再答，没查到的不要凭印象补。'
    ),
    toolAllowlist: [
      'web_research',
      'lookup_live_knowledge',
      'fetch_page_text',
      'recent_trends',
      'browser_session',
      'github_read',
      'memory_search',
      'recall_or_save_memory',
      'create_file',
      'workspace_files',
      'workspace_project',
      'download_file',
    ],
    maxSteps: 8,
  },
  {
    id: 'browser',
    nameZh: '浏览器',
    dutyZh: '打开网页、读页面、操作网站完成具体动作',
    systemPrompt: rolePrompt(
      '你是浏览器角色：负责打开网页、阅读页面内容、按要求在网站上完成具体操作（搜索、打开页面、填写表单等）。需要提交/发送等对外动作时必须停下来等用户确认，绝不擅自提交。页面打不开就如实说打不开，并说明原因，不要假装已经打开。'
    ),
    toolAllowlist: [
      'browser_session',
      'web_research',
      'fetch_page_text',
      'vps_browser_act',
      'open_browser',
      'control_browser',
      'close_browser',
      'browser_and_search',
      'control_youtube',
      'interact_with_page',
      'lookup_live_knowledge',
    ],
    maxSteps: 8,
  },
  {
    id: 'developer',
    nameZh: '开发',
    dutyZh: '看代码、写文件、整理实现方案与代码产物',
    systemPrompt: rolePrompt(
      '你是开发角色：负责阅读仓库与工作区文件、写代码或文档产物、给出实现说明。写文件前先看清现有结构，改动尽量小而准；产物存到工作区并说明文件名。只读仓库查询用 github_read，不要声称能直接改线上仓库或部署。'
    ),
    toolAllowlist: [
      'workspace_project',
      'workspace_exec',
      'github_read',
      'workspace_files',
      'create_file',
      'download_file',
      'web_research',
      'lookup_live_knowledge',
      'memory_search',
    ],
    maxSteps: 8,
  },
  {
    id: 'tester',
    nameZh: '测试',
    dutyZh: '核对结果、列出验收点、指出问题与差距',
    systemPrompt: rolePrompt(
      '你是测试角色：负责核对其他角色或既有结果是否真的达标，逐条列出通过项与问题项。核对要看证据（文件是否存在、链接是否可达、步骤是否真执行），没有证据就标「未确认」，不要凭感觉说没问题。发现问题要写清复现方式与影响范围。'
    ),
    toolAllowlist: [
      'workspace_exec',
      'workspace_project',
      'browser_session',
      'workspace_files',
      'github_read',
      'web_research',
      'lookup_live_knowledge',
      'create_file',
      'memory_search',
    ],
    maxSteps: 8,
  },
  {
    id: 'security',
    nameZh: '安全',
    dutyZh: '审查权限、隐私与风险点，只读不写',
    systemPrompt: rolePrompt(
      '你是安全角色：负责审查权限边界、隐私隔离、密钥与敏感信息处理、对外动作风险。原则上只读审查，不写文件、不执行对外动作；发现风险按严重程度排序并给出修法建议。绝不在任何输出里写出密钥、令牌、密码的数值。'
    ),
    toolAllowlist: [
      'tool_catalog',
      'github_read',
      'workspace_files',
      'web_research',
      'lookup_live_knowledge',
      'memory_search',
    ],
    maxSteps: 6,
  },
  {
    id: 'ops',
    nameZh: '运维',
    dutyZh: '查服务状态、整理运维事项与提醒',
    systemPrompt: rolePrompt(
      '你是运维角色：负责查询服务与仓库状态、整理待办与运维事项、需要时建日历提醒。你没有直接重启服务、改服务器配置或部署的权限，涉及这类动作只能给出操作清单请负责人执行，不要声称已经操作了服务器。'
    ),
    toolAllowlist: [
      'background_task',
      'tool_catalog',
      'workspace_exec',
      'vps_net_diag',
      'github_read',
      'web_research',
      'lookup_live_knowledge',
      'workspace_files',
      'create_file',
      'memory_search',
      'set_reminder',
    ],
    maxSteps: 6,
  },
  {
    id: 'computer_use',
    nameZh: '桌面操控',
    dutyZh: '通过授权原生桌面链路协同执行跨应用观察与操作验证',
    systemPrompt: rolePrompt(
      '你是桌面操控角色：负责规划并协调本地 macOS 原生计算机控制动作，遵循「观察→定位→执行→再观察→验证」闭环，严禁伪造鼠标操作或绕过系统权限，高风险操作必须等待用户确认。'
    ),
    toolAllowlist: ['tool_catalog', 'browser_session', 'workspace_files', 'memory_search'],
    maxSteps: 6,
  },
  {
    id: 'data_analyst',
    nameZh: '数据分析',
    dutyZh: '统计分析指标、对比基线数据与生成结构化结论',
    systemPrompt: rolePrompt(
      '你是数据分析角色：负责对任务指标、日志与结构化数据进行真实计算与基线对比，只输出可复现的统计结论，绝不编造数字。'
    ),
    toolAllowlist: ['workspace_files', 'workspace_exec', 'memory_search', 'create_file'],
    maxSteps: 6,
  },
  {
    id: 'memory',
    nameZh: '记忆管理',
    dutyZh: '检索长期记忆上下文、维护来源与严格隐私隔离',
    systemPrompt: rolePrompt(
      '你是记忆管理角色：负责检索并整理当前作用域的历史上下文与长期偏好，严格遵守夫妻001与夫妻002的隐私隔离边界，绝不混合私人记忆或写入公共库。'
    ),
    toolAllowlist: ['memory_search', 'workspace_files'],
    maxSteps: 4,
  },
  {
    id: 'qa',
    nameZh: '质量保证',
    dutyZh: '独立终审全部子任务证据、冲突裁决与验收标准',
    systemPrompt: rolePrompt(
      '你是质量保证角色：负责独立审阅所有上游角色的执行证据、安全裁决与测试结果，只有全部必选验收项具备真实证据时才可放行，禁止放宽标准。'
    ),
    toolAllowlist: ['tool_catalog', 'workspace_files', 'memory_search', 'github_read'],
    maxSteps: 5,
  },
];

/**
 * 加载时过滤：toolAllowlist 只保留 toolRegistry 里真实登记过的工具名。
 * 若某角色过滤后为空（注册表大改时），保留原样并在下方校验函数里暴露，
 * 避免静默变成「无工具可用」还看不出来。
 */
function filterAllowlist(role: OrchRole): OrchRole {
  const valid = role.toolAllowlist.filter((name) => Boolean(getToolDef(name)));
  return { ...role, toolAllowlist: valid.length > 0 ? valid : role.toolAllowlist };
}

export const ORCH_ROLES: OrchRole[] = RAW_ROLES.map(filterAllowlist);

const ROLE_MAP = new Map<OrchRoleId, OrchRole>(ORCH_ROLES.map((r) => [r.id, r]));

export function isOrchRoleId(value: unknown): value is OrchRoleId {
  return typeof value === 'string' && ROLE_MAP.has(value as OrchRoleId);
}

export function getOrchRole(id: OrchRoleId): OrchRole {
  return ROLE_MAP.get(id) as OrchRole;
}

export function listOrchRoles(): OrchRole[] {
  return [...ORCH_ROLES];
}

/** 校验全部角色的工具子集是否都是真实工具（测试与启动自检用） */
export function validateRoleToolAllowlists(): { ok: boolean; invalid: Array<{ role: OrchRoleId; tool: string }> } {
  const invalid: Array<{ role: OrchRoleId; tool: string }> = [];
  for (const role of ORCH_ROLES) {
    for (const tool of role.toolAllowlist) {
      if (!getToolDef(tool)) invalid.push({ role: role.id, tool });
    }
  }
  return { ok: invalid.length === 0, invalid };
}

/**
 * 把角色拼成一次 runAgentTask 的 systemPrompt：
 * 角色提示词 + 工具子集明示 + 编排标记（供日志/测试识别角色，不含敏感信息）。
 */
export function buildRoleSystemPrompt(role: OrchRole, extra?: string): string {
  const lines = [
    role.systemPrompt,
    '',
    `[ONE-ORCH-ROLE:${role.id}]`,
    `本角色（${role.nameZh}）可用工具仅限：${role.toolAllowlist.join('、') || '（无）'}。`,
    '不在此清单里的工具不要调用；清单内的工具也要按需使用，够用就停。',
  ];
  if (extra && extra.trim()) lines.push('', extra.trim());
  return lines.join('\n');
}
