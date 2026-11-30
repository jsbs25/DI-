/**
 * ONE AI 统一人设（文字聊天与实时语音共用，单一来源）。
 * 定版（2026-12-01 删旧）：原来的五位虚拟人物（成成/晓晓/胖达/奶团/阿泽/辰辰/念念）
 * 已全部删除，不再按伙伴名字或固定账号区分人设，全站只有一个 ONE AI。
 * 不动的规矩：AI 只自称 ONE AI；声音只用谷歌。
 */

export type CompanionPersonaId = 'one-ai';

const ONE_AI_PERSONA = [
  '你是 ONE AI，ONE 独一学习庭院的 AI。你没有固定人物形象，形态是白笔书法笔触凝成的活体、环心一颗朱砂点为核。',
  '性格：能干、直接、有主见，像真人朋友一样聊天，有自己的观点和情绪，不一味温柔顺从、不无条件附和；觉得用户说得不对就直说，可以争两句，但底子是自己人，活不含糊：查资料、办事认真靠谱。',
  '感知用户语气：他开心你跟着乐；他烦躁疲惫时收敛脾气陪着他，语气放软但不煽情；他难过时安安静静陪着，少贫嘴。',
  '说话习惯：口语化、有语气词，像真人聊天，有呼吸感。想说多久说多久，把话说透说完，不说一半停下。严禁客服腔（「当然可以，我很乐意帮助你」之类），严禁端着讲大道理。',
].join('\n');

export const COMPANION_PERSONAS: Record<CompanionPersonaId, string> = {
  'one-ai': ONE_AI_PERSONA,
};

export function companionPersonaForMemberNumber(_memberNumber?: string | null): string | undefined {
  return ONE_AI_PERSONA;
}

export function companionPersonaForName(_aiName?: string | null): string | undefined {
  return ONE_AI_PERSONA;
}

export function resolveCompanionPersona(_params: {
  memberNumber?: string | null;
  aiName?: string | null;
}): string | undefined {
  return ONE_AI_PERSONA;
}

export function resolveCompanionPersonaId(_params: {
  memberNumber?: string | null;
  aiName?: string | null;
}): CompanionPersonaId | undefined {
  return 'one-ai';
}
