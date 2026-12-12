/**
 * ONE LIVE INTELLIGENCE — CORRECTION 补瞬时跳词（两遍识别第二遍）。
 *
 * 背景（E1/E2 报告 §六.1，2026-12-12）：流式 Zipformer small 有一类
 * “瞬时跳词”——出字会恢复、不是持续锁死，看门狗不触发（如
 * 02_en_continuous 的 "how are you" 整段被跳过，WER 卡在 0.1304；
 * 中文 01 跳「去/见/讨论」等字，CER 卡在 0.1875）。
 * 实测证明同模型重解补不回来（整段/分窗新 stream 重解 02 仍跳
 * "how are you"——是模型本身的跳词，不是流式状态问题）。
 * 能补回来的是离线整句复核：faster-whisper tiny 整段重解同一音频，
 * 02 全对、06 "lesson" 补回、中文各条 CER 大幅下降（见
 * test/retestCorrection.ts 同集前后数字）。这就是经典 two-pass ASR：
 * 流式路出 PARTIAL/FINAL 保延迟，离线路随后出 CORRECTION 修订
 * FINAL（segmentLedger 只认序号更大的 CORRECTION，segmentManager
 * 发 corrected 修订事件，翻译/TTS 不重播）。
 *
 * 本文件只做纯判定：离线文本值不值得采纳。防幻觉三道闸：
 * 1. 相似度闸：与流式 FINAL 的归一化编辑相似度太低 → 两路听的
 *    不是同一句话（噪声幻觉/切段错位），拒绝。
 * 2. 内容不缩水闸：离线文本明显更短 → 它丢了内容（如双语混说时
 *    whisper 只认出中文半句），拒绝，保留流式 FINAL。
 * 3. 内容不膨胀闸：离线文本明显更长 → 疑似幻觉补写，拒绝。
 * 采纳时整段采用离线文本（不做逐字拼接——拼接会造出两路都没说过
 * 的句子）。判定不通过时 FINAL 原样保留，绝不改写。
 */

export interface CorrectionDecision {
  adopt: boolean;
  /** 采纳时的修订文本（离线复核原文）；拒绝时为流式 FINAL 原文。 */
  text: string;
  reason:
    | 'adopted'
    | 'empty-redecode'
    | 'identical'
    | 'low-similarity'
    | 'redecode-shorter'
    | 'redecode-longer';
  /** 归一化编辑相似度 0–1（1=完全一致）。 */
  similarity: number;
  /** 归一化单位数（纯英文按词，其余按字）。 */
  streamingUnits: number;
  redecodeUnits: number;
}

export interface CorrectionThresholds {
  minSimilarity: number;
  /** 离线/流式单位数比下限（防缩水）。 */
  minLengthRatio: number;
  /** 离线/流式单位数比上限（防膨胀），另加固定裕量单位。 */
  maxLengthRatio: number;
  maxLengthSlackUnits: number;
}

/**
 * 阈值由同测试集实测标定（retestCorrection.ts，2026-12-12）：
 * 真跳词例（02/06/01/05/07/09）相似度 0.62–0.90、长度比
 * 0.95–1.25；应拒绝例（10 双语 whisper 丢英文半句）长度比
 * 约 0.55。闸口取在两者之间并留裕量。
 */
export const DEFAULT_CORRECTION_THRESHOLDS: CorrectionThresholds = {
  minSimilarity: 0.45,
  minLengthRatio: 0.78,
  maxLengthRatio: 1.55,
  maxLengthSlackUnits: 4,
};

const PUNCT = /[\s，。、；：？！·…—「」『』（）《》〈〉“”‘’～.,;:?!"'()[\]{}<>/-_–…،؟]/g;

/** 归一化为比较单位：纯英文（无 CJK/阿语字）按词，其余按字。 */
export function correctionUnits(text: string): string[] {
  const cleaned = text.toLowerCase().replace(PUNCT, ' ').trim();
  if (!cleaned) return [];
  const hasCjkOrArabic = /[㐀-鿿豈-﫿؀-ۿ]/.test(cleaned);
  if (!hasCjkOrArabic) return cleaned.split(/\s+/).filter(Boolean);
  return [...cleaned.replace(/\s+/g, '')];
}

function levenshtein(a: string[], b: string[]): number {
  if (a.length < b.length) [a, b] = [b, a];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur.push(
        Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * 修剪复核文本与相邻段 FINAL 的重叠：段音频切片边界有裕量与
 * token 滞后，复核文本常带下一句开头（01 实测 seg0 复核尾巴
 * 「我想明天」正是 seg1 的开头，不剪会重复、CER 反升）。
 * 规则：复核单位后缀与下一段 FINAL 单位前缀精确重叠 ≥2 单位
 * 且剪完还剩 ≥3 单位 → 剪掉重叠尾巴；与上一段 FINAL 后缀重叠
 * 的前缀同理。无重叠原样返回。
 */
export function trimCorrectionOverlap(
  text: string,
  prevFinalText: string | null,
  nextFinalText: string | null,
): string {
  const units = correctionUnits(text);
  if (units.length < 5) return text;
  // 单位 → 原文字符位置（按字模式逐字对应；按词模式逐词对应，
  // 这里统一用“单位在原文中顺序出现的位置”近似定位）。
  const positions: number[] = [];
  const lower = text.toLowerCase();
  let cursor = 0;
  for (const unit of units) {
    const at = lower.indexOf(unit, cursor);
    positions.push(at >= 0 ? at : cursor);
    cursor = (at >= 0 ? at : cursor) + unit.length;
  }
  let startUnit = 0;
  let endUnit = units.length;
  if (prevFinalText) {
    const prev = correctionUnits(prevFinalText);
    for (let k = Math.min(prev.length, units.length - 3); k >= 2; k--) {
      if (prev.slice(prev.length - k).join(' ') === units.slice(0, k).join(' ')) {
        startUnit = k;
        break;
      }
    }
  }
  if (nextFinalText) {
    const next = correctionUnits(nextFinalText);
    for (let k = Math.min(next.length, units.length - startUnit - 3); k >= 2; k--) {
      if (units.slice(units.length - k).join(' ') === next.slice(0, k).join(' ')) {
        endUnit = units.length - k;
        break;
      }
    }
  }
  if (startUnit === 0 && endUnit === units.length) return text;
  const from = positions[startUnit];
  const to =
    endUnit < units.length ? positions[endUnit] : text.length;
  return text.slice(from, to).replace(/^[\s，。、；：？！,.!?;:]*/, '').replace(/[\s，、；：,;:]*$/, '').trim() || text;
}

export interface CorrectionContext {
  /** 该段音频时长（秒）：长度闸的预期单位数以它为准。 */
  durationSec?: number;
  /** 'zh' 按字约 4.5 字/秒，'en' 按词约 2.6 词/秒，其余按字。 */
  language?: string | null;
}

function lcsLength(a: string[], b: string[]): number {
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = [0];
    for (let j = 1; j <= b.length; j++) {
      cur.push(a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * 判定离线复核文本是否采纳为 CORRECTION。
 * streamingFinal：流式路已定稿文本；redecode：离线整段复核文本。
 *
 * 丢从句形态（09 实测：流式只剩前半句、复核找回整句）下，流式
 * 文本是复核文本的近子集：编辑相似度与长度比都会误拦。所以闸口
 * 改为三条并行证据，任一成立且长度不越界即采纳：
 * ① 编辑相似度达标（常规跳词）；
 * ② 包含度达标：短的一方 ≥85% 被长的一方包含（丢内容找回 /
 *    垃圾删除）；
 * 长度越界以音频时长预期为准（复核单位数远超该时长能说出的话
 * = 幻觉膨胀；远低于预期且比流式还短 = 复核丢内容）。
 */
export function decideCorrection(
  streamingFinal: string,
  redecode: string,
  thresholds: CorrectionThresholds = DEFAULT_CORRECTION_THRESHOLDS,
  context: CorrectionContext = {},
): CorrectionDecision {
  const a = correctionUnits(streamingFinal);
  const b = correctionUnits(redecode);
  const base = { streamingUnits: a.length, redecodeUnits: b.length };
  if (b.length === 0) {
    return { adopt: false, text: streamingFinal, reason: 'empty-redecode', similarity: 0, ...base };
  }
  if (a.join(' ') === b.join(' ')) {
    return { adopt: false, text: streamingFinal, reason: 'identical', similarity: 1, ...base };
  }
  const similarity = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  const containment = lcsLength(a, b) / Math.max(1, Math.min(a.length, b.length));
  const rate = context.language === 'en' ? 2.6 : 4.5;
  const expected =
    context.durationSec && context.durationSec > 0 ? context.durationSec * rate : null;
  // 膨胀闸：超过“流式长度比”且超过“时长预期”才算幻觉（丢从句
  // 找回时复核比流式长很多，但不超过时长能说出的话）。
  const longerLimit = Math.max(
    a.length * thresholds.maxLengthRatio + thresholds.maxLengthSlackUnits,
    expected !== null ? expected * 1.5 + thresholds.maxLengthSlackUnits : 0,
  );
  if (b.length > longerLimit) {
    return { adopt: false, text: streamingFinal, reason: 'redecode-longer', similarity, ...base };
  }
  // 缩水闸：比流式短很多、且也远低于时长预期，才算复核丢内容
  // （流式文本本身是膨胀垃圾时，复核变短反而是对的）。
  const shorterThanStreaming = a.length > 0 && b.length < a.length * thresholds.minLengthRatio;
  const shorterThanExpected = expected === null || b.length < expected * 0.55;
  if (shorterThanStreaming && shorterThanExpected) {
    return { adopt: false, text: streamingFinal, reason: 'redecode-shorter', similarity, ...base };
  }
  if (similarity < thresholds.minSimilarity && containment < 0.85) {
    return { adopt: false, text: streamingFinal, reason: 'low-similarity', similarity, ...base };
  }
  return { adopt: true, text: redecode.trim(), reason: 'adopted', similarity, ...base };
}
