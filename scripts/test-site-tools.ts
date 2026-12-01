/**
 * 站内工具接入 + 实时动态测试（2026-12-01）：
 * 覆盖：activityLabel 人话标签（带真实参数、不露工具名）、六个新工具注册与开关、
 * 文字侧清单、意图路由分组、事实门背书族、handler 参数校验、tool_activity 事件下发。
 * 运行：npx tsx scripts/test-site-tools.ts
 */
import { activityDoneLabelForTool, activityLabelForTool } from '../server/ai/activityLabel.ts';
import { getToolDef, isAlignedToolSwitchOn, listTools } from '../server/ai/toolRegistry.ts';
import { SITE_TOOL_NAMES, TEXT_AGENT_TOOL_NAMES } from '../server/ai/reasoningEngine.ts';
import { routeToolsForPrompt } from '../server/ai/toolRouter.ts';
import { FACT_TOOL_FAMILIES } from '../server/ai/factGate.ts';
import {
  dictionaryLookupTool,
  importBookToShelfTool,
  saveWordToVocabTool,
  searchMusicTool,
  searchOpenCatalogTool,
  translateTextTool,
} from '../server/ai/siteTools.ts';
import { executeVoiceServerTool } from '../server/ai/toolExecutor.ts';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}`);
  }
}

console.log('— 实时动态标签 —');
check('天气带城市', activityLabelForTool('get_weather', { city: '安曼' }) === '正在查安曼的天气…');
check('查词带词', activityLabelForTool('dictionary_lookup', { word: 'الطهارة' }) === '正在查「الطهارة」…');
check('真浏览器带主机名', activityLabelForTool('vps_browser_act', { url: 'https://www.example.com/page' }) === '正在用真浏览器打开 example.com…');
check('读网页带主机名', activityLabelForTool('fetch_page_text', { url: 'https://news.site/a' }) === '正在读 news.site 上的内容…');
check('搜馆藏带关键词', activityLabelForTool('search_open_catalog', { query: 'كتاب الطهارة' }) === '正在开放馆藏里搜「كتاب الطهارة」…');
check('无参数退回人话', activityLabelForTool('get_weather', {}) === '正在查天气…');
check('未知工具不露名', activityLabelForTool('some_internal_tool', {}) === '正在处理…');
check('完成标签', activityDoneLabelForTool('get_weather', true) === '查天气好了');
check('失败标签', activityDoneLabelForTool('get_weather', false) === '查天气没成功');
check('标签不含工具名原文', !activityLabelForTool('dictionary_lookup', { word: 'x' }).includes('dictionary_lookup'));

console.log('— 工具注册 —');
for (const name of SITE_TOOL_NAMES) {
  const def = getToolDef(name);
  check(`${name} 已登记`, Boolean(def));
  check(`${name} 双通道`, Boolean(def && def.channels.includes('text') && def.channels.includes('voice')));
  check(`${name} 开关默认开`, isAlignedToolSwitchOn(name) === true);
}
check('语音清单含六工具', SITE_TOOL_NAMES.every((n) => listTools('voice').some((d) => d.name === n)));
check('文字清单含六工具', SITE_TOOL_NAMES.every((n) => TEXT_AGENT_TOOL_NAMES.includes(n)));

console.log('— 意图路由 —');
const namesOf = (subset: unknown) => {
  const arr = Array.isArray(subset) ? subset : [];
  return arr.map((d: any) => (typeof d === 'string' ? d : d?.name)).filter(Boolean) as string[];
};
check('查词问句路由到词典', namesOf(routeToolsForPrompt('الطهارة 是什么意思')).includes('dictionary_lookup'));
check('翻译问句路由到翻译', namesOf(routeToolsForPrompt('把这句翻译成阿拉伯语')).includes('translate_text'));
check('找书问句路由到馆藏', namesOf(routeToolsForPrompt('帮我找一本讲洁净的书')).includes('search_open_catalog'));
check('找歌问句路由到搜歌', namesOf(routeToolsForPrompt('找一首周杰伦的歌')).includes('search_music'));
check('存生词问句路由到存词', namesOf(routeToolsForPrompt('把这个单词存进生词本')).includes('save_word_to_vocab'));

console.log('— 事实门背书族 —');
check('book 族含查词', FACT_TOOL_FAMILIES.book.includes('dictionary_lookup'));
check('book 族含馆藏搜索', FACT_TOOL_FAMILIES.book.includes('search_open_catalog'));
check('userdata 族含存生词', FACT_TOOL_FAMILIES.userdata.includes('save_word_to_vocab'));

console.log('— handler 参数校验（不联网） —');
const r1 = await dictionaryLookupTool({});
check('查词无词报错', r1.ok === false);
const r2 = await translateTextTool({});
check('翻译无文报错', r2.ok === false);
const r3 = await searchOpenCatalogTool({});
check('搜馆藏无词报错', r3.ok === false);
const r4 = await searchMusicTool({});
check('搜歌无词报错', r4.ok === false);
const r5 = await importBookToShelfTool({ source: 'gutenberg', externalId: '84' }, {});
check('导入未登录拒绝', r5.ok === false && String(r5.error).includes('登录'));
const r6 = await importBookToShelfTool({ source: 'shamela', externalId: 'x' }, { authUserId: 'u1' });
check('导入黑名单源拒绝', r6.ok === false);
const r7 = await importBookToShelfTool({ source: 'not-a-source' }, { authUserId: 'u1' });
check('导入未知源拒绝', r7.ok === false);
const r8 = await saveWordToVocabTool({ word: 'كتاب' }, {});
check('存生词未登录拒绝', r8.ok === false && String(r8.error).includes('登录'));

console.log('— tool_activity 事件 —');
const events: any[] = [];
const res = await executeVoiceServerTool('dictionary_lookup', {}, {
  uid: 'test',
  lang: 'zh',
  sendToClient: (p: Record<string, unknown>) => events.push(p),
} as any);
check('执行返回错误包', Boolean(res && res.ok === false));
const started = events.find((e) => e.type === 'tool_activity' && e.phase === 'started');
const done = events.find((e) => e.type === 'tool_activity' && e.phase === 'done');
check('started 事件带人话标签', Boolean(started && typeof started.label === 'string' && started.label.includes('查词')));
check('done 事件带结果标签', Boolean(done && typeof done.label === 'string' && done.label.includes('没成功')));
check('事件不露内部标记', events.every((e) => !String(e.label || '').includes('BROWSER_ACTION')));

console.log(`\n结果：${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);
