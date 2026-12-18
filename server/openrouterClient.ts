import { reportExternalNodeHealth } from './oneAi/faultTolerance.ts';

// OpenRouter 免费模型客户端：只调用 :free 免费模型，绝不碰收费模型。
// 模型顺序：先用 openrouter/free 自动路由（官方在免费模型间自动选），
// 失败再逐个试具体免费模型。全部失败则抛错，由上层回退到原有 AI 链路。

export interface OpenRouterChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const FREE_MODELS = [
  // 免费额度内优先最强的免费模型，失败再逐个回退到轻量快模型
  'deepseek/deepseek-chat-v3-0324:free',
  'qwen/qwen3-235b-a22b:free',
  'meta-llama/llama-3.3-70b-instruct:free',
  'openrouter/free',
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'baidu/ernie-5.5-flash-preview:free',
  'inclusionai/ling-3.2-flash:free',
];

export async function openrouterFreeChat(opts: {
  apiKey: string;
  messages: OpenRouterChatMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<{ content: string; model: string; tokens?: number }> {
  const apiKey = (opts.apiKey || '').trim();
  if (!apiKey) throw new Error('OPENROUTER_API_KEY 未配置');
  let lastError = '';
  for (const model of FREE_MODELS) {
    // 安全红线：只允许免费模型
    if (model !== 'openrouter/free' && !model.endsWith(':free')) continue;
    try {
      const timeout = AbortSignal.timeout(45000);
      const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
      const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://www.xn--dqry4os3s3gb.com',
          'X-Title': 'EARTH ONE',
        },
        body: JSON.stringify({
          model,
          messages: opts.messages,
          temperature: opts.temperature ?? 0.7,
          max_tokens: opts.maxTokens ?? 4096,
        }),
        signal,
      });
      if (!resp.ok) {
        lastError = `OpenRouter ${model} HTTP ${resp.status}`;
        try { reportExternalNodeHealth({ id: `openrouter:${model}`, providerId: 'openrouter', source: 'openrouter_free', ok: false, httpStatus: resp.status, errorMessage: lastError }); } catch {}
        continue;
      }
      const data: any = await resp.json();
      const content = String(data?.choices?.[0]?.message?.content || '').trim();
      if (!content) {
        lastError = `OpenRouter ${model} 返回为空`;
        continue;
      }
      try { reportExternalNodeHealth({ id: `openrouter:${model}`, providerId: 'openrouter', source: 'openrouter_free', ok: true }); } catch {}
      return { content, model: String(data?.model || model), tokens: data?.usage?.total_tokens };
    } catch (err: any) {
      lastError = `OpenRouter ${model}: ${String(err?.message || err)}`;
      try { reportExternalNodeHealth({ id: `openrouter:${model}`, providerId: 'openrouter', source: 'openrouter_free', ok: false, errorMessage: lastError }); } catch {}
    }
  }
  throw new Error(lastError || 'OpenRouter 免费模型全部不可用');
}
