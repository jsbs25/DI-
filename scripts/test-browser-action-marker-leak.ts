/**
 * 内部动作标记泄漏回归测试（Boss 2026-11-30 截图实证修复）
 *
 * 病灶：模型输出 [[BROWSER_ACTION: search query="约旦 天气" max_results=3]]
 * 原样漏进聊天正文，还说「查好了」（动作没真跑）。
 *
 * 覆盖：
 * - parseActionMarkers：截图原样标记 → search 动作（query/maxResults 正确）；
 *   JSON 变体、open 变体、未知标记只剥不解析
 * - stripInternalMarkers：句首/句中/句尾、未闭合尾巴；[[1]]、[[note]] 保留
 * - createMarkerStreamStripper：标记在每个位置被切分喂入，拼回无残片
 * - parseTextToolCalls：标记 → web_research 真工具调用，正文无标记
 * - markerActionToCompanionToolCall：search → browser_and_search
 *   （前端真执行：小浏览器/工作台可视化 + 状态行，站点名走 query）
 * - neutralizePrematureActionClaims：未执行时「查好了」→「正在查」
 * - sanitizeAiPlainReply / stripInternalMarkersOnly：渲染层兜底
 *
 * 运行：npx tsx scripts/test-browser-action-marker-leak.ts
 */
import assert from 'node:assert/strict';
import {
  createMarkerStreamStripper,
  markerActionToAgentToolCall,
  markerActionToCompanionToolCall,
  neutralizePrematureActionClaims,
  parseActionMarkers,
  stripInternalMarkers,
} from '../server/ai/internalMarkers.ts';
import { parseTextToolCalls } from '../server/ai/reasoningEngine.ts';
import { sanitizeAiPlainReply, stripInternalMarkersOnly } from '../src/utils/aiPlainText.ts';

let passed = 0;
function ok(cond: unknown, msg: string) {
  assert.ok(cond, msg);
  passed += 1;
}
function eq(a: unknown, b: unknown, msg: string) {
  assert.equal(a, b, msg);
  passed += 1;
}

// ---- 截图原样 ----
const screenshotReply =
  '的天气，省得你到时候两眼一抹黑。\n\n[[BROWSER_ACTION: search query="约旦 天气" max_results=3]]\n\n查好了，这就给你报。';

{
  const { cleanText, actions } = parseActionMarkers(screenshotReply);
  eq(actions.length, 1, '截图标记解析出 1 个动作');
  eq(actions[0].kind, 'search', '动作类型 search');
  eq(actions[0].query, '约旦 天气', 'query 正确');
  eq(actions[0].maxResults, 3, 'max_results 正确');
  ok(!cleanText.includes('BROWSER_ACTION'), '正文无标记残留');
  ok(!cleanText.includes('[['), '正文无 [[ 残留');
  ok(cleanText.includes('查好了'), '剥离阶段保留正文（声称改写在下一步）');
}

// ---- 变体 ----
{
  const json = parseActionMarkers('好 [[BROWSER_ACTION: {"action":"search","query":"安曼 明天天气"}]] 马上');
  eq(json.actions.length, 1, 'JSON 变体解析');
  eq(json.actions[0].query, '安曼 明天天气', 'JSON query 正确');

  const open = parseActionMarkers('[[OPEN_URL: https://example.com/page]] 看这个');
  eq(open.actions.length, 1, 'open 变体解析');
  eq(open.actions[0].kind, 'open', 'open 类型');
  eq(open.actions[0].url, 'https://example.com/page', 'open url 正确');

  const verb = parseActionMarkers('[[BROWSER_ACTION: search 化隆 黄河]]');
  eq(verb.actions[0]?.query, '化隆 黄河', '动词形态 query 正确');

  const unknown = parseActionMarkers('你好 [[SOME_MARKER: whatever]] 世界');
  eq(unknown.actions.length, 0, '未知标记不解析成动作');
  ok(!unknown.cleanText.includes('SOME_MARKER'), '未知标记被剥掉');
  ok(unknown.cleanText.includes('你好') && unknown.cleanText.includes('世界'), '未知标记两侧正文保留');
}

// ---- stripInternalMarkers 位置与保留 ----
{
  eq(stripInternalMarkers('[[TOOL:{"a":1}]]正文').trim(), '正文', '句首标记剥掉');
  eq(stripInternalMarkers('前[[EMO:calm]]后'), '前后', '句中标记剥掉');
  eq(stripInternalMarkers('正文[[BROWSER_ACTION: search query="x"]]'), '正文', '句尾标记剥掉');
  eq(stripInternalMarkers('正文[[BROWSER_ACT'), '正文', '未闭合尾巴剥掉');
  eq(stripInternalMarkers('参考 [[1]] 与 [[note]] 保留'), '参考 [[1]] 与 [[note]] 保留', '普通双括号保留');
  eq(stripInternalMarkers('流式残片 [['), '流式残片 ', '结尾孤儿 [[ 剥掉');
}

// ---- 流式跨 chunk ----
{
  const full = '正在查 [[BROWSER_ACTION: search query="约旦 天气" max_results=3]] 马上回来';
  for (let cut = 1; cut < full.length; cut += 1) {
    const stripper = createMarkerStreamStripper();
    const out = stripper.push(full.slice(0, cut)) + stripper.push(full.slice(cut)) + stripper.flush();
    ok(!out.includes('[[') && !out.includes('BROWSER'), `切分点 ${cut} 无标记残片`);
    ok(out.includes('正在查') && out.includes('马上回来'), `切分点 ${cut} 正文完整`);
  }
  // 三段切分，标记被切成三块
  const s2 = createMarkerStreamStripper();
  const out2 = s2.push('a[[BROW') + s2.push('SER_ACTION: search query="x"') + s2.push(']]b') + s2.flush();
  eq(out2, 'ab', '三段切分拼回干净');
  // 未闭合 flush
  const s3 = createMarkerStreamStripper();
  const out3 = s3.push('正文[[TOOL:{') + s3.flush();
  eq(out3, '正文', 'flush 剥未闭合尾巴');
}

// ---- parseTextToolCalls：标记 → 真工具调用 ----
{
  const parsed = parseTextToolCalls(screenshotReply);
  eq(parsed.toolCalls.length, 1, '执行引擎解析出 1 个工具调用');
  eq(parsed.toolCalls[0].name, 'web_research', '映射 web_research（服务端真执行+回喂）');
  eq((parsed.toolCalls[0].args as any).query, '约旦 天气', '工具 query 正确');
  ok(!parsed.cleanText.includes('[['), '执行引擎正文无标记');

  const onlyMarker = parseTextToolCalls('[[BROWSER_ACTION: search query="x"]]');
  eq(onlyMarker.cleanText, '', '只有标记时正文为空');
  eq(onlyMarker.toolCalls.length, 1, '只有标记时仍产出工具调用');

  const noMarker = parseTextToolCalls('普通回复，没有标记。');
  eq(noMarker.cleanText, '普通回复，没有标记。', '无标记文本原样');
  eq(noMarker.toolCalls.length, 0, '无标记无工具调用');

  const toolProto = parseTextToolCalls('[[TOOL:{"name":"web_research","args":{"query":"y"}}]]');
  eq(toolProto.toolCalls[0]?.name, 'web_research', '原 [[TOOL]] 协议不受影响');
}

// ---- 伙伴通道映射：可视化工具 ----
{
  const { actions } = parseActionMarkers(screenshotReply);
  const call = markerActionToCompanionToolCall(actions[0]);
  eq(call?.name, 'browser_and_search', '伙伴通道映射 browser_and_search（前端开小浏览器可视化）');
  eq((call?.args as any).query, '约旦 天气', '可视化 query 正确（状态行/工作台站点名来源）');
  eq((call?.args as any).mode, 'search', 'search 模式');

  const agentCall = markerActionToAgentToolCall(actions[0]);
  eq(agentCall?.name, 'web_research', '引擎通道映射 web_research');
}

// ---- 未执行声称改写 ----
{
  eq(neutralizePrematureActionClaims('查好了，这就给你报。', ['search']), '正在查，这就给你报。', '查好了→正在查');
  eq(neutralizePrematureActionClaims('已经查到了，结果是晴天。', ['search']), '正在查，结果是晴天。', '已经查到了→正在查');
  eq(neutralizePrematureActionClaims('打开了，你看。', ['open']), '正在打开，你看。', '打开了→正在打开');
  eq(neutralizePrematureActionClaims('查好了', []), '查好了', '无待执行动作不动正文');
  eq(neutralizePrematureActionClaims('今天天气不错', ['search']), '今天天气不错', '无关正文不动');
}

// ---- 渲染层兜底 ----
{
  const rendered = sanitizeAiPlainReply(screenshotReply, { preserveCodeBlocks: false });
  ok(!rendered.includes('BROWSER_ACTION') && !rendered.includes('[['), 'sanitizeAiPlainReply 剥标记');
  ok(rendered.includes('查好了'), '渲染层只剥标记不改声称（声称由服务端守卫）');

  const codeKept = sanitizeAiPlainReply('看代码：\n```js\nconst a = [[1]];\n```', { preserveCodeBlocks: true });
  ok(codeKept.includes('[[1]]'), '代码块内 [[1]] 保留');

  eq(stripInternalMarkersOnly('a [[BROWSER_ACTION: search query="x"]] b'), 'a  b', '窄过滤剥标记');
  eq(stripInternalMarkersOnly('السَّلَامُ عَلَيْكُمْ [[1]]'), 'السَّلَامُ عَلَيْكُمْ [[1]]', '窄过滤不动阿语正文');
  eq(stripInternalMarkersOnly('半截 [[BROW'), '半截 ', '窄过滤剥未闭合尾巴');
}

console.log(`browser-action-marker-leak: ${passed} assertions passed`);
