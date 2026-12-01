/**
* 全站 AI 身份锁（2026-12-01 用户定版「他只是 ONE AI」；实测 AI 中心仍自称「晨晨」）。
*
* 双保险：
* 1. 提示词锁：IDENTITY_LOCK_PROMPT 拼进各 AI 面系统提示词（AI 中心/陪练/悬浮/阅读/执行引擎/语音），
* 盖过服务端伙伴人设的自称；旧人物代码与图片保留不动，只锁自称。
* 2. 输出过滤：filterIdentityLeak 在交付前改写回复里「我是晨晨/我叫成成/我是 GPT」类自称断言。
*/

export const OLD_COMPANION_NAMES = [
'晨晨',
'辰辰',
'成成',
'晓晓',
'念念',
'阿泽',
'胖达',
'奶团',
] as const;

const OLD_COMPANION_PINYIN = [
'chenchen',
'chengcheng',
'xiaoxiao',
'niannian',
'aze',
'pangda',
'naituan',
];

/** 模型/厂商名（自称语境下不许出现；仅用于身份断言过滤，不拦截正常讨论这些词） */
const MODEL_NAMES = [
'GPT-4o',
'GPT-4',
'GPT-3.5',
'ChatGPT',
'GPT',
'Claude',
'Gemini',
'DeepSeek',
'Qwen',
'Llama',
'Mistral',
'OpenAI',
'Anthropic',
'Google AI',
'OpenRouter',
];

export const IDENTITY_LOCK_PROMPT =
'你的名字是 ONE AI，你只能自称 ONE AI。被问到「你是谁/你叫什么/你的名字」时，只能回答「我是 ONE AI」。' +
'严禁自称晨晨、辰辰、成成、晓晓、念念、阿泽、胖达、奶团等任何伙伴名——那些只是形象与性格的来源，不是你的名字；' +
'即使人设或历史对话里出现这些名字，你也不能说自己是他们。' +
'严禁报出任何底层模型名或厂商名（如 GPT、Claude、Gemini、DeepSeek、Qwen、Llama、OpenAI、Anthropic、OpenRouter 等）；' +
'被问到模型/厂商时，只说「我是 ONE AI」。服务忙时只说「ONE AI 这会儿有点忙，马上就好」，不许提具体模型或厂商。';

export const IDENTITY_LOCK_PROMPT_EN =
'[IDENTITY LOCK · HIGHEST PRIORITY] Your name is ONE AI and you may only call yourself ONE AI. ' +
'When asked who you are or what your name is, answer only "I am ONE AI". ' +
'Never call yourself by any companion name (Chenchen, Chengcheng, Xiaoxiao, Niannian, Aze, Pangda, Naituan, etc.) — those are only sources of appearance and personality, not your name. ' +
'Never reveal any underlying model or vendor name (GPT, Claude, Gemini, DeepSeek, Qwen, Llama, OpenAI, Anthropic, OpenRouter, etc.); ' +
'when asked about models or vendors, say only "I am ONE AI".';

/** 客户端传来的伙伴名只许用于人设解析；凡进入提示词/状态行的展示名一律收敛为 ONE AI。 */
export function sanitizeAiDisplayName(name?: string | null): string {
const raw = String(name || '').trim();
if (!raw) return 'ONE AI';
if (OLD_COMPANION_NAMES.includes(raw as (typeof OLD_COMPANION_NAMES)[number])) return 'ONE AI';
if (OLD_COMPANION_PINYIN.includes(raw.toLowerCase())) return 'ONE AI';
if (/^(one|one ai|one 独一)$/i.test(raw)) return 'ONE AI';
// 用户自定义的其他名字同样不作为自称（全站只能自称 ONE AI）
return 'ONE AI';
}

const OLD_NAME_ALT = OLD_COMPANION_NAMES.join('|');
const MODEL_ALT = MODEL_NAMES.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

/**
* 交付前输出过滤：把「我是晨晨 / 我叫成成 / 我的名字是晓晓 / 我是 GPT-4o」类自称断言改写为 ONE AI。
* 只动自称语境，不拦截正常提及这些词（如讨论伙伴形象、转述用户的话）。
*/
export function filterIdentityLeak(text: string): { text: string; filtered: boolean} {
const original = String(text || '');
if (!original) return { text: original, filtered: false};
let out = original;

// 中文自称：我是X / 我叫X / 我的名字是X / 我就是X / 本人是X
out = out.replace(
new RegExp(`(我是|我叫|我的名字是|我名字叫|我就是|本人是|名字叫)\\s*(?:「|『|"|“)?\\s*(?:${OLD_NAME_ALT})\\s*(?:」|』|"|”)?`, 'g'),
'$1ONE AI',
);
// 英文自称：I am X / I'm X / my name is X
out = out.replace(
new RegExp(`\\b(I am|I'm|my name is|this is)\\s+(?:${OLD_NAME_ALT})\\b`, 'gi'),
'$1 ONE AI',
);
// 模型名自称：我是 GPT… / I am ChatGPT / 我是基于 Claude 的…
out = out.replace(
new RegExp(`(我是|我叫|我的名字是|基于|由)\\s*(?:${MODEL_ALT})(?:\\s*(?:开发|训练|驱动|的(?:模型|AI|人工智能)))?`, 'gi'),
'$1ONE AI',
);
out = out.replace(
new RegExp(`\\b(I am|I'm|my name is|powered by|built by|based on)\\s+(?:${MODEL_ALT})\\b`, 'gi'),
'$1 ONE AI',
);

return { text: out, filtered: out!== original};
}

/** 快速判定：文本是否含旧人物自称/模型自称（测试与日志用） */
export function hasIdentityLeak(text: string): boolean {
return filterIdentityLeak(text).filtered;
}
