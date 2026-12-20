export interface LocalLiteracyHint {
  script: 'zh' | 'ar' | 'latin';
  isChinese: boolean;
  isArabic: boolean;
  simplifiedTraditional?: string;
  hasTashkeel?: boolean;
  probableStem?: string;
  charCount: number;
}

const SIMP_TO_TRAD: Record<string, string> = {
  书: '書',
  国: '國',
  学: '學',
  读: '讀',
  经: '經',
  传: '傳',
  礼: '禮',
  艺: '藝',
  语: '語',
  义: '義',
  东: '東',
  门: '門',
  见: '見',
  贝: '貝',
  车: '車',
  风: '風',
  马: '馬',
  鸟: '鳥',
  龙: '龍',
  长: '長',
  问: '問',
  间: '間',
  时: '時',
  实: '實',
  华: '華',
  发: '發',
  会: '會',
  来: '來',
  师: '師',
  对: '對',
  开: '開',
  关: '關',
  听: '聽',
  说: '說',
  写: '寫',
  话: '話',
  词: '詞',
  诗: '詩',
  识: '識',
  页: '頁',
  体: '體',
  万: '萬',
  与: '與',
  专: '專',
  业: '業',
  丛: '叢',
  两: '兩',
  严: '嚴',
  丧: '喪',
  个: '個',
  丰: '豐',
  临: '臨',
  为: '為',
  举: '舉',
  么: '麼',
  乐: '樂',
  习: '習',
  乡: '鄉',
  买: '買',
  乱: '亂',
  云: '雲',
  亚: '亞',
  产: '產',
  亲: '親',
  仅: '僅',
  从: '從',
  众: '眾',
  优: '優',
};

const TRAD_TO_SIMP: Record<string, string> = Object.fromEntries(
  Object.entries(SIMP_TO_TRAD).map(([s, t]) => [t, s]),
);

export function isChineseWord(raw: string): boolean {
  return /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/.test(raw);
}

export function isArabicWord(raw: string): boolean {
  return /[\u0600-\u06FF]/.test(raw);
}

/**
 * Instant zero-latency client literacy analysis so Chinese/Arabic word cards show
 * helpful structural cues immediately even while dictionary/AI enriches details.
 */
export function analyzeWordLiteracyLocally(rawWord: string): LocalLiteracyHint {
  const clean = String(rawWord || '').trim();
  const isZh = isChineseWord(clean);
  const isAr = isArabicWord(clean);

  if (isZh) {
    const chars = Array.from(clean);
    const hasTrad = chars.some((ch) => Boolean(TRAD_TO_SIMP[ch]));
    const hasSimp = chars.some((ch) => Boolean(SIMP_TO_TRAD[ch]));
    let simpTradLabel: string | undefined;
    if (hasTrad) {
      const converted = chars.map((ch) => TRAD_TO_SIMP[ch] || ch).join('');
      if (converted !== clean) simpTradLabel = `简 ${converted} · 繁 ${clean}`;
    } else if (hasSimp) {
      const converted = chars.map((ch) => SIMP_TO_TRAD[ch] || ch).join('');
      if (converted !== clean) simpTradLabel = `简 ${clean} · 繁 ${converted}`;
    }
    return {
      script: 'zh',
      isChinese: true,
      isArabic: false,
      simplifiedTraditional: simpTradLabel,
      charCount: chars.length,
    };
  }

  if (isAr) {
    const hasTashkeel = /[\u064B-\u065F\u0670]/.test(clean);
    const stripped = clean.replace(/[\u064B-\u065F\u0670\u0640]/g, '');
    let stem = stripped;
    if (stem.startsWith('وال') && stem.length > 4) stem = stem.slice(3);
    else if (stem.startsWith('بال') && stem.length > 4) stem = stem.slice(3);
    else if (stem.startsWith('فال') && stem.length > 4) stem = stem.slice(3);
    else if (stem.startsWith('كال') && stem.length > 4) stem = stem.slice(3);
    else if (stem.startsWith('لل') && stem.length > 3) stem = stem.slice(2);
    else if (stem.startsWith('ال') && stem.length > 3) stem = stem.slice(2);
    return {
      script: 'ar',
      isChinese: false,
      isArabic: true,
      hasTashkeel,
      probableStem: stem !== stripped ? stem : undefined,
      charCount: Array.from(stripped).length,
    };
  }

  return {
    script: 'latin',
    isChinese: false,
    isArabic: false,
    charCount: clean.length,
  };
}

/**
 * Split recognized page text (ZH / AR / EN / mixed) into clean clickable tokens
 * while preserving line breaks & spaces for natural reading.
 */
export function tokenizeRecognizedPageText(
  text: string,
): Array<{ text: string; isWord: boolean }> {
  if (!text) return [];
  const regex =
    /([\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]|[\u0600-\u06FF\u064B-\u065F\u0670]+|[A-Za-zÀ-ÖØ-öø-ÿ0-9'’-]+)/g;
  const tokens: Array<{ text: string; isWord: boolean }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: text.slice(lastIndex, match.index), isWord: false });
    }
    tokens.push({ text: match[0], isWord: true });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    tokens.push({ text: text.slice(lastIndex), isWord: false });
  }
  return tokens;
}
