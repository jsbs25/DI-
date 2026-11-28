/**
 * 语音记忆对齐验证：同会话工具动作落库 → recall 查得到 → 重连上下文格式化带得上。
 * 运行：EARTH_ONE_AI_MEMORY_DB_FILE=/tmp/voice-mem-test.db npx tsx scripts/test-voice-memory.ts
 */
import { aiMemoryStore } from '../server/ai/memoryStore.ts';
import { executeVoiceServerTool } from '../server/ai/toolExecutor.ts';
import { buildCompanionSystemInstruction, formatRecentSessionContext } from '../server/aiLiveTools.ts';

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
  { memberNumber: '', uid, lang: 'zh', sessionId: sess.id, sendToClient: () => {} } as any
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
  { memberNumber: '', uid: 'someone_else', lang: 'zh', sessionId: '', sendToClient: () => {} } as any
);
const recent2 = (res2?.recentActivity as Array<{ content: string }>) || [];
check('跨用户不串记忆', !recent2.some((r) => r.content.includes('周杰伦')), `count=${recent2.length}`);

// 3) 重连上下文格式化：会话消息 + 内存动作日志
const msgs = aiMemoryStore.getSessionMessages(uid, sess.id, 30);
const ctxText = formatRecentSessionContext(msgs, [{ at: Date.now(), text: 'generate_image prompt=小猫 → ok=true imageDisplayedInChat=true' }]);
check('重连上下文含工具动作', ctxText.includes('[工具动作]') && ctxText.includes('周杰伦'));
check('重连上下文含内存动作日志', ctxText.includes('generate_image'));
check('重连上下文含用户原话', ctxText.includes('用户说过：帮我放一首周杰伦的歌'));

// 4) 系统指令带上最近上下文 + 记忆铁律
const instruction = buildCompanionSystemInstruction('zh', null, [], '胖达', undefined, undefined, ctxText);
check('系统指令含 RECENT CONVERSATION & ACTIONS', instruction.includes('RECENT CONVERSATION & ACTIONS'));
check('系统指令含记忆铁律', instruction.includes('MEMORY QUESTIONS'));
check('系统指令含具体动作（周杰伦）', instruction.includes('周杰伦'));

// 5) 不传 recentSessionContext 时不出现该段（旧行为不变）
const instructionOld = buildCompanionSystemInstruction('zh', null, [], '胖达');
check('不传上下文时无 RECENT 内容段', !instructionOld.includes('these REALLY happened'));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
