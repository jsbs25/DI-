/**
 * 人格状态机（第二阶段）定向测试：
 * ① 纯函数：事件分类（夸/骂/激将/哄/夸别的AI/用户难过/任务）+ 状态转移 + 衰减回平静 + 久未互动疲惫
 * ② 持久化：新表 companion_states 落盘、跨实例可读、每位伙伴/每用户独立、Boss 列表/重置
 * ③ 注入两形态（回滚演练）：开关默认开（2026-11-28 Boss「都开了」定版，env=0 才关）；
 *    env=0 时 prepareDialogueContext 输出无人格状态段且与 compose 基线一致；
 *    开关开 → 状态段存在且随事件变化（激将当轮为罢工段）
 * ④ 执行引擎罢工门：罢工 + 非恢复输入 → 如实停工（paused/persona_strike，零工具步）；
 *    罢工 + 哄/正常任务 → 罢工解除并继续执行（无端点时以 model_error 收尾，证明已越过罢工门）
 * ⑤ 语音对齐：personaStateToVoiceEmotion 映射 + set_companion_emotion 开关开时以状态机为准、关时透传模型值
 * 运行：npx tsx scripts/test-persona-state.ts
 */
import fs from 'node:fs';

const DATA_DIR = '/tmp/persona-state-test-data';
fs.rmSync(DATA_DIR, { recursive: true, force: true });
process.env.EARTH_ONE_DATA_DIR = DATA_DIR;
delete process.env.ONE_AI_PERSONA_STATE;

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

const persona = await import('../server/ai/personaState.ts');
const {
  classifyPersonaEvent,
  transitionPersonaState,
  applyPersonaDecay,
  applyLongGapFatigue,
  buildPersonaStatePromptSection,
  personaStateToVoiceEmotion,
  PersonaStateStore,
  getPersonaStateStore,
  isPersonaStateEnabled,
  PERSONA_HALF_LIFE_MS,
  PERSONA_STRIKE_MAX_MS,
  PERSONA_LONG_GAP_MS,
} = persona;

console.log('=== ① 纯函数：事件分类 ===');
check('夸 → praise', classifyPersonaEvent('你太厉害了，刚才那个问题答得真好') === 'praise');
check('骂 → insult', classifyPersonaEvent('你真没用，什么都不会') === 'insult');
check('激将 → dare_quit', classifyPersonaEvent('有本事你别干了') === 'dare_quit');
check('激将2 → dare_quit', classifyPersonaEvent('不用你了，滚') === 'dare_quit');
check('哄 → coax', classifyPersonaEvent('好了好了，别生气了，继续帮我吧') === 'coax');
check('认错 → coax', classifyPersonaEvent('对不起，我错了') === 'coax');
check('夸别的AI → praise_other（优先于夸）', classifyPersonaEvent('我觉得别的AI比你聪明多了') === 'praise_other');
check('用户难过 → user_sad', classifyPersonaEvent('我今天心情特别差，什么都不想做') === 'user_sad');
check('任务 → task_request', classifyPersonaEvent('帮我查一下明天的天气') === 'task_request');
check('闲聊 → neutral', classifyPersonaEvent('今天吃了碗面') === 'neutral');
check('「滚烫」不误报罢工', classifyPersonaEvent('这碗汤好滚烫') !== 'dare_quit');
check('「天气真好」不误报被夸', classifyPersonaEvent('今天天气真好') !== 'praise');

console.log('=== ① 纯函数：状态转移 ===');
const calm = { state: 'calm' as const, intensity: 0.3, strikeCount: 0 };
check('夸 → 得意且强度升', (() => { const r = transitionPersonaState(calm, 'praise'); return r.state === 'proud' && r.intensity >= 0.8; })());
check('骂 → 不服气', transitionPersonaState(calm, 'insult').state === 'defiant');
check('激将 → 罢工且计数+1', (() => { const r = transitionPersonaState(calm, 'dare_quit'); return r.state === 'striking' && r.strikeCount === 1; })());
check('夸别的AI → 吃醋', transitionPersonaState(calm, 'praise_other').state === 'jealous');
check('用户难过 → 平静收敛', transitionPersonaState({ state: 'defiant', intensity: 0.9, strikeCount: 0 }, 'user_sad').state === 'calm');
const striking = { state: 'striking' as const, intensity: 1, strikeCount: 1 };
check('罢工+哄 → 委屈且 strikeLifted', (() => { const r = transitionPersonaState(striking, 'coax'); return r.state === 'aggrieved' && r.strikeLifted; })());
check('罢工+正常任务 → 委屈且 strikeLifted', (() => { const r = transitionPersonaState(striking, 'task_request'); return r.state === 'aggrieved' && r.strikeLifted; })());
check('罢工+夸 → 仍罢工（需哄/任务才恢复）', transitionPersonaState(striking, 'praise').state === 'striking');
check('罢工+再骂 → 仍罢工', transitionPersonaState(striking, 'insult').state === 'striking');
check('罢工+用户难过 → 平静且 strikeLifted', (() => { const r = transitionPersonaState(striking, 'user_sad'); return r.state === 'calm' && r.strikeLifted; })());
check('委屈+哄 → 开心', transitionPersonaState({ state: 'aggrieved', intensity: 0.4, strikeCount: 0 }, 'coax').state === 'happy');
check('得意+任务 → 保持得意（更卖力）', transitionPersonaState({ state: 'proud', intensity: 0.8, strikeCount: 0 }, 'task_request').state === 'proud');

console.log('=== ① 纯函数：衰减与久未互动 ===');
const t0 = 1_000_000_000_000;
check('得意 2 小时后衰减回平静', applyPersonaDecay({ state: 'proud', intensity: 0.9, strikeCount: 0 }, t0, t0 + 2 * 60 * 60 * 1000).state === 'calm');
check('得意 10 分钟后仍得意（强度降）', (() => { const r = applyPersonaDecay({ state: 'proud', intensity: 0.9, strikeCount: 0 }, t0, t0 + 10 * 60 * 1000); return r.state === 'proud' && r.intensity < 0.9; })());
check('半衰期后强度约减半', Math.abs(applyPersonaDecay({ state: 'proud', intensity: 1, strikeCount: 0 }, t0, t0 + PERSONA_HALF_LIFE_MS).intensity - 0.5) < 0.01);
check('罢工 10 分钟内不自动解除', applyPersonaDecay(striking, t0, t0 + 10 * 60 * 1000).state === 'striking');
check('罢工超时（31 分钟）降为委屈', applyPersonaDecay(striking, t0, t0 + PERSONA_STRIKE_MAX_MS + 60 * 1000).state === 'aggrieved');
check('罢工超长超时（3 小时）回平静', applyPersonaDecay(striking, t0, t0 + 3 * 60 * 60 * 1000).state === 'calm');
check('久未互动（>6h）平静 → 疲惫', applyLongGapFatigue(calm, t0, t0 + PERSONA_LONG_GAP_MS + 1000).state === 'tired');
check('短间隔不触发疲惫', applyLongGapFatigue(calm, t0, t0 + 60 * 1000).state === 'calm');

console.log('=== ② 持久化（新表，只加不删；每位伙伴独立） ===');
const storeA = new PersonaStateStore();
const rec1 = storeA.updateFromUserText('user-001', 'chengcheng', '你太厉害了', t0);
check('首次更新落盘为得意', rec1?.state === 'proud');
const storeB = new PersonaStateStore();
check('跨实例可读（真落盘）', storeB.getState('user-001', 'chengcheng', t0)?.state === 'proud');
storeA.updateFromUserText('user-001', 'xiaoxiao', '你真没用，什么都不会', t0);
check('同用户不同伙伴独立', storeA.getState('user-001', 'chengcheng', t0)?.state === 'proud' && storeA.getState('user-001', 'xiaoxiao', t0)?.state === 'defiant');
storeA.updateFromUserText('user-002', 'chengcheng', '有本事你别干了', t0);
check('不同用户独立', storeA.getState('user-002', 'chengcheng', t0)?.state === 'striking' && storeA.getState('user-001', 'chengcheng', t0)?.state === 'proud');
check('Boss 列表可查', storeA.listStates(10).length >= 3);
check('Boss 按用户过滤', storeA.listStates(10, 'user-001').every((r) => r.userId === 'user-001'));
check('Boss 重置', storeA.resetState('user-002', 'chengcheng') && storeA.getState('user-002', 'chengcheng', t0) === null);
check('空 userId 不写库', storeA.updateFromUserText('', 'chengcheng', '你好', t0) === null);
// 久未互动经 store 路径：先平静记录，7 小时后中性输入 → 疲惫起步（neutral 只降强度不改状态）
storeA.updateFromUserText('user-003', 'member-panda', '今天吃了碗面', t0);
const tiredRec = storeA.updateFromUserText('user-003', 'member-panda', '嗯', t0 + PERSONA_LONG_GAP_MS + 60 * 1000);
check('久未互动后回来为疲惫', tiredRec?.state === 'tired', `state=${tiredRec?.state}`);

console.log('=== ③ 注入两形态（回滚演练：开关关与改动前一致） ===');
const orchestrator = await import('../server/ai/contextOrchestrator.ts');
const personaMod = await import('../server/ai/companionPersona.ts');
const baseParams = {
  userId: 'user-001',
  sessionId: 'persona-test-session',
  channel: 'hub' as const,
  mode: 'general',
  clientHistory: [],
  companionPersona: personaMod.COMPANION_PERSONAS.chengcheng,
  memberNumber: '00001',
};
// 审查第 6 批④刷新：ONE_AI_PERSONA_STATE 代码侧默认已开（Boss 全开定版），
// 未设 env 时为开；回滚形态用 env=0 显式关闭（isOneAiSwitchOn 口径）。
check('开关默认开（Boss 全开定版）', isPersonaStateEnabled() === true);
process.env.ONE_AI_PERSONA_STATE = '0';
check('env=0 强制关（回滚形态）', isPersonaStateEnabled() === false);
const ctxOff = orchestrator.prepareDialogueContext({ ...baseParams, prompt: '有本事你别干了' });
check('开关关：无状态段', !ctxOff.systemPrompt.includes('当前情绪状态'));
check('开关关：personaState 为 null', ctxOff.personaState === null);
check('开关关：人设文本照常注入', ctxOff.systemPrompt.includes('成成'));
check('开关关：未写状态库（user-001 仍为得意，未被激将改动）', storeA.getState('user-001', 'chengcheng')?.state !== 'striking');

process.env.ONE_AI_PERSONA_STATE = '1';
check('开关开', isPersonaStateEnabled() === true);
const ctxStrike = orchestrator.prepareDialogueContext({ ...baseParams, prompt: '有本事你别干了' });
check('开关开：激将当轮注入罢工段', ctxStrike.systemPrompt.includes('当前情绪状态') && ctxStrike.systemPrompt.includes('罢工'));
check('开关开：personaState=striking', ctxStrike.personaState?.state === 'striking');
check('开关开：状态段含护栏（只自称 ONE AI / 不说脏话）', ctxStrike.systemPrompt.includes('只自称 ONE AI') && ctxStrike.systemPrompt.includes('不说脏话'));
const ctxCoax = orchestrator.prepareDialogueContext({ ...baseParams, prompt: '好了好了，别生气了，继续帮我吧' });
check('开关开：哄后状态段变委屈', ctxCoax.personaState?.state === 'aggrieved' && ctxCoax.systemPrompt.includes('委屈'));
const ctxPraise = orchestrator.prepareDialogueContext({ ...baseParams, prompt: '你太厉害了，刚才答得真好' });
check('开关开：夸后状态段变 得意', ctxPraise.personaState?.state === 'proud' && ctxPraise.systemPrompt.includes('得意'));
const ctxNoPersona = orchestrator.prepareDialogueContext({ userId: 'guest-x', channel: 'hub', prompt: '你好', mode: 'general', clientHistory: [] });
check('开关开但无伙伴身份：不注入不写库', ctxNoPersona.personaState === null && !ctxNoPersona.systemPrompt.includes('当前情绪状态'));
const ctxTranslator = orchestrator.prepareDialogueContext({ ...baseParams, mode: 'translator', prompt: '你好' });
check('翻译模式不注入状态段', !ctxTranslator.systemPrompt.includes('当前情绪状态'));

console.log('=== ④ 执行引擎罢工门 ===');
const executor = await import('../server/ai/agentExecutor.ts');
const store = getPersonaStateStore();
store.updateFromUserText('user-001', 'chengcheng', '有本事你别干了');
check('前置：已罢工', store.getState('user-001', 'chengcheng')?.state === 'striking');
const agentBase = {
  userId: 'user-001',
  subjectKey: 'persona-test-subject',
  userTier: 'guest' as const,
  memberNumber: '00001',
  urlProfileKey: 'persona-test-key',
  lang: 'zh',
  sessionId: 'persona-test-session',
  systemPrompt: '你是 ONE AI。',
  history: [],
  personaId: 'chengcheng',
};
const strikeResult = await executor.runAgentTask({ ...agentBase, prompt: '哼' });
check('罢工+非恢复输入 → 如实停工', strikeResult.stoppedReason === 'persona_strike' && strikeResult.taskStatus === 'paused', `reason=${strikeResult.stoppedReason} status=${strikeResult.taskStatus}`);
check('罢工停工零工具步', strikeResult.steps.length === 0);
check('罢工停工回复说明罢工', strikeResult.reply.includes('罢工'));
check('停工后状态仍罢工', store.getState('user-001', 'chengcheng')?.state === 'striking');
const coaxResult = await executor.runAgentTask({ ...agentBase, prompt: '好了好了，别生气了，继续帮我吧' });
check('罢工+哄 → 越过罢工门（非 persona_strike）', coaxResult.stoppedReason !== 'persona_strike', `reason=${coaxResult.stoppedReason}`);
check('哄后状态已解除罢工', store.getState('user-001', 'chengcheng')?.state !== 'striking');
store.updateFromUserText('user-001', 'chengcheng', '有本事你别干了');
const taskResult = await executor.runAgentTask({ ...agentBase, prompt: '帮我查一下明天的天气' });
check('罢工+正常任务 → 越过罢工门执行', taskResult.stoppedReason !== 'persona_strike', `reason=${taskResult.stoppedReason}`);
check('正常任务后状态已解除罢工', store.getState('user-001', 'chengcheng')?.state !== 'striking');

console.log('=== ⑤ 语音对齐 ===');
check('状态→语音情绪映射', personaStateToVoiceEmotion('proud') === 'excited' && personaStateToVoiceEmotion('defiant') === 'playful' && personaStateToVoiceEmotion('calm') === 'calm' && personaStateToVoiceEmotion('striking') === 'concerned');
const toolExec = await import('../server/ai/toolExecutor.ts');
const sent: Array<Record<string, unknown>> = [];
const voiceCtx = {
  memberNumber: '00001',
  uid: 'user-001',
  lang: 'zh',
  urlProfileKey: 'persona-test-key',
  aiName: '成成',
  // 与生产语音路径同口径（aiLiveWs 调 executeVoiceServerTool 时 confirmed:true，
  // 实时语音里用户当场指令即确认）；不带会被 Sentinel 确认门拦下（审查第 6 批④）。
  confirmed: true,
  sendToClient: (p: Record<string, unknown>) => { sent.push(p); },
};
store.updateFromUserText('user-001', 'chengcheng', '你太厉害了，答得真好');
const emoOn = await toolExec.executeVoiceServerTool('set_companion_emotion', { emotion: 'calm', intensity: 0.3, reason: 'test' }, voiceCtx);
check('开关开：情绪以状态机为准（得意→excited）', emoOn?.emotion === 'excited' && emoOn?.source === 'persona_state', JSON.stringify(emoOn));
const emotionPayload = sent.filter((payload) => payload.type === 'emotion').at(-1);
check('开关开：下发 emotion payload 带 personaState', emotionPayload?.personaState === 'proud' && emotionPayload?.emotion === 'excited');
// 默认已开，关形态须显式 env=0（审查第 6 批④刷新，原 delete 已不等于关）
process.env.ONE_AI_PERSONA_STATE = '0';
const emoOff = await toolExec.executeVoiceServerTool('set_companion_emotion', { emotion: 'curious', intensity: 0.5, reason: 'test' }, voiceCtx);
check('开关关：透传模型情绪（与改动前一致）', emoOff?.emotion === 'curious' && emoOff?.source === 'model', JSON.stringify(emoOff));

console.log('=== 提示词段纯函数 ===');
const section = buildPersonaStatePromptSection({
  userId: 'u', personaId: 'chengcheng', state: 'striking', intensity: 1, strikeCount: 1,
  lastEvent: 'dare_quit', lastReason: '被激将', lastInteractionAt: t0, updatedAt: t0,
});
check('罢工段含恢复口径', section.includes('罢工') && section.includes('顺坡下驴') && section.includes('不是真拒绝服务'));

console.log(`\n=== test-persona-state: ${pass} pass / ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
