/**
 * 里程碑④ 纯函数定向测试（不启服务、不调模型）：失败分类、策略表、熔断器、
 * 确定性验证规则（文件存在非空/搜索带来源/发送确认/假完成拦截）、诚实标注。
 * 运行：npx tsx scripts/test-m4-recovery-verify.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyToolResult,
  decideRecovery,
  detectModelRefusal,
  isEmptyToolResult,
  TaskCircuitBreaker,
} from '../server/ai/errorRecovery.ts';
import {
  appendUnconfirmedNoteIfNeeded,
  applyClaimCheck,
  buildEvidencePromptSection,
  detectUnbackedCompletionClaim,
  isDeepTaskForVerify,
  summarizeChecks,
  verifyToolResult,
} from '../server/ai/resultVerifier.ts';
import { getToolDef } from '../server/ai/toolRegistry.ts';

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

console.log('[分类]');
check('tool_error', classifyToolResult('web_research', { ok: false, error: 'boom' }) === 'tool_error');
check('timeout', classifyToolResult('web_research', { ok: false, error: 'tool_timeout_9000ms' }) === 'timeout');
check('quota', classifyToolResult('web_research', { ok: false, error: 'HTTP 429 rate limit' }) === 'quota');
check('tool_empty 搜索空', classifyToolResult('web_research', { ok: true, results: [], pageText: '' }) === 'tool_empty');
check('成功有内容', classifyToolResult('web_research', { ok: true, results: [{ title: 't', url: 'https://x' }] }) === null);
check('假完成 create_file 空', classifyToolResult('create_file', { ok: true }) === 'tool_empty');
check('下发不算空', isEmptyToolResult('navigate_to_space', { ok: true, dispatched: true, note: '已下发' }) === false);

console.log('[策略表]');
const readDef = getToolDef('web_research');
const writeDef = getToolDef('create_file');
check('只读 tool_error 重试', decideRecovery({ failure: 'tool_error', def: readDef, attempt: 0, failureCount: 1 }) === 'retry');
check('只读重试上限', decideRecovery({ failure: 'tool_error', def: readDef, attempt: 2, failureCount: 2 }) === 'honest_close');
check('写工具不重试', decideRecovery({ failure: 'tool_error', def: writeDef, attempt: 0, failureCount: 1 }) === 'honest_close');
check('空结果换词', decideRecovery({ failure: 'tool_empty', def: readDef, attempt: 0, failureCount: 1 }) === 'reword_retry');
check('空结果再空诚实收尾', decideRecovery({ failure: 'tool_empty', def: readDef, attempt: 1, failureCount: 2 }) === 'honest_close');
check('参数错修参', decideRecovery({ failure: 'schema_error', def: readDef, attempt: 0, failureCount: 1 }) === 'repair_args');
check('参数错再错跳步', decideRecovery({ failure: 'schema_error', def: readDef, attempt: 1, failureCount: 2 }) === 'degrade');
check('超时换备用', decideRecovery({ failure: 'timeout', def: readDef, attempt: 0, failureCount: 1 }) === 'fallback_tool');
check('验证失败返工', decideRecovery({ failure: 'verify_failed', def: writeDef, attempt: 0, failureCount: 1 }) === 'rework');
check('额度诚实收尾', decideRecovery({ failure: 'quota', def: readDef, attempt: 0, failureCount: 0 }) === 'honest_close');
check('拒绝降级', decideRecovery({ failure: 'model_refusal', def: readDef, attempt: 0, failureCount: 0 }) === 'degrade');

console.log('[熔断器 A9]');
const breaker = new TaskCircuitBreaker();
breaker.recordFailure('web_research', 'tool_error');
breaker.recordFailure('web_research', 'tool_empty');
const third = breaker.recordFailure('web_research', 'tool_error');
check('3 次失败触发熔断', third.tripped && breaker.isDisabled('web_research'), `(count=${third.count})`);
check('熔断后策略 abort/换路', ['abort', 'fallback_tool'].includes(decideRecovery({ failure: 'tool_error', def: readDef, attempt: 0, failureCount: 3 })));
check('quota 不计熔断', new TaskCircuitBreaker().recordFailure('web_research', 'quota').count === 0);

console.log('[确定性验证 A10]');
check('搜索带来源过', verifyToolResult(readDef, { ok: true, results: [{ title: 't', url: 'https://x' }] }).pass);
check('搜索空不过', !verifyToolResult(readDef, { ok: true, results: [] }).pass);
check('假完成文件不过', !verifyToolResult(writeDef, { ok: true }).pass);
check('发送确认过', verifyToolResult(getToolDef('send_to_partner'), { ok: true, status: 'sent' }).pass);
check('无规则默认 ok 过', verifyToolResult(getToolDef('navigate_to_space'), { ok: true, dispatched: true, note: '已下发' }).pass);
check('工具失败不过', !verifyToolResult(readDef, { ok: false, error: 'x' }).pass);

// 文件存在非空：真写一个文件到工作区再核对，核对完清理
const scopeDir = path.resolve(process.cwd(), 'data', 'ai-files', 'user_m4test');
fs.mkdirSync(scopeDir, { recursive: true });
fs.writeFileSync(path.join(scopeDir, 'm4-verify.txt'), '测试内容123', 'utf8');
const fileCheck = verifyToolResult(
  writeDef,
  { ok: true, fileName: 'm4-verify.txt', downloadUrl: '/api/ai/files/m4-verify.txt' },
  { authUserId: 'm4test' }
);
check('文件存在非空过', fileCheck.pass, `(${fileCheck.evidence})`);
const missingCheck = verifyToolResult(
  writeDef,
  { ok: true, fileName: 'm4-not-exist.txt', downloadUrl: '/api/ai/files/m4-not-exist.txt' },
  { authUserId: 'm4test' }
);
check('文件不存在不过', !missingCheck.pass, `(${missingCheck.evidence})`);
fs.rmSync(scopeDir, { recursive: true, force: true });

console.log('[诚实标注]');
const badConclusion = summarizeChecks([{ step: 1, tool: 'create_file', pass: false, evidence: '文件不存在' }]);
check('结论 verified=false', badConclusion.verified === false && badConclusion.gaps.length === 1);
const noted = appendUnconfirmedNoteIfNeeded('文件已保存好了。', badConclusion);
check('谎称完成被补未确认', /未确认/.test(noted), `("${noted.slice(-40)}")`);
const honest = appendUnconfirmedNoteIfNeeded('文件还没能确认，我再核对一下。', badConclusion);
check('已诚实不重复补', honest === '文件还没能确认，我再核对一下。');
check('证据段含未确认规则', /未确认/.test(buildEvidencePromptSection(badConclusion)));
check('拒绝判定-任务类', detectModelRefusal('抱歉，我无法帮你搜索。', '帮我查一下天气'));
check('拒绝判定-闲聊不误判', !detectModelRefusal('我无法帮你搜索。', '今天天气真好'));
check('无证据声称存好了被拦', detectUnbackedCompletionClaim('存好了，文件里就是那句话。', []) !== null);
check('有通过步骤不拦', detectUnbackedCompletionClaim('存好了。', [{ step: 1, tool: 'create_file', pass: true, evidence: '文件已存在' }]) === null);
check('声称并入结论', applyClaimCheck(summarizeChecks([]), '已经发送成功了。').verified === false);
check('深度任务判定', isDeepTaskForVerify({ prompt: '调研一下安曼景点并整理成文件', hasPlan: false, stepCount: 1 }));
check('普通任务不自检', !isDeepTaskForVerify({ prompt: '你好', hasPlan: false, stepCount: 1 }));

console.log(`\nM4 PURE TESTS: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
