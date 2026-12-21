export interface ArabicRootNote {
  word: string;
  root: string;
  meaningZh: string;
  meaningEn: string;
}

export interface InkCorpusEntry {
  src: string;
  tgt: string;
  srcRtl: boolean;
  tgtRtl: boolean;
  phonetic?: string;
  standardEquivalent?: string;
  nuanceNoteZh?: string;
  nuanceNoteEn?: string;
}

interface RootDictionaryItem {
  stems: string[];
  root: string;
  meaningZh: string;
  meaningEn: string;
}

const ARABIC_ROOT_DICT: RootDictionaryItem[] = [
  { stems: ['اجتماع', 'جماعة', 'جامعة', 'جامع', 'مجموع', 'جمع', 'اجتمع'], root: 'ج-م-ع', meaningZh: '聚集、汇合', meaningEn: 'gather, unite' },
  { stems: ['معرفة', 'يعرف', 'عرفت', 'عارف', 'تعرف', 'معروف', 'تعريف'], root: 'ع-ر-ف', meaningZh: '知晓、辨识', meaningEn: 'know, recognize' },
  { stems: ['عمران', 'عمارة', 'عمر', 'مستعمرة', 'تعمير'], root: 'ع-م-ر', meaningZh: '栖居、兴盛、文明', meaningEn: 'inhabit, build, civilization' },
  { stems: ['بقاء', 'يبقى', 'باقي', 'أبقى'], root: 'ب-ق-ي', meaningZh: '留存、延续', meaningEn: 'remain, endure' },
  { stems: ['تطور', 'طور', 'تطوير', 'متطور'], root: 'ط-و-ر', meaningZh: '阶段、演进', meaningEn: 'phase, evolve' },
  { stems: ['إنسان', 'إنساني', 'إنسانية', 'أنس'], root: 'أ-ن-س', meaningZh: '亲和、人类', meaningEn: 'human, companionship' },
  { stems: ['محاضرة', 'حاضر', 'حضور', 'حضارة', 'تحضير'], root: 'ح-ض-ر', meaningZh: '在场、讲授、文明', meaningEn: 'be present, lecture' },
  { stems: ['تاريخ', 'مؤرخ', 'أرخ', 'تاريخي'], root: 'أ-ر-خ', meaningZh: '纪年、史册', meaningEn: 'date, chronicle' },
  { stems: ['لغة', 'لغوي', 'لغات'], root: 'ل-غ-و', meaningZh: '言语、语辞', meaningEn: 'language, speech' },
  { stems: ['كلمة', 'كلمات', 'كلام', 'يتكلم', 'متكلم'], root: 'ك-ل-م', meaningZh: '言说、词句', meaningEn: 'speak, word' },
  { stems: ['جذر', 'جذور'], root: 'ج-ذ-ر', meaningZh: '根系、词根', meaningEn: 'root, origin' },
  { stems: ['مفتاح', 'فتح', 'يفتح', 'مفتوح', 'انفتاح'], root: 'ف-ت-ح', meaningZh: '开启、钥匙', meaningEn: 'open, unlock' },
  { stems: ['معنى', 'معاني', 'يعني', 'عناية'], root: 'ع-ن-ي', meaningZh: '意指、关切', meaningEn: 'mean, signify' },
  { stems: ['مكتبة', 'كتاب', 'كتب', 'يكتب', 'كاتب', 'مكتوب'], root: 'ك-ت-ب', meaningZh: '书写、典籍', meaningEn: 'write, book' },
  { stems: ['قراءة', 'يقرأ', 'اقرأ', 'قرآن', 'قارئ'], root: 'ق-ر-أ', meaningZh: '诵读、阅览', meaningEn: 'read, recite' },
  { stems: ['مساء', 'أمسى'], root: 'م-س-و', meaningZh: '暮色、傍晚', meaningEn: 'evening' },
  { stems: ['هادئ', 'هدوء', 'يهدأ'], root: 'ه-د-أ', meaningZh: '沉静、安宁', meaningEn: 'calm, quiet' },
  { stems: ['لطيف', 'لطف', 'لطافة'], root: 'ل-ط-ف', meaningZh: '温润、柔和', meaningEn: 'gentle, pleasant' },
  { stems: ['مشي', 'يمشي', 'ممشى'], root: 'م-ش-ي', meaningZh: '行走、漫步', meaningEn: 'walk, stroll' },
  { stems: ['فهم', 'يفهم', 'مفهوم', 'تفاهم'], root: 'ف-ه-م', meaningZh: '领悟、理解', meaningEn: 'understand, comprehend' },
  { stems: ['واضح', 'وضوح', 'توضيح', 'أوضح'], root: 'و-ض-ح', meaningZh: '澄明、清晰', meaningEn: 'clear, evident' },
  { stems: ['عبارة', 'تعبير', 'يعبر', 'عبر'], root: 'ع-ب-ر', meaningZh: '渡越、表达', meaningEn: 'cross, express' },
  { stems: ['أريد', 'تريد', 'يريد', 'إرادة', 'مراد'], root: 'ر-و-د', meaningZh: '意愿、追求', meaningEn: 'want, will' },
  { stems: ['أصل', 'وصول', 'يصل', 'واصل', 'اتصال', 'تواصل'], root: 'و-ص-ل', meaningZh: '抵达、联结', meaningEn: 'arrive, connect' },
  { stems: ['سؤال', 'يسأل', 'مسألة', 'مسؤول'], root: 'س-أ-ل', meaningZh: '探问、关切', meaningEn: 'ask, inquire' },
  { stems: ['سلام', 'مرحبا', 'سليم', 'إسلام', 'تسليم'], root: 'س-ل-م', meaningZh: '平安、完整', meaningEn: 'peace, wholeness' },
  { stems: ['حقيقة', 'حقيقي', 'تحقيق', 'حق'], root: 'ح-ق-ق', meaningZh: '真实、确凿', meaningEn: 'truth, verify' },
  { stems: ['زمان', 'زمن'], root: 'ز-م-ن', meaningZh: '时序、岁月', meaningEn: 'time, era' },
  { stems: ['حياة', 'يحيى', 'حيوي'], root: 'ح-ي-ي', meaningZh: '生机、生命', meaningEn: 'life, vitality' },
  { stems: ['نور', 'منير', 'تنوير'], root: 'ن-و-ر', meaningZh: '光亮、启迪', meaningEn: 'light, illuminate' },
  { stems: ['شمس', 'مشمس'], root: 'ش-م-س', meaningZh: '太阳、晴朗', meaningEn: 'sun, bright' },
  { stems: ['بلد', 'بلاد', 'مدينة', 'وسط'], root: 'ب-ل-د', meaningZh: '城邦、国土', meaningEn: 'country, city' },
  { stems: ['ثقافة', 'مثقف', 'تثقيف'], root: 'ث-ق-ف', meaningZh: '修养、文化', meaningEn: 'culture, refine' },
  { stems: ['ترجمة', 'مترجم', 'يترجم'], root: 'ت-ر-ج-م', meaningZh: '转译、阐释（四母词根）', meaningEn: 'translate (quadriliteral)' },
  { stems: ['دقيق', 'دقة', 'تدقيق'], root: 'د-ق-ق', meaningZh: '精微、准确', meaningEn: 'precision, exact' },
  { stems: ['فكر', 'تفكير', 'فكرة', 'مفكر'], root: 'ف-ك-ر', meaningZh: '思索、观念', meaningEn: 'think, idea' },
  { stems: ['صوت', 'أصوات', 'تصويت'], root: 'ص-و-ت', meaningZh: '声音、发音', meaningEn: 'voice, sound' },
  { stems: ['دواء', 'مداواة', 'صيدلية'], root: 'د-و-ي', meaningZh: '调养、药石', meaningEn: 'remedy, medicine' },
  { stems: ['قهوة', 'مقهى'], root: 'ق-ه-و', meaningZh: '咖啡、饮肆', meaningEn: 'coffee, cafe' },
  { stems: ['اليوم', 'أيام', 'يومي'], root: 'ي-و-م', meaningZh: '日夜、今日', meaningEn: 'day, daily' },
  { stems: ['أخ', 'أخي', 'إخوة', 'أخوي'], root: 'أ-خ-و', meaningZh: '手足、兄弟', meaningEn: 'brother, kinship' },
  { stems: ['نفس', 'أنفس', 'تنفس'], root: 'ن-ف-س', meaningZh: '气息、自我', meaningEn: 'breath, self' },
  { stems: ['سفر', 'مسافر', 'يسافر'], root: 'س-ف-ر', meaningZh: '远行、启程', meaningEn: 'travel, journey' },
  { stems: ['طريق', 'طريقة', 'مطروق'], root: 'ط-ر-ق', meaningZh: '路径、方法', meaningEn: 'path, way' },
  { stems: ['عمل', 'يعمل', 'عامل', 'معاملة'], root: 'ع-م-ل', meaningZh: '践行、工作', meaningEn: 'work, act' },
];

function stripArabicDiacritics(s: string): string {
  return s
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ة')
    .replace(/ى/g, 'ى')
    .trim();
}

export function extractArabicRoots(text: string, limit = 4): ArabicRootNote[] {
  if (!text || !/[\u0600-\u06FF]/.test(text)) return [];
  const rawWords = text
    .replace(/[،؛؟.!,:;()"'«»\-–—]/g, ' ')
    .split(/\s+/)
    .map(w => w.trim())
    .filter(w => /[\u0621-\u064A]/.test(w));

  const seenRoots = new Set<string>();
  const results: ArabicRootNote[] = [];

  for (const word of rawWords) {
    if (results.length >= limit) break;
    const clean = stripArabicDiacritics(word);
    // Strip common prefixes ال / و / ف / ب / ل for matching
    const unprefixed = clean.replace(/^(وال|فال|بال|كال|لل|ال|و|ف|ب|ل)/, '');
    const candidates = [clean, unprefixed].filter(Boolean);

    let matched: RootDictionaryItem | undefined;
    for (const item of ARABIC_ROOT_DICT) {
      for (const stem of item.stems) {
        const sNorm = stripArabicDiacritics(stem);
        if (candidates.some(c => c === sNorm || (sNorm.length >= 3 && c.startsWith(sNorm) && c.length <= sNorm.length + 3))) {
          matched = item;
          break;
        }
      }
      if (matched) break;
    }

    if (matched && !seenRoots.has(matched.root)) {
      seenRoots.add(matched.root);
      results.push({
        word: word.trim(),
        root: matched.root,
        meaningZh: matched.meaningZh,
        meaningEn: matched.meaningEn,
      });
    }
  }

  return results;
}

export const INK_CORPUS: Record<'ar-zh' | 'zh-ar' | 'en-zh' | 'zh-en', InkCorpusEntry[]> = {
  'ar-zh': [
    {
      src: 'يرى ابن خلدون أن الاجتماع الإنساني ضروري لبقاء العمران وتطور المعرفة.',
      tgt: '伊本·赫勒敦认为，人类的社会聚居是文明存续与知识演进的必然前提。',
      srcRtl: true,
      tgtRtl: false,
      phonetic: "yarā Ibn Khaldūn anna l-ijtimāʿ al-insānī ḍarūrī li-baqāʾ al-ʿumrān wa-taṭawwur al-maʿrifa.",
      nuanceNoteZh: '《历史绪论》核心命题；العمران 常译为「文明」或「社会建构」。',
      nuanceNoteEn: 'Key thesis from Muqaddimah; al-ʿumrān denotes civilization and human habitation.',
    },
    {
      src: 'أهلاً بكم في محاضرة اليوم حول تاريخ اللغة العربية في بلاد الشام.',
      tgt: '欢迎来到今天的课程，我们将探讨黎凡特地区的阿拉伯语演变史。',
      srcRtl: true,
      tgtRtl: false,
      phonetic: 'ahlan bikum fī muḥāḍarat al-yawm ḥawla tārīkh al-lugha al-ʿarabiyya fī Bilād al-Shām.',
      nuanceNoteZh: 'بلاد الشام 泛指包括约旦、叙利亚、黎巴嫩与巴勒斯坦在内的黎凡特地区。',
      nuanceNoteEn: 'Bilād al-Shām refers historically to the Levant region.',
    },
    {
      src: 'دعونا ننتبه إلى الجذر الثلاثي للكلمة، فهو المفتاح الحقيقي للمعنى.',
      tgt: '请注意这个词的三母词根，它才是通往深层语义的真正钥匙。',
      srcRtl: true,
      tgtRtl: false,
      phonetic: 'daʿūnā nantabih ilā l-jadhr al-thulāthī lil-kalima, fa-huwa l-miftāḥ al-ḥaqīqī lil-maʿnā.',
      nuanceNoteZh: '阿拉伯语构词多以三辅音词根（جذر ثلاثي）衍生出整组同源词。',
      nuanceNoteEn: 'Most Arabic vocabulary derives semantically from trilateral consonant roots.',
    },
    {
      src: 'في المساء يكون الجو في عمّان هادئاً ولطيفاً جداً للمشي والقراءة.',
      tgt: '安曼的夜晚总是格外安静而宜人，很适合散步与沉心阅读。',
      srcRtl: true,
      tgtRtl: false,
      phonetic: 'fī l-masāʾ yakūn al-jaww fī ʿAmmān hādiʾan wa-laṭīfan jiddan lil-mashy wa-l-qirāʾa.',
      nuanceNoteZh: '约旦安曼夏秋昼热夜凉，傍晚常是城中阅读与行走的最佳时刻。',
      nuanceNoteEn: 'Amman evenings turn crisp and quiet, ideal for walking and reading.',
    },
  ],
  'zh-ar': [
    {
      src: '你好，请问去约旦大学图书馆怎么走？',
      tgt: 'مرحباً، كيف أصل إلى مكتبة الجامعة الأردنية من فضلك؟',
      srcRtl: false,
      tgtRtl: true,
      phonetic: 'marḥaban, kayfa aṣil ilā maktabat al-jāmiʿa al-urduniyya min faḍlak?',
      standardEquivalent: 'مرحباً، كيف أصل إلى مكتبة الجامعة الأردنية؟ (MSA)',
      nuanceNoteZh: '若改用约旦街头口语可说：مرحبا، وين مكتبة الجامعة الأردنية؟',
      nuanceNoteEn: 'In Jordanian colloquial: marḥaba, wēn maktabat al-jāmiʿa al-urduniyya?',
    },
    {
      src: '今天的讲座非常清晰，我对阿拉伯语词根有了新的理解。',
      tgt: 'كانت محاضرة اليوم واضحة جداً، وأصبح لدي فهم جديد لجذور اللغة العربية.',
      srcRtl: false,
      tgtRtl: true,
      phonetic: 'kānat muḥāḍarat al-yawm wāḍiḥa jiddan, wa-aṣbaḥa ladayya fahm jadīd li-judhūr al-lugha al-ʿarabiyya.',
      nuanceNoteZh: '学术交流中用 واضح（清晰）与 فهم جديد（新理解）最得体自然。',
      nuanceNoteEn: 'Refined academic register suitable for seminars and lectures.',
    },
    {
      src: '请再说一遍，慢一点，我想把这句话记下来。',
      tgt: 'من فضلك أعد ذلك ببطء، أريد أن أدوّن هذه العبارة.',
      srcRtl: false,
      tgtRtl: true,
      phonetic: 'min faḍlak aʿid dhālika bi-buṭʾ, urīdu an udawwin hādhihi l-ʿibāra.',
      nuanceNoteZh: '约旦日常口语可简化为：ممكن تعيدها شوي شوي؟ بدي أكتبها。',
      nuanceNoteEn: 'Colloquial Jordanian phrasing uses shway shway ("slowly").',
    },
  ],
  'en-zh': [
    {
      src: 'True minimalism is the discipline of removing everything that does not serve meaning.',
      tgt: '真正的极简，是克制地移除一切无助于表达意义的元素。',
      srcRtl: false,
      tgtRtl: false,
      nuanceNoteZh: 'discipline 在此取「审慎的自律与克制」，而非生硬译作「纪律」。',
      nuanceNoteEn: 'Here "discipline" carries the sense of deliberate restraint.',
    },
    {
      src: 'When language flows without friction, tools disappear and thought takes center stage.',
      tgt: '当语言的流动不再有阻力，工具便悄然隐去，思想才真正走到中央。',
      srcRtl: false,
      tgtRtl: false,
      nuanceNoteZh: '隐喻流畅：工具隐退，语义居于舞台中央。',
      nuanceNoteEn: 'Idiomatic rendering preserving the quiet metaphor.',
    },
    {
      src: 'Let us pause here and examine how these two historical frameworks intersect.',
      tgt: '我们在这里稍作停顿，审视这两种历史框架是如何交汇的。',
      srcRtl: false,
      tgtRtl: false,
      nuanceNoteZh: '常见于学术研讨与文献对读场景。',
      nuanceNoteEn: 'Common academic transition in comparative readings.',
    },
  ],
  'zh-en': [
    {
      src: '文字一旦落纸凝结，便成为时间中不可逆的刻度。',
      tgt: 'Once words settle onto paper, they become irreversible marks in time.',
      srcRtl: false,
      tgtRtl: false,
      nuanceNoteZh: '凝结译作 settle，保留墨迹徐徐落纸的沉静画面感。',
      nuanceNoteEn: 'Uses "settle" to evoke ink resting on cotton paper.',
    },
    {
      src: '安静的器物，才能承载长久的思考与跨语言的对话。',
      tgt: 'Only a quiet instrument can hold enduring thought and cross-lingual dialogue.',
      srcRtl: false,
      tgtRtl: false,
      nuanceNoteZh: 'instrument 呼应中文「器物」的雅致与功能感。',
      nuanceNoteEn: '"Instrument" echoes the poised utility of a finely made tool.',
    },
  ],
};

export interface ExportableTurn {
  speaker: 'A' | 'B';
  sourceText: string;
  translatedText: string;
  sourceLabel: string;
  targetLabel: string;
  createdAt: string;
  phonetic?: string;
  standardEquivalent?: string;
  dialectVariant?: string;
  nuanceNote?: string;
  rootNotes?: ArabicRootNote[];
}

function triggerBlobDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatHHMM(iso: string): string {
  try {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '--:--';
  }
}

export function exportTranscriptMarkdown(turns: ExportableTurn[]): void {
  const ordered = [...turns].reverse();
  const stamp = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# ONE · 实时翻译双语字幕文稿`,
    ``,
    `> 导出日期：${stamp} · 共 ${ordered.length} 句`,
    ``,
    `---`,
    ``,
  ];

  for (const t of ordered) {
    lines.push(`### ${formatHHMM(t.createdAt)} · ${t.sourceLabel} → ${t.targetLabel}`);
    lines.push(``);
    if (t.sourceText) {
      lines.push(`**原文**：${t.sourceText}`);
      lines.push(``);
    }
    lines.push(`**译文**：${t.translatedText}`);
    if (t.phonetic) lines.push(`- 音标：\`${t.phonetic}\``);
    if (t.standardEquivalent) lines.push(`- 标准语对照 (MSA)：${t.standardEquivalent}`);
    if (t.dialectVariant) lines.push(`- 日常口语变体：${t.dialectVariant}`);
    if (t.rootNotes && t.rootNotes.length > 0) {
      lines.push(`- 词根标注：${t.rootNotes.map(r => `${r.word} [${r.root}] ${r.meaningZh}`).join('；')}`);
    }
    if (t.nuanceNote) lines.push(`- 微注：${t.nuanceNote}`);
    lines.push(``);
  }

  triggerBlobDownload(`one-interpreter-${stamp}.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
}

export function exportTranscriptTxt(turns: ExportableTurn[]): void {
  const ordered = [...turns].reverse();
  const stamp = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `ONE · 实时翻译双语字幕文稿 (${stamp} · 共 ${ordered.length} 句)`,
    `============================================================`,
    ``,
  ];

  for (const t of ordered) {
    lines.push(`[${formatHHMM(t.createdAt)}] ${t.sourceLabel} -> ${t.targetLabel}`);
    if (t.sourceText) lines.push(`原文: ${t.sourceText}`);
    lines.push(`译文: ${t.translatedText}`);
    if (t.phonetic) lines.push(`音标: ${t.phonetic}`);
    if (t.standardEquivalent) lines.push(`标准语对照: ${t.standardEquivalent}`);
    if (t.dialectVariant) lines.push(`口语变体: ${t.dialectVariant}`);
    if (t.rootNotes && t.rootNotes.length > 0) {
      lines.push(`词根: ${t.rootNotes.map(r => `${r.word} [${r.root}] ${r.meaningZh}`).join(' / ')}`);
    }
    if (t.nuanceNote) lines.push(`微注: ${t.nuanceNote}`);
    lines.push(``);
  }

  triggerBlobDownload(`one-interpreter-${stamp}.txt`, lines.join('\n'), 'text/plain;charset=utf-8');
}
