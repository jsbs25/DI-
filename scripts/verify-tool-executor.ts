/**
 * 里程碑①验收脚本：执行器分发冒烟 + 审计落表 + 回滚演练（关开关旧链路一致）。
 * 运行：EARTH_ONE_DATA_DIR=/tmp/m1-test-data npx tsx scripts/verify-tool-executor.ts
 */
import { AI_COMPANION_TOOLS, getVoiceToolDeclarations } from '../server/aiLiveTools.ts';
import { executeVoiceServerTool, type VoiceToolContext } from '../server/ai/toolExecutor.ts';
import { oneAiDb } from '../server/oneAi/db.ts';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const sent: Array<Record<string, unknown>> = [];
const ctx: VoiceToolContext = {
  memberNumber: '00099',
  uid: 'verify-user',
  lang: 'zh',
  urlProfileKey: '',
  sessionId: 'verify-session',
  sendToClient: (p) => sent.push(p),
};

// 回滚演练场景 1：开关关 → 声明以手写数组打头（同一批对象、顺序不变），
// 2026-11-29 语音全量对齐后回退路径同样从注册表补上对齐工具（语音不丢工具）
process.env.ONE_AI_TOOL_REGISTRY = '0';
const fallback = getVoiceToolDeclarations();
check(
  '回滚① 关开关声明以手写数组打头',
  fallback.length >= AI_COMPANION_TOOLS.length &&
    AI_COMPANION_TOOLS.every((t, i) => fallback[i] === t)
);
check(
  '回滚①b 关开关语音仍含对齐工具',
  ['vps_run_command', 'vps_browser_act', 'github_write'].every((n) => fallback.some((t) => t.name === n))
);
// 开关开 → 注册表生成（深比较已在 verify-tool-registry 覆盖，这里只查数量与关键工具）
process.env.ONE_AI_TOOL_REGISTRY = '1';
const gen = getVoiceToolDeclarations();
check(
  '开关开声明由注册表生成',
  gen[0].name === 'set_companion_emotion' &&
    gen.some((t) => t.name === 'generate_image') &&
    gen.some((t) => t.name === 'vps_run_command') &&
    gen.some((t) => t.name === 'vps_browser_act') &&
    gen.some((t) => t.name === 'github_write') &&
    gen.length === AI_COMPANION_TOOLS.length + 24,
  `${gen.length} vs ${AI_COMPANION_TOOLS.length}+24`
);
delete process.env.ONE_AI_TOOL_REGISTRY;

// 回滚演练场景 2：服务端工具经执行器回包形状与迁移前一致
const presence = await executeVoiceServerTool('check_partner_activity', {}, ctx);
check(
  '回滚② check_partner_activity 回包形状',
  Boolean(presence && 'ok' in presence && 'partnerLabel' in presence && 'status' in presence && 'online' in presence),
  JSON.stringify(presence)
);

const math = await executeVoiceServerTool('lookup_live_knowledge', { query: '12345+6789' }, ctx);
check('lookup_live_knowledge 精确计算', math?.ok === true && String(math?.answer || '').includes('19134'), JSON.stringify(math));

// 生产语音通道（aiLiveWs）传 confirmed:true 过 Sentinel 确认门；脚本按生产口径传，
// 否则 write 分级工具会被 Sentinel 拦成 needs_confirm（2026-11-29 第2批③刷新）
const emotion = await executeVoiceServerTool('set_companion_emotion', { emotion: 'happy', reason: '测试' }, { ...ctx, confirmed: true });
check(
  'set_companion_emotion 下发+回包',
  emotion?.ok === true && sent.some((p) => p.type === 'emotion' && p.emotion === 'happy')
);

const callResp = await executeVoiceServerTool('send_to_partner', { kind: 'voice-call' }, ctx);
check('send_to_partner 非夫妻账号拒绝拨号', callResp?.ok === false, JSON.stringify(callResp));

// 回滚演练场景 3：客户端工具不被执行器接管（返回 null，仍走 tool_call 下发）
const clientTool = await executeVoiceServerTool('navigate_to_space', { space: 'library' }, ctx);
check('回滚③ 客户端工具返回 null', clientTool === null);
const unknown = await executeVoiceServerTool('no_such_tool', {}, ctx);
check('未知工具返回 null', unknown === null);

// 审计落表
const audit = oneAiDb.listToolAudit(20);
const auditedTools = new Set(audit.map((r: any) => r.tool_name));
check(
  '审计表有记录',
  auditedTools.has('check_partner_activity') && auditedTools.has('lookup_live_knowledge') && auditedTools.has('send_to_partner'),
  [...auditedTools].join(',')
);
check('审计不记客户端工具', !auditedTools.has('navigate_to_space'));

// 费用防线
const { getTierPolicy, isBossPaidEndpointsEnabled } = await import('../server/oneAi/quotaAndSecurity.ts');
check('费用防线 tier allowPaid 默认关', getTierPolicy('free').allowPaid === false && getTierPolicy('admin').allowPaid === false);
check('费用防线 Boss 未显式开启', isBossPaidEndpointsEnabled() === false);
const policies = oneAiDb.listRoutingPolicies();
check('费用防线 新库种子 allow_paid_endpoints=0', policies.length > 0 && policies.every((p) => p.allowPaidEndpoints === false), `${policies.length} 条策略`);

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
