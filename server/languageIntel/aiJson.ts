/**
 * ONE LANGUAGE INTELLIGENCE · 语言智能模块共享 AI 助手（B 路内部文件）
 *
 * 口径与现有 server/languageCoach.ts 的 generateStructuredJson 一致：
 * - 只走免费额度：先 Gemini 免费层结构化输出（Type schema），失败再走 ONE AI 路由免费池；
 * - 每次调用设超时，全部失败返回 null，由调用方诚实降级（{ ok:false, reason }），绝不编造；
 * - 网站 AI 只自称 ONE AI，提示词里禁止出现任何其他 AI / 模型的名字；
 * - 阿拉伯语规范规则原文复用 languageCoach.generateLanguageQuizPack 的 STANDARD SCRIPT RULES。
 *
 * 本文件是 B 路 8 个技能模块共用的内部助手，不对外提供路由。
 */
import { Type } from '@google/genai';
import { randomBytes } from 'node:crypto';
import { getGeminiClient } from '../geminiClient.ts';
import { oneAiRouter } from '../oneAi/router.ts';

/** 阿拉伯语 / 标准书写规范（与 languageCoach 现行提示词同款原文，勿改口径） */
export const ARABIC_STANDARD_RULES =
  'STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic (فصحى) with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces. PRONUNCIATION HONESTY: you only receive transcribed text, never the learner\'s audio — never claim a pronunciation error; at most suggest listening to the model audio and repeating.';

/** ONE AI 身份铁律：对外只自称 ONE AI，不出现其他 AI / 模型名字 */
export const ONE_AI_IDENTITY_RULE =
  'IDENTITY RULE: You are ONE AI, the language teacher inside ONE （独一·燃灯同学学习庭院）. Never mention any other AI, model, or company name. If you must refer to yourself, say "ONE AI".';

/** MSA 与方言区分铁律：默认现代标准阿拉伯语；出现方言形式必须标注方言差异 */
export const MSA_DIALECT_RULE =
  'MSA vs DIALECT RULE: For Arabic, default to Modern Standard Arabic (MSA / فصحى). If a form belongs to a dialect (e.g. Levantine, Egyptian, Gulf), you MUST label it explicitly as dialect in the dialectNote field and never present dialect forms as MSA.';

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

export function nowMs(): number {
  return Date.now();
}

/** 分数夹取到 0–100 整数 */
export function clampScore(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, Math.round(v)));
}

/** 安全解析模型返回的 JSON（容忍 markdown 围栏与前后杂文），解析失败返回 null */
export function safeJsonParse<T>(raw: string): T | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const unwrapped = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(unwrapped) as T;
  } catch {
    const start = unwrapped.indexOf('{');
    const end = unwrapped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(unwrapped.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** 把 Type schema 转成给路由兜底用的 JSON 形状提示（与 languageCoach 同思路） */
function schemaToJsonHint(schema: Record<string, any>): any {
  if (!schema || typeof schema !== 'object') return '';
  if (schema.type === Type.OBJECT && schema.properties) {
    const obj: Record<string, any> = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      obj[k] = schemaToJsonHint(v as Record<string, any>);
    }
    return obj;
  }
  if (schema.type === Type.ARRAY && schema.items) {
    return [schemaToJsonHint(schema.items)];
  }
  if (schema.type === Type.BOOLEAN) return false;
  if (schema.type === Type.NUMBER || schema.type === Type.INTEGER) return 0;
  return schema.description || 'string';
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(null);
      });
  });
}

export interface LanguageAiJsonOptions {
  systemInstruction: string;
  prompt: string;
  /** @google/genai Type schema，与 languageCoach 的 responseSchema 同口径 */
  responseSchema: Record<string, any>;
  maxTokens?: number;
  /** 总超时（毫秒），默认 20000；材料生成类可放宽到 30000 */
  timeoutMs?: number;
}

/**
 * 免费额度结构化 JSON 调用：Gemini 免费层优先 → ONE AI 路由免费池兜底。
 * 全部失败返回 null（不抛错），调用方必须诚实降级，不得用编造内容冒充。
 */
export async function callLanguageAiJson<T>(opts: LanguageAiJsonOptions): Promise<T | null> {
  const timeoutMs = Math.max(8000, opts.timeoutMs ?? 20000);
  const systemInstruction = `${opts.systemInstruction}\n${ONE_AI_IDENTITY_RULE}\n${ARABIC_STANDARD_RULES}\n${MSA_DIALECT_RULE}`;

  // 1) Gemini 免费层结构化输出
  const ai = getGeminiClient();
  if (ai) {
    const candidates = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'];
    for (const model of candidates) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const config: Record<string, any> = {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: opts.responseSchema,
          abortSignal: controller.signal,
        };
        if (opts.maxTokens) config.maxOutputTokens = opts.maxTokens;
        const result = await ai.models.generateContent({
          model,
          contents: opts.prompt,
          config,
        });
        const parsed = safeJsonParse<T>(result.text || '');
        if (parsed) return parsed;
      } catch {
        // 免费额度 / 超时 / 模型不可用：继续尝试下一个候选或路由兜底，不把错误细节抛给学员
      } finally {
        clearTimeout(timer);
      }
    }
  }

  // 2) ONE AI 路由免费池兜底（纯文本 JSON 形状提示）
  const jsonShapeHint = JSON.stringify(schemaToJsonHint(opts.responseSchema));
  const routed = await withTimeout(
    oneAiRouter
      .executeUnifiedTurn({
        requestId: `lang_intel_${Date.now()}`,
        userId: null,
        subjectKey: 'language_intel',
        userTier: 'free',
        prompt: opts.prompt,
        messages: [
          {
            role: 'system',
            content: `${systemInstruction}\nReturn ONLY one valid compact JSON object with NO markdown fences and NO extra commentary, matching this exact schema shape:\n${jsonShapeHint}`,
          },
          { role: 'user', content: opts.prompt },
        ],
        mode: 'language-tutor',
        requiresStructuredOutput: false,
        maxTokens: opts.maxTokens ?? 1600,
        stream: false,
      })
      .then((r) => (r.success && r.content ? safeJsonParse<T>(r.content) : null)),
    timeoutMs
  );
  return routed;
}

/** 统一失败返回形状：{ ok:false, reason }，reason 只给机器可读的短码 + 中文说明 */
export type AiFail = { ok: false; reason: string; messageZh: string };

export function aiUnavailable(): AiFail {
  return {
    ok: false,
    reason: 'ai_unavailable',
    messageZh: 'ONE AI 免费额度暂时繁忙，这次没有生成成功，请稍后再试。',
  };
}

export function invalidInput(messageZh: string): AiFail {
  return { ok: false, reason: 'invalid_input', messageZh };
}
