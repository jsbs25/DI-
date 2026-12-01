/**
 * 2026-11-30 token 降耗：工具路由 + 历史截断回归测试。
 * 1) 天气问句 → ≤4 工具且含 get_weather（方案验收口径）
 * 2) 含糊/无领域问句 → null（回退全量）
 * 3) 多领域问句（≥3 组）→ null（回退全量）
 * 4) 单领域问句 → 子集且只含该组工具
 * 5) 历史单条截断：≤1500 不动，>1500 保头保尾
 * 6) 路由子集里的工具名必须都是真实注册工具（防分组写错名字）
 * 运行：npx tsx scripts/test-tool-router.ts
 */
import { routeToolsForPrompt, TOOL_GROUPS } from '../server/ai/toolRouter.ts';
import { truncateHistoryContent, TEXT_AGENT_TOOL_NAMES } from '../server/ai/reasoningEngine.ts';
import { getToolDef } from '../server/ai/toolRegistry.ts';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

// 1) 天气问句
const weather = routeToolsForPrompt('安曼今天天气怎么样？');
check('天气问句返回子集', Array.isArray(weather), JSON.stringify(weather));
check('天气子集 ≤4 个工具', !!weather && weather.length <= 4, `n=${weather?.length}`);
check('天气子集含 get_weather', !!weather && weather.includes('get_weather'));

// 2) 含糊问句 → 全量
check('含糊问句回退全量', routeToolsForPrompt('你好，今天怎么样') === null);
check('空问句回退全量', routeToolsForPrompt('') === null);
check('纯闲聊回退全量', routeToolsForPrompt('陪我聊聊天吧') === null);

// 3) 多领域 → 全量（天气+音乐+电影+书 = 4 组）
check(
  '多领域问句回退全量',
  routeToolsForPrompt('先查天气，再放首歌，然后找部电影，最后打开我的书') === null
);

// 4) 单领域子集
const music = routeToolsForPrompt('放一首歌给我听');
check('音乐问句只给音乐工具', !!music && music.length === 2 && music.includes('control_music_player') && music.includes('search_music'), JSON.stringify(music));

const vps = routeToolsForPrompt('在云端电脑运行 date 命令');
check('VPS 问句含 vps_run_command', !!vps && vps.includes('vps_run_command'), JSON.stringify(vps));

const lib = routeToolsForPrompt('在我的图书馆里找一下这本书讲了什么');
check('图书馆问句含 search_library', !!lib && lib.includes('search_library'), JSON.stringify(lib));

// 两组并集仍裁剪（天气+查资料共享 web_research，不重复）
const two = routeToolsForPrompt('查一下最新天气');
check('两组问句仍返回子集', Array.isArray(two) && two.length <= 5, JSON.stringify(two));

// 5) 历史截断
const short = '短'.repeat(100);
check('短历史不截断', truncateHistoryContent(short) === short);
const long = '头'.repeat(1000) + '中'.repeat(2000) + '尾'.repeat(1000);
const cut = truncateHistoryContent(long);
check('长历史截断到约 1500+标注', cut.length < 1600, `len=${cut.length}`);
check('长历史保头', cut.startsWith('头'.repeat(100)));
check('长历史保尾', cut.endsWith('尾'.repeat(100)));
check('长历史带省略标注', cut.includes('中间省略'));

// 6) 分组工具名真实性：每个名字要么在文字侧清单，要么是已注册工具
const textNames = new Set(TEXT_AGENT_TOOL_NAMES);
for (const g of TOOL_GROUPS) {
  for (const t of g.tools) {
    check(`分组 ${g.name} 工具 ${t} 真实存在`, textNames.has(t) || Boolean(getToolDef(t)));
  }
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
