// 自回声过滤：判断一段「用户输入」是不是 AI 自己刚说的话被麦克风拾回去的回声。
// 背景：AI 扬声器声音漏进麦克风 → 被当成用户说话 → AI 自己回答自己（自问自答）。
// 客户端门控 + 服务器 VAD 已有一层，这里再加一层文本相似度比对兜底：
// 输入与 AI 最近一轮输出高度相似（且发生在 AI 刚说完的短窗口内）就丢弃，不触发回复。

/** 归一化：小写、去掉空白/标点/符号，只留文字与数字，方便比对。 */
export function normalizeEchoText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function bigramDice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i += 1) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };
  const ga = grams(a);
  const gb = grams(b);
  let hit = 0;
  for (const [g, n] of ga) {
    hit += Math.min(n, gb.get(g) || 0);
  }
  return (2 * hit) / (a.length - 1 + (b.length - 1));
}

function longestCommonSubstringLen(a: string, b: string): number {
  // 输入都很短（已截断），DP 足够
  let best = 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

/**
 * 相似度 0~1：取「二元组 Dice」与「输入被 AI 原话覆盖的比例」的较大者。
 * 回声常只拾到 AI 句子的尾巴（输入几乎全在 AI 原话里，覆盖率高），
 * 或整句带识别误差（Dice 高）。学员跟读后继续自己发挥时，输入里有大量
 * AI 没说过的内容，覆盖率被拉低，不会被误杀。
 * 太短的文本（<6 字）不判定，返回 0，避免误杀「好呀」「嗯嗯」这类正常短答。
 */
export function echoSimilarity(input: string, assistant: string): number {
  const a = normalizeEchoText(input).slice(0, 400);
  const b = normalizeEchoText(assistant).slice(0, 800);
  if (a.length < 6 || b.length < 6) return 0;
  if (a === b) return 1;
  const dice = bigramDice(a, b);
  const overlap = longestCommonSubstringLen(a, b) / a.length;
  return Math.max(dice, overlap);
}

/** 输入是否像 AI 最近几轮输出的回声（任一轮相似度达标即算）。 */
export function isSelfEcho(input: string, recentAssistantTexts: string[], threshold = 0.8): boolean {
  const clean = (input || '').trim();
  if (!clean) return false;
  return recentAssistantTexts.some((t) => t && echoSimilarity(clean, t) >= threshold);
}
