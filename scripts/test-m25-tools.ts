/**
 * 工具中心补齐 · 定向测试（不启完整服务）：
 * - 新工具登记（toolRegistry）+ 参数校验 + 分级/超时/配额
 * - 文字侧清单开关门（ONE_AI_TOOLBOX 关时新工具不出现、开时出现；语音全量对齐后 55 工具）
 * - handler 直测：set_reminder（.ics 生成+坏时间拒绝）、download_file（有/无文件）、
 *   set_companion_avatar（现成图存档+store 记录+缺参拒绝）、generate_image_file（空描述拒绝+真调冒烟）
 * - Cloudflare 表单存取（打码不泄露、表单优先、未配置不启用）
 * - 审计落表（ai_tool_audit 有新工具记录）
 * - 回滚：开关全关时文字侧清单与补齐前一致
 * 运行：npx tsx scripts/test-m25-tools.ts
 */
import fs from 'node:fs';
import path from 'node:path';

process.env.EARTH_ONE_DATA_DIR = '/tmp/m25-tools-data';
// DATA_FILE 默认落在 DATA_DIR 上级（/tmp/server_data.json），旧运行残留的 Cloudflare
// 假凭据会串进来；显式指到本测试目录并整目录清掉（2026-11-29 第2批⑧刷新）
process.env.EARTH_ONE_DATA_FILE = '/tmp/m25-tools-data/server_data.json';
fs.rmSync('/tmp/m25-tools-data', { recursive: true, force: true });
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_ACCOUNT_ID;
// 开关默认已全开（Boss 2026-11-28「都开了」），关状态必须显式写 '0'，删 env 不再等于关
process.env.ONE_AI_TOOLBOX = '0';
process.env.ONE_AI_TEACHER_DISTILL = '0';

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

const reg = await import('../server/ai/toolRegistry.ts');
const re = await import('../server/ai/reasoningEngine.ts');
const { oneAiDb } = await import('../server/oneAi/db.ts');
const { executeVoiceServerTool } = await import('../server/ai/toolExecutor.ts');
const { store } = await import('../server/store.ts');
const imgGen = await import('../server/aiImageGenerator.ts');

const NEW_TOOLS = ['generate_image_file', 'set_companion_avatar', 'set_reminder', 'download_file'];

// ---------- 工具登记与校验 ----------
console.log('[工具登记]');
for (const name of NEW_TOOLS) {
  const def = reg.getToolDef(name);
  check(`${name} 已登记`, Boolean(def), def ? `executor=${def.executor} channels=${def.channels.join('/')}` : '');
  // 语音全量补齐（PR #235）后四工具文字+语音双通道，不再是仅文字侧（2026-11-29 第2批⑧刷新）
  check(`${name} 服务端执行+文字语音双通道`, Boolean(def && def.executor === 'server' && def.channels.includes('text') && def.channels.includes('voice')));
}
check('generate_image_file 缺 prompt 被拦', reg.validateToolCallByName('generate_image_file', {}).ok === false);
check('generate_image_file 合法参数通过', reg.validateToolCallByName('generate_image_file', { prompt: '一只猫', aspectRatio: '1:1' }).ok === true);
check('generate_image_file 类型错误被拦', reg.validateToolCallByName('generate_image_file', { prompt: 123 }).ok === false);
check('set_reminder 缺 startISO 被拦', reg.validateToolCallByName('set_reminder', { title: '交作业' }).ok === false);
check('set_reminder 合法参数通过', reg.validateToolCallByName('set_reminder', { title: '交作业', startISO: '2026-11-29T09:00:00+03:00' }).ok === true);
check('download_file 缺 name 被拦', reg.validateToolCallByName('download_file', {}).ok === false);
check('download_file 只读分级', reg.getToolDef('download_file')?.sideEffect === 'read');
check('generate_image_file 写分级+60s 超时', reg.getToolDef('generate_image_file')?.sideEffect === 'write' && reg.getToolDef('generate_image_file')?.timeoutMs === 60000);
check('新工具均不需确认（无发送/删除/拨号）', NEW_TOOLS.every((n) => !reg.getToolDef(n)?.requiresConfirm && !reg.getToolDef(n)?.requiresConfirmFor));
check('语音 generate_image 仍客户端执行（语音链路不变）', reg.getToolDef('generate_image')?.executor === 'client');
check('语音 make_video 仍客户端执行（语音链路不变）', reg.getToolDef('make_video')?.executor === 'client');
// 语音全量对齐后声明 55 个（原 31 手写 + 24 对齐，与 verify-tool-registry 口径一致）；
// toGeminiDeclarations 受 TOOLBOX/DISTILL 开关影响，计数前先全开、测完恢复关
process.env.ONE_AI_TOOLBOX = '1';
process.env.ONE_AI_TEACHER_DISTILL = '1';
check('语音声明 55 个（全量对齐后）', reg.toGeminiDeclarations('voice').length === 55, `count=${reg.toGeminiDeclarations('voice').length}`);
process.env.ONE_AI_TOOLBOX = '0';
process.env.ONE_AI_TEACHER_DISTILL = '0';
check('make_video 说明写清非真文生视频', String(reg.getToolDef('make_video')?.description || '').includes('not true text-to-video'));

// ---------- 开关门 / 回滚 ----------
console.log('[开关门与回滚]');
const offNames = re.listTextAgentTools().map((d) => d.name);
check('ONE_AI_TOOLBOX 关：新工具不进清单', NEW_TOOLS.every((n) => !offNames.includes(n)), `list=${offNames.length}`);
check('开关全关：里程碑⑤工具也不进清单', ['github_read', 'workspace_files', 'memory_search'].every((n) => !offNames.includes(n)));
check('开关全关：原有文字工具仍在', ['web_research', 'create_file', 'generate_image', 'make_video', 'device_action'].every((n) => offNames.includes(n)));
process.env.ONE_AI_TOOLBOX = '1';
const onNames = re.listTextAgentTools().map((d) => d.name);
check('ONE_AI_TOOLBOX 开：新工具进清单', NEW_TOOLS.every((n) => onNames.includes(n)), `list=${onNames.length}`);
check('ONE_AI_TOOLBOX 开：不带出里程碑⑤工具', ['github_read', 'workspace_files', 'memory_search'].every((n) => !onNames.includes(n)));
process.env.ONE_AI_TOOLBOX = '0';
check('关回开关：清单恢复', NEW_TOOLS.every((n) => !re.listTextAgentTools().map((d) => d.name).includes(n)));

// ---------- Cloudflare 表单（未配置不启用 + 打码） ----------
console.log('[Cloudflare 表单]');
const masked0 = store.getCloudflareImageSettingsMasked();
check('未配置：configured=false', masked0.configured === false && masked0.hasApiToken === false, JSON.stringify(masked0));
check('未配置：creds 为空（节点不启用）', store.cloudflareImageCreds().apiToken === '' && store.cloudflareImageCreds().accountId === '');
const poolStatus = imgGen.getFreeImagePoolStatus();
check('图片池状态含 Pollinations 免密钥节点', poolStatus.some((n: any) => n.id === 'pollinations_free' && n.configured === true));
check('图片池状态 Cloudflare 未配置如实标 unconfigured', poolStatus.some((n: any) => n.id === 'workers_ai_flux' && n.status === 'unconfigured'));

// ---------- handler 直测 ----------
console.log('[工具 handler]');
// confirmed:true 按生产口径（语音通道 aiLiveWs 传 true；文字通道经确认门后同样传 true），
// 否则 Sentinel 会把 write 分级工具拦成 needs_confirm（2026-11-29 第2批⑧刷新）
const toolCtx: any = { uid: 'm25-tool-user', lang: 'zh', urlProfileKey: 'm25tooluser01', sessionId: 'm25-sess', confirmed: true, sendToClient: () => {} };
const wsDir = path.resolve(process.cwd(), 'data', 'ai-files', 'anon_m25tooluser01');

// set_reminder
const r1 = await executeVoiceServerTool('set_reminder', { title: '交作业', startISO: '2026-11-29T09:00:00+03:00', note: '阿拉伯语作业' }, toolCtx);
check('set_reminder 生成成功', r1?.ok === true && typeof r1.downloadUrl === 'string' && String(r1.fileName).endsWith('.ics'), JSON.stringify(r1).slice(0, 160));
const icsText = r1?.fileName ? fs.readFileSync(path.join(wsDir, String(r1.fileName)), 'utf8') : '';
check('set_reminder .ics 内容正确', icsText.includes('BEGIN:VCALENDAR') && icsText.includes('SUMMARY:交作业') && icsText.includes('DTSTART:20261129T060000Z'), icsText.slice(0, 120).replace(/\r/g, ''));
const r2 = await executeVoiceServerTool('set_reminder', { title: 'x', startISO: '不是时间' }, toolCtx);
check('set_reminder 坏时间如实拒绝', r2?.ok === false && String(r2.error || '').includes('ISO'));

// download_file
const d1 = await executeVoiceServerTool('download_file', { name: String(r1?.fileName || '') }, toolCtx);
check('download_file 已有文件给链接', d1?.ok === true && String(d1.downloadUrl || '').includes('/api/ai/files/'), JSON.stringify(d1).slice(0, 140));
const d2 = await executeVoiceServerTool('download_file', { name: '不存在的文件.txt' }, toolCtx);
check('download_file 无文件如实报错', d2?.ok === false);

// set_companion_avatar（现成图路径）
const w0 = await executeVoiceServerTool('workspace_files', { action: 'write', name: 'my-look.png', content: 'fake-png-bytes-for-plumbing-test' }, toolCtx);
check('前置：写入测试图', w0?.ok === true);
const a1 = await executeVoiceServerTool('set_companion_avatar', { fileName: 'my-look.png' }, toolCtx);
check('set_companion_avatar 现成图存档', a1?.ok === true && String(a1.fileName || '').startsWith('companion-avatar'), JSON.stringify(a1).slice(0, 160));
// 第2批⑤事件名对齐后前端真会拉图校准上身，回包改如实说明已推送页面（2026-11-29 刷新）
check('set_companion_avatar 回包如实说明已推送页面校准', String(a1?.note || '').includes('校准'));
check('set_companion_avatar store 有记录', store.getCompanionAvatar('m25-tool-user')?.fileName === a1?.fileName);
const a2 = await executeVoiceServerTool('set_companion_avatar', {}, toolCtx);
check('set_companion_avatar 缺参拒绝', a2?.ok === false);
const a3 = await executeVoiceServerTool('set_companion_avatar', { fileName: 'nope.png' }, toolCtx);
check('set_companion_avatar 无此图拒绝', a3?.ok === false);

// generate_image_file 空描述（不触网）
const g0 = await executeVoiceServerTool('generate_image_file', { prompt: '   ' }, toolCtx);
check('generate_image_file 空描述拒绝', g0?.ok === false);

// generate_image_file 真调冒烟（Pollinations 免密钥；沙箱网络受限时如实记录，不硬失败）
console.log('[生图冒烟] 真调 Pollinations（可能等数十秒）…');
const smokeStart = Date.now();
const g1 = await executeVoiceServerTool('generate_image_file', { prompt: 'a cute panda eating bamboo, soft light', aspectRatio: '1:1' }, toolCtx);
const smokeMs = Date.now() - smokeStart;
if (g1?.ok === true) {
  const saved = path.join(wsDir, String(g1.fileName || ''));
  check('生图冒烟：真出图并存文件', fs.existsSync(saved) && fs.statSync(saved).size > 2000, `file=${g1.fileName} size=${g1.size} engine=${g1.engine} ${smokeMs}ms`);
  check('生图冒烟：回包带下载链接', String(g1.downloadUrl || '').includes('/api/ai/files/'));
} else {
  console.log(`  WARN 生图冒烟未出图（${smokeMs}ms）：${String(g1?.error || 'unknown').slice(0, 200)}`);
  check('生图冒烟：失败时诚实报错且不造假文件', typeof g1?.error === 'string' && !g1?.fileName);
}

// ---------- Cloudflare 表单存取（在生图冒烟之后，避免假凭据干扰冒烟链路） ----------
console.log('[Cloudflare 表单存取]');
store.setCloudflareImageSettings({ apiToken: 'test-token-not-real', accountId: 'test-account-id' });
const masked1 = store.getCloudflareImageSettingsMasked();
check('保存后 configured=true', masked1.configured === true && masked1.hasApiToken === true);
check('打码接口不泄露 token', !JSON.stringify(masked1).includes('test-token-not-real'));
check('表单优先于环境变量', store.cloudflareImageCreds().apiToken === 'test-token-not-real');
store.cloudflareImageSettings = { apiToken: '', accountId: '' };
check('清空后恢复未配置', store.getCloudflareImageSettingsMasked().configured === false);

// ---------- 审计 ----------
console.log('[审计]');
const audit = oneAiDb.listToolAudit(50);
for (const name of ['set_reminder', 'download_file', 'set_companion_avatar', 'generate_image_file']) {
  const rows = audit.filter((a: any) => a.tool_name === name);
  check(`${name} 审计有记录`, rows.length >= 1, `rows=${rows.length}`);
}
check('审计不含假 token', !JSON.stringify(audit).includes('test-token-not-real'));

// 清理测试工作区文件（data/ai-files 下的测试作用域）
fs.rmSync(wsDir, { recursive: true, force: true });

console.log(`\n=== m25-tools: ${pass} pass / ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
