/**
 * ONE AUTONOMOUS INTELLIGENCE · Sentinel 守卫接线验收。
 * 运行：npx tsx scripts/test_oai_sentinel_wiring.ts
 *
 * 验证 executeVoiceServerTool 的守卫接线：
 * 1) 哨兵开 + 紧急停止开 → 只读工具也被拦截（emergency_stop），handler 不执行；
 * 2) 哨兵开 + 紧急停止关 → 只读工具正常执行；
 * 3) 哨兵开 + 需确认工具未确认 → 拦截 needs_confirm（handler 不执行，不真拨号）；
 * 4) 哨兵开 + 需确认工具已确认 → 守卫放行，handler 自行回包（非夫妻账号回业务错误）；
 * 5) 哨兵关 + 紧急停止开 → 照常执行（零行为变化）。
 * 全部临时 DB，不碰真实数据；不真调模型，付费调用 0。
 */
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

const testDir = fs.mkdtempSync(path.join(tmpdir(), 'oai-sentinel-wiring-'));
process.env.EARTH_ONE_AI_DB_FILE = path.join(testDir, 'one_ai.db');
process.env.ONE_AGENT_SECURITY_DB_FILE = path.join(testDir, 'security.db');
delete process.env.ONE_AGENT_EMERGENCY_STOP;

let failures = 0;
let total = 0;
function check(label: string, ok: boolean, detail = '') {
  total += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const { executeVoiceServerTool } = await import('../server/ai/toolExecutor.ts');
const sentinel = await import('../server/agentSecurity/sentinel.ts');

const baseCtx = {
  uid: 'wiring-test-uid',
  lang: 'zh',
  urlProfileKey: 'wiringtestprofilekey1',
  sendToClient: () => {},
};

// 1) 哨兵开 + 紧急停止开 → 拦截
process.env.ONE_AGENT_SENTINEL = '1';
sentinel.setEmergencyStop(true, 'wiring-test');
{
  const r = await executeVoiceServerTool('check_partner_activity', {}, { ...baseCtx });
  check(
    '哨兵开+急停开：只读工具被拦截',
    !!r && r.ok === false && r.sentinelCode === 'emergency_stop',
    JSON.stringify(r).slice(0, 160)
  );
}

// 2) 哨兵开 + 紧急停止关 → 正常执行
sentinel.setEmergencyStop(false, 'wiring-test');
{
  const r = await executeVoiceServerTool('check_partner_activity', {}, { ...baseCtx });
  check(
    '哨兵开+急停关：只读工具正常执行（无守卫拦截标记）',
    !!r && !('sentinelCode' in r) && typeof r.ok === 'boolean',
    JSON.stringify(r).slice(0, 160)
  );
}

// 3) 哨兵开 + 需确认工具未确认 → needs_confirm 拦截（不真拨号）
{
  const r = await executeVoiceServerTool(
    'send_to_partner',
    { kind: 'voice-call' },
    { ...baseCtx }
  );
  check(
    '哨兵开+未确认：拨号工具被确认门拦截',
    !!r && r.ok === false && r.sentinelCode === 'needs_confirm' && r.needsConfirm === true,
    JSON.stringify(r).slice(0, 160)
  );
}

// 4) 哨兵开 + 已确认 → 守卫放行，handler 自行回业务错误（非夫妻账号）
{
  const r = await executeVoiceServerTool(
    'send_to_partner',
    { kind: 'voice-call' },
    { ...baseCtx, confirmed: true }
  );
  check(
    '哨兵开+已确认：守卫放行，handler 回业务错误（非守卫拦截）',
    !!r && r.ok === false && !('sentinelCode' in r) && String(r.error || '').includes('夫妻定制款'),
    JSON.stringify(r).slice(0, 160)
  );
}

// 5) 哨兵关 + 紧急停止开 → 照常执行（零行为变化）
// 开关默认已开，关状态用显式 env=0 模拟
process.env.ONE_AGENT_SENTINEL = '0';
sentinel.setEmergencyStop(true, 'wiring-test');
{
  const r = await executeVoiceServerTool('check_partner_activity', {}, { ...baseCtx });
  check(
    '哨兵关+急停开：照常执行（开关关零行为变化）',
    !!r && !('sentinelCode' in r) && typeof r.ok === 'boolean',
    JSON.stringify(r).slice(0, 160)
  );
}
sentinel.setEmergencyStop(false, 'wiring-test');

// 6) 非服务端工具仍返回 null（守卫不影响客户端下发判定）
process.env.ONE_AGENT_SENTINEL = '1';
{
  const r = await executeVoiceServerTool('control_music_player', {}, { ...baseCtx });
  check('哨兵开：客户端工具仍返回 null 走下发', r === null);
}
process.env.ONE_AGENT_SENTINEL = '0';

console.log(`\n结果：${total - failures}/${total} 通过`);
if (failures > 0) process.exit(1);
