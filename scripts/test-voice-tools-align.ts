/**
 * 2026-11-29「把所有的工具接入语音」回归测试：
 * 1) 语音声明含文字侧对齐工具（vps×3、github×2、文件/记忆、工具中心、图书馆、语言）
 * 2) 预路由真浏览器守卫：说真浏览器 → 不抢先开小浏览器；没说 → 行为不变
 * 3) summarizeToolResultForModel 不吞文件正文/命令输出/图书馆原文
 * 运行：npx tsx scripts/test-voice-tools-align.ts
 */
import { toGeminiDeclarations, isServerVoiceTool } from '../server/ai/toolRegistry.ts';
import { summarizeToolResultForModel } from '../server/ai/reasoningEngine.ts';
import { parseInstantAgentAction } from '../src/utils/oneAgentController.ts';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

// 1) 语音声明对齐
const voiceDecls = toGeminiDeclarations('voice');
const names = new Set(voiceDecls.map((d) => d.name));
for (const n of [
  'vps_run_command', 'vps_browser_act', 'vps_net_diag',
  'github_read', 'github_write', 'workspace_files', 'memory_search',
  'generate_image_file', 'set_companion_avatar', 'set_reminder', 'download_file',
  'search_library', 'ask_book', 'read_section', 'make_study_cards', 'start_research', 'library_progress',
  'language_learning_status', 'language_arrange_review', 'language_analyze_writing',
  'language_explain_grammar', 'language_create_study_task', 'language_progress_report', 'language_from_book',
]) {
  check(`语音声明含 ${n}`, names.has(n) && isServerVoiceTool(n));
}
// 原语音工具仍在
for (const n of ['set_companion_emotion', 'open_browser', 'control_browser', 'get_weather', 'web_research']) {
  check(`原语音工具仍在 ${n}`, names.has(n));
}

// 2) 预路由真浏览器守卫
const realBrowser = parseInstantAgentAction('用你的真浏览器打开 https://api.ipify.org，把 IP 报给我', true);
check('说真浏览器 → 预路由不抢（null）', realBrowser === null, JSON.stringify(realBrowser));
const cloudBrowser = parseInstantAgentAction('用云端浏览器打开 GitHub 看看', true);
check('说云端浏览器 → 预路由不抢（null）', cloudBrowser === null, JSON.stringify(cloudBrowser));
const plainSearch = parseInstantAgentAction('帮我搜一下安曼的天气', true);
check('没说真浏览器 → 小浏览器行为不变', plainSearch?.type === 'browser_search', JSON.stringify(plainSearch));

// 3) 摘要不吞内容
const fileSummary = summarizeToolResultForModel('workspace_files', {
  ok: true,
  summary: '已读出文件 笔记.txt。',
  content: '这是文件正文第一行\n第二行内容',
});
check('workspace_files 正文进摘要', fileSummary.includes('这是文件正文第一行'), fileSummary.slice(0, 120));

const cmdSummary = summarizeToolResultForModel('vps_run_command', {
  ok: true,
  exitCode: 0,
  stdout: '1795944401\n',
  stderr: '',
  summary: '已在 VPS 云端容器运行 date +%s（退出码 0）。stdout：1795944401',
});
check('vps_run_command stdout 进摘要', cmdSummary.includes('1795944401'));

const browserSummary = summarizeToolResultForModel('vps_browser_act', {
  ok: true,
  title: 'api.ipify.org',
  finalUrl: 'https://api.ipify.org/',
  results: [{ type: 'extractText', ok: true, text: '153.75.84.29' }],
  summary: '真浏览器已打开 https://api.ipify.org/，1 个动作成功。',
});
check('vps_browser_act 提取文本进摘要', browserSummary.includes('153.75.84.29'));

const libSummary = summarizeToolResultForModel('search_library', {
  ok: true,
  results: [{ docTitle: '古兰经注释', chapterTitle: '第一章', page: 3, quote: '奉至仁至慈的真主之名' }],
  summary: '找到 1 段原文（来自《古兰经注释》等）。',
});
check('search_library 原文引用进摘要', libSummary.includes('奉至仁至慈的真主之名'));

const sectionSummary = summarizeToolResultForModel('read_section', {
  ok: true,
  docTitle: '测试书',
  sections: [{ chapterTitle: '第一章', page: 1, text: '章节正文内容在这里' }],
  summary: '已读出《测试书》1 段原文。',
});
check('read_section 章节原文进摘要', sectionSummary.includes('章节正文内容在这里'));

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
