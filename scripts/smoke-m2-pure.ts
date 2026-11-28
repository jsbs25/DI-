/**
 * 里程碑② 纯函数冒烟：规划校验/环检测/文本协议解析/截断/开关默认关。
 * 运行：npx tsx scripts/smoke-m2-pure.ts
 */
import { validatePlan, planHasCycle, shouldUseExplicitPlan } from '../server/ai/taskPlanner.ts';
import {
  parseTextToolCalls,
  truncateToolResultText,
  isTextToolsEnabled,
  isPlannerEnabled,
  getAgentMaxSteps,
  listTextAgentTools,
} from '../server/ai/reasoningEngine.ts';

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean) => {
  if (cond) {
    pass += 1;
    console.log(`  ok ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}`);
  }
};

console.log('== switches default off ==');
check('ONE_AI_TEXT_TOOLS default off', isTextToolsEnabled() === false);
check('ONE_AI_PLANNER default off', isPlannerEnabled() === false);
check('maxSteps default 4', getAgentMaxSteps() === 4);
check('planner trigger gated by switch', shouldUseExplicitPlan({ prompt: '调研一下安曼景点，整理成文件' }) === false);

console.log('== plan validation ==');
const known = new Set(['web_research', 'create_file']);
const good = validatePlan(
  { goal: '调研存文件', steps: [
    { id: 's1', tool: 'web_research', argsHint: '查景点', dependsOn: [], verifyHint: '有结果' },
    { id: 's2', tool: 'create_file', argsHint: '存文件', dependsOn: ['s1'], verifyHint: '文件存在' },
  ] },
  known
);
check('valid plan passes', good.ok && good.plan?.steps.length === 2);
check('unknown tool rejected', !validatePlan({ goal: 'x', steps: [{ id: 's1', tool: 'nope' }] }, known).ok);
check('empty steps rejected', !validatePlan({ goal: 'x', steps: [] }, known).ok);
check('missing goal rejected', !validatePlan({ steps: [{ id: 's1', tool: 'web_research' }] }, known).ok);
const tooMany = { goal: 'x', steps: Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, tool: 'web_research' })) };
check('>8 steps rejected', !validatePlan(tooMany, known).ok);
check('cycle detected', planHasCycle([
  { id: 'a', tool: 'web_research', argsHint: '', dependsOn: ['b'], verifyHint: '' },
  { id: 'b', tool: 'web_research', argsHint: '', dependsOn: ['a'], verifyHint: '' },
]));
check('no false cycle', !planHasCycle([
  { id: 'a', tool: 'web_research', argsHint: '', dependsOn: [], verifyHint: '' },
  { id: 'b', tool: 'web_research', argsHint: '', dependsOn: ['a'], verifyHint: '' },
]));

console.log('== text tool protocol ==');
const p1 = parseTextToolCalls('好的，我来查。[[TOOL:{"name":"web_research","args":{"query":"约旦国花"}}]]');
check('[[TOOL:]] parsed', p1.toolCalls.length === 1 && p1.toolCalls[0].name === 'web_research');
check('markup stripped', !p1.cleanText.includes('TOOL'));
const p2 = parseTextToolCalls('```json\n{"tool":"create_file","args":{"name":"a.txt","content":"hi"}}\n```');
check('fenced json parsed', p2.toolCalls.length === 1 && p2.toolCalls[0].name === 'create_file');
const p3 = parseTextToolCalls('普通聊天，没有工具。');
check('plain text untouched', p3.toolCalls.length === 0 && p3.cleanText.includes('普通聊天'));
const p4 = parseTextToolCalls('[TOOL:{"name":"search_movies","args":{"query":"周星驰 喜剧","mediaType":"movie"}}]');
check('single-bracket [TOOL:] parsed', p4.toolCalls.length === 1 && p4.toolCalls[0].name === 'search_movies' && !p4.cleanText.includes('TOOL'));

console.log('== truncation ==');
const long = 'x'.repeat(5000);
check('truncated to ~4000', truncateToolResultText(long).length < 4100 && truncateToolResultText(long).includes('截断'));
check('short untouched', truncateToolResultText('abc') === 'abc');

console.log('== tool list ==');
const guestTools = listTextAgentTools(undefined);
check('guest has web_research', guestTools.some((t) => t.name === 'web_research'));
check('guest has no couple tools', !guestTools.some((t) => t.coupleOnly));
const fixedTools = listTextAgentTools('00001');
check('fixed member has send_to_partner', fixedTools.some((t) => t.name === 'send_to_partner'));
check('send_to_partner requiresConfirm', fixedTools.find((t) => t.name === 'send_to_partner')?.requiresConfirm === true);
check('web_submit requiresConfirm', guestTools.find((t) => t.name === 'web_submit')?.requiresConfirm === true);

console.log(`\nSMOKE: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
