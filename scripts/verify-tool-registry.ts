/**
 * 里程碑①验收脚本：语音工具清单开/关两种形态逐字一致 + 参数校验 + 确定性工具回归。
 * 运行：npx tsx scripts/verify-tool-registry.ts
 */
import { AI_COMPANION_TOOLS } from '../server/aiLiveTools.ts';
import {
  DETERMINISTIC_TOOL_NAMES,
  VOICE_TOOL_DEFS,
  filterValidClientActions,
  getToolDef,
  isServerVoiceTool,
  toGeminiDeclarations,
  validateToolCallByName,
} from '../server/ai/toolRegistry.ts';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const keys = Object.keys(v as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

// 1) 声明 diff：注册表生成 vs 手写数组
// 2026-11-29 语音全量对齐后：生成声明 = 原语音工具（与手写数组逐字一致）+ 对齐的
// 文字侧服务端工具（vps×3、github×2、workspace_files、memory_search、工具中心×4、
// 图书馆×6、语言×7，共 24 个，开关默认全开）。手写数组仍只保留原语音工具。
const generated = toGeminiDeclarations('voice');
const generatedByName = new Map(generated.map((t) => [t.name, t]));
check(
  '手写工具全部在生成声明里',
  AI_COMPANION_TOOLS.every((t) => generatedByName.has(t.name)),
  `${generated.length} vs ${AI_COMPANION_TOOLS.length}`
);
check(
  '手写工具顺序一致（相对顺序）',
  generated.filter((t) => AI_COMPANION_TOOLS.some((a) => a.name === t.name)).map((t) => t.name).join(',') ===
    AI_COMPANION_TOOLS.map((t) => t.name).join(',')
);
let diffCount = 0;
for (let i = 0; i < AI_COMPANION_TOOLS.length; i += 1) {
  const a = stableStringify(AI_COMPANION_TOOLS[i]);
  const b = stableStringify(generatedByName.get(AI_COMPANION_TOOLS[i].name));
  if (a !== b) {
    diffCount += 1;
    console.log(`  DIFF ${AI_COMPANION_TOOLS[i].name}`);
    console.log(`    handwritten: ${a.slice(0, 300)}`);
    console.log(`    generated:   ${b.slice(0, 300)}`);
  }
}
check('原语音工具声明逐字一致（深比较）', diffCount === 0, diffCount ? `${diffCount} 处不一致` : '');
const ALIGNED_VOICE_TOOLS = [
  'vps_run_command', 'vps_browser_act', 'vps_net_diag',
  'github_read', 'github_write', 'workspace_files', 'memory_search',
  'generate_image_file', 'set_companion_avatar', 'set_reminder', 'download_file',
  'search_library', 'ask_book', 'read_section', 'make_study_cards', 'start_research', 'library_progress',
  'language_learning_status', 'language_arrange_review', 'language_analyze_writing',
  'language_explain_grammar', 'language_create_study_task', 'language_progress_report', 'language_from_book',
];
check(
  '语音已对齐文字侧工具（24 个）',
  ALIGNED_VOICE_TOOLS.every((n) => generatedByName.has(n)),
  ALIGNED_VOICE_TOOLS.filter((n) => !generatedByName.has(n)).join(',')
);

// 2) 服务端/客户端分工与现状一致
const expectedServer = [
  'check_partner_activity',
  'send_to_partner',
  'set_companion_emotion',
  'recall_or_save_memory',
  'lookup_live_knowledge',
  'create_file',
  // Boss 2026-11-30 定版：web_agent/web_submit（抓取冒充浏览）已删，AI 干活只走 VPS 真浏览器
  'web_research',
  // 2026-11-28 新增：天气专用工具（复用 environmentWeather，问天气先调它）
  'get_weather',
];
check(
  '服务端工具集一致',
  expectedServer.every((n) => isServerVoiceTool(n)) &&
    VOICE_TOOL_DEFS.filter((d) => d.executor === 'server').length === expectedServer.length
);
check(
  '对齐工具均为服务端语音工具',
  ALIGNED_VOICE_TOOLS.every((n) => isServerVoiceTool(n)),
  ALIGNED_VOICE_TOOLS.filter((n) => !isServerVoiceTool(n)).join(',')
);

// 3) 参数校验
check('合法参数通过', validateToolCallByName('navigate_to_space', { space: 'library' }).ok);
check('缺必填被拦', !validateToolCallByName('navigate_to_space', {}).ok);
check('空字符串必填被拦', !validateToolCallByName('web_research', { query: '  ' }).ok);
check('类型错误被拦', !validateToolCallByName('control_music_player', { action: 'set_volume', volume: '80' }).ok);
check('额外字段放行', validateToolCallByName('open_book_action', { query: 'x', action: 'read' }).ok);
check('未知工具被拦', !validateToolCallByName('no_such_tool', {}).ok);
check('无必填工具空参通过', validateToolCallByName('control_appearance', {}).ok);
check('夫妻工具标记', getToolDef('send_to_partner')?.coupleOnly === true && getToolDef('check_partner_activity')?.coupleOnly === true);

// 4) 确定性工具产出样本全部通过校验（回归：校验不得误伤现状产出）
const deterministicSamples: Array<{ name: string; args: Record<string, unknown> }> = [
  { name: 'control_appearance', args: { theme: 'dark' } },
  { name: 'control_appearance', args: { language: 'en' } },
  { name: 'navigate_to_space', args: { space: 'library' } },
  { name: 'control_music_player', args: { action: 'play_query', query: '周杰伦' } },
  { name: 'control_music_player', args: { action: 'pause' } },
  { name: 'watch_cinema_video', args: { query: '纪录片', platform: 'all', autoPlay: true } },
  { name: 'open_book_action', args: { query: '阿拉伯语', action: 'read' } },
  { name: 'browser_and_search', args: { mode: 'search', query: '天气' } },
  { name: 'search_movies', args: { query: '周星驰 喜剧' } },
  { name: 'control_earth_globe', args: { action: 'fly_to', lat: 31.95, lng: 35.93, placeName: 'Amman' } },
];
check(
  '确定性工具样本全过校验',
  deterministicSamples.every((s) => DETERMINISTIC_TOOL_NAMES.has(s.name) && validateToolCallByName(s.name, s.args).ok)
);

// 5) clientActions 过滤
const filtered = filterValidClientActions([
  { type: 'open_book', query: 'x' },
  { type: 'totally_unknown_action' },
  { type: 'couple_call', video: true },
  { type: 'set_theme', theme: 'dark' },
] as any[]);
check('clientActions 未知类型被过滤', filtered.length === 3 && !filtered.some((a: any) => a.type === 'totally_unknown_action'));

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
