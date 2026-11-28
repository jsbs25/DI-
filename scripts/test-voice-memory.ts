/**
 * 语音记忆对齐验证：同会话工具动作落库 → recall 查得到 → 重连上下文格式化带得上。
 * 运行：EARTH_ONE_AI_MEMORY_DB_FILE=/tmp/voice-mem-test.db npx tsx scripts/test-voice-memory.ts
 */
import { aiMemoryStore } from '../server/ai/memoryStore.ts';
import { executeVoiceServerTool } from '../server/ai/toolExecutor.ts';
import { buildCompanionSystemInstruction } from '../server/aiLiveTools.ts';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const uid = 'test_user_voice_mem';
const sess = aiMemoryStore.getOrCreateSession(uid, undefined, 'voice');
aiMemoryStore.appendMessage({ sessionId: sess.id, userId: uid, role: 'user', content: '帮我放一首周杰伦的歌', intent: 'voice_live' });
// 模拟 recordToolActivity 落库的工具动作行
aiMemoryStore.appendMessage({
  sessionId: sess.id,
  userId: uid,
  role: 'assistant',
  content: 'control_music_player action=play_query query=周杰伦 → ok=true action=play_query query=周杰伦',
  intent: 'voice_tool',
  model: 'gemini-3.8-live',
});
aiMemoryStore.appendMessage({ sessionId: sess.id, userId: uid, role: 'assistant', content: '好嘞，正在播放周杰伦的歌啦', intent: 'voice_live', model: 'gemini-3.8-live' });

// 1) recall 工具：问「刚才放谁的歌」应查到工具动作
const res = await executeVoiceServerTool(
  'recall_or_save_memory',
  { action: 'recall', queryOrContent: '刚才放谁的歌' },
  { memberNumber: '', uid, lang: 'zh', sessionId: sess.id, confirmed: true, sendToClient: () => {} } as any
);
const recent = (res?.recentActivity as Array<{ content: string; kind: string }>) || [];
check('recall 返回 recentActivity', recent.length > 0, `count=${recent.length}`);
check(
  'recentActivity 含放歌工具动作（周杰伦）',
  recent.some((r) => r.kind === 'tool_action' && r.content.includes('周杰伦')),
  JSON.stringify(recent.map((r) => r.content)).slice(0, 200)
);

// 2) 跨用户不串：另一个用户查不到
const res2 = await executeVoiceServerTool(
  'recall_or_save_memory',
  { action: 'recall', queryOrContent: '刚才放谁的歌' },
  { memberNumber: '', uid: 'someone_else', lang: 'zh', sessionId: '', confirmed: true, sendToClient: () => {} } as any
);
const recent2 = (res2?.recentActivity as Array<{ content: string }>) || [];
check('跨用户不串记忆', !recent2.some((r) => r.content.includes('周杰伦')), `count=${recent2.length}`);

// 3) 重连上下文：旧 formatRecentSessionContext 已在自主智能体重构中移除，
// 近期会话上下文现由 contextOrchestrator.prepareDialogueContext 注入
// （其行为由 oai 套件覆盖），此处不再单独断言格式化文本。

// 4) 系统指令（现行 6 参 API）：伙伴身份 + 记忆工具说明
const instruction = buildCompanionSystemInstruction('zh', null, [], '胖达');
check('系统指令含伙伴身份', instruction.includes('living companion'));
check('系统指令含记忆工具说明', instruction.includes('recall_or_save_memory'));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
