/**
 * Localization helper for Sovereign Real-Time Interpreter (zh | en | ar)
 */
import type { Language } from '../../../types/index.ts';

export type InterpreterLocale = 'zh' | 'en' | 'ar';

export function resolveInterpreterLocale(lang?: Language): InterpreterLocale {
  if (lang === 'ar') return 'ar';
  if (lang === 'zh') return 'zh';
  return 'en';
}

export interface InterpreterCopy {
  title: string;
  subtitleIdle: string;
  listening: string;
  listeningSub: string;
  translating: string;
  startInterpret: string;
  startClassroom: string;
  stop: string;
  connecting: string;
  pause: string;
  resume: string;
  micSource: string;
  systemAudioSource: string;
  quickText: string;
  quickTextPlaceholder: string;
  quickTranslateBtn: string;
  modeSimple: string;
  modeDual: string;
  modeFaceToFace: string;
  modeImmersive: string;
  modeClassroom: string;
  modeUli: string;
  glossary: string;
  cognitiveNotes: string;
  exportLabel: string;
  exportSrt: string;
  exportMd: string;
  exportTxt: string;
  exportPdf: string;
  pipButton: string;
  pipActive: string;
  pipFallbackToast: string;
  pipEmptyHint: string;
  swapLanguages: string;
  moreSettings: string;
  muteTts: string;
  unmuteTts: string;
  stabilityDraft: string;
  stabilityStable: string;
  stabilityFinal: string;
  rttLabel: string;
  firstPartialLabel: string;
  speak: string;
  copy: string;
  copied: string;
  highlight: string;
  saveVocab: string;
  savedVocab: string;
  vocabSyncedToast: string;
  rootAnalysis: string;
  tapWordHint: string;
  pronounce: string;
  addToFsrs: string;
  addedToFsrs: string;
  arabicRoot: string;
  msaNote: string;
  analyzingWord: string;
  noRootFound: string;
  facePartnerLabel: string;
  faceMeLabel: string;
  faceTapToSpeak: string;
  faceListeningNow: string;
  faceEmptyPartner: string;
  faceEmptyMe: string;
  glossaryTitle: string;
  glossaryPacksTitle: string;
  glossaryCustomTitle: string;
  glossarySourcePlaceholder: string;
  glossaryTargetPlaceholder: string;
  glossaryAdd: string;
  glossaryEmpty: string;
  glossaryHitBadge: string;
  shortcutsHint: string;
  earbudFullDuplex: string;
  offlineReady: string;
  directionPartnerToMe: string;
  directionMeToPartner: string;
  liveBadge: string;
  dismiss: string;
  fallbackTextPrompt: string;
}

const COPY_MAP: Record<InterpreterLocale, InterpreterCopy> = {
  zh: {
    title: '实时翻译',
    subtitleIdle: '点击下方开始同传，或使用文字速译与系统音频采集',
    listening: '正在聆听…',
    listeningSub: '实时生成双语字幕',
    translating: '正在翻译…',
    startInterpret: '开始同传',
    startClassroom: '开始听课',
    stop: '结束',
    connecting: '唤醒中…',
    pause: '暂停',
    resume: '继续',
    micSource: '麦克风',
    systemAudioSource: '系统音频',
    quickText: '文字速译',
    quickTextPlaceholder: '输入任意中/阿/英句子，立即译出并支持点词查词根…',
    quickTranslateBtn: '速译',
    modeSimple: '精简字幕',
    modeDual: '双轨课堂',
    modeFaceToFace: '面对面 180°',
    modeImmersive: '全屏沉浸',
    modeClassroom: '课堂·开会',
    modeUli: '语言实验室',
    glossary: '术语表',
    cognitiveNotes: '笔记·词根',
    exportLabel: '导出',
    exportSrt: '导出字幕 (.srt)',
    exportMd: '导出 Markdown (.md)',
    exportTxt: '导出纯文本 (.txt)',
    exportPdf: '导出双语 PDF',
    pipButton: '悬浮字幕',
    pipActive: '悬浮中',
    pipFallbackToast: '当前浏览器不支持独立画中画窗口；切换至 ONE 其他模块时将自动启用内置悬浮双语字幕条。',
    pipEmptyHint: '等待语音输入，实时双语字幕将同步显示于此…',
    swapLanguages: '互换语言',
    moreSettings: '更多',
    muteTts: '关闭自动朗读',
    unmuteTts: '开启自动朗读',
    stabilityDraft: '草稿',
    stabilityStable: '稳定',
    stabilityFinal: '定稿',
    rttLabel: 'RTT',
    firstPartialLabel: '首字',
    speak: '朗读',
    copy: '复制',
    copied: '已复制',
    highlight: '重点',
    saveVocab: '存词',
    savedVocab: '已存',
    vocabSyncedToast: '已存入语言中心 FSRS 生词本',
    rootAnalysis: '词根分析',
    tapWordHint: '点击字幕任意词即可发音、查阿语词根并加入生词本',
    pronounce: '发音',
    addToFsrs: '加入生词本 / FSRS',
    addedToFsrs: '已加入 FSRS',
    arabicRoot: '阿语词根',
    msaNote: '标准阿语 MSA',
    analyzingWord: '正在解析词根与形态…',
    noRootFound: '可一键收藏至语言中心 FSRS 词卡复习',
    facePartnerLabel: '对方',
    faceMeLabel: '我方',
    faceTapToSpeak: '点击发言',
    faceListeningNow: '正在收音…',
    faceEmptyPartner: '对方发言或我方译文将在此大字展示',
    faceEmptyMe: '点击下方按钮开始面对面双向同传',
    glossaryTitle: '实时术语表与领域词包',
    glossaryPacksTitle: '一键加载领域术语包',
    glossaryCustomTitle: '自定义术语映射',
    glossarySourcePlaceholder: '源词（如 Transformer / العمران）',
    glossaryTargetPlaceholder: '目标译法（如 架构 / 文明）',
    glossaryAdd: '添加',
    glossaryEmpty: '尚未配置术语，加载上方领域包或添加专属名词即可实时纠偏',
    glossaryHitBadge: '已命中',
    shortcutsHint: 'Space 启停 · M 静音 · S 互换 · F 全屏 · K 文字',
    earbudFullDuplex: '耳机全双工',
    offlineReady: '离线本地引擎就绪',
    directionPartnerToMe: '对方 → 我方',
    directionMeToPartner: '我方 → 对方',
    liveBadge: '实时',
    dismiss: '收起',
    fallbackTextPrompt: '使用文字速译',
  },
  en: {
    title: 'Real-Time Translation',
    subtitleIdle: 'Tap Start below for live interpretation, or use Quick Text & System Audio capture',
    listening: 'Listening…',
    listeningSub: 'Streaming live bilingual subtitles',
    translating: 'Translating…',
    startInterpret: 'Start',
    startClassroom: 'Start Class',
    stop: 'Stop',
    connecting: 'Connecting…',
    pause: 'Pause',
    resume: 'Resume',
    micSource: 'Mic',
    systemAudioSource: 'System Audio',
    quickText: 'Quick Text',
    quickTextPlaceholder: 'Type or paste any sentence in Chinese, Arabic, or English…',
    quickTranslateBtn: 'Translate',
    modeSimple: 'Minimal',
    modeDual: 'Dual Track',
    modeFaceToFace: 'Face-to-Face 180°',
    modeImmersive: 'Fullscreen',
    modeClassroom: 'Class & Meeting',
    modeUli: 'ULI Lab',
    glossary: 'Glossary',
    cognitiveNotes: 'Notes & ULI',
    exportLabel: 'Export',
    exportSrt: 'Export Subtitles (.srt)',
    exportMd: 'Export Markdown (.md)',
    exportTxt: 'Export Plain Text (.txt)',
    exportPdf: 'Export Bilingual PDF',
    pipButton: 'Floating PiP',
    pipActive: 'PiP Live',
    pipFallbackToast: 'Document Picture-in-Picture is unavailable in this browser. Switching tabs inside ONE already enables the built-in Floating Subtitle Bar.',
    pipEmptyHint: 'Waiting for speech — live bilingual subtitles will stream here…',
    swapLanguages: 'Swap Languages',
    moreSettings: 'More',
    muteTts: 'Mute Auto-Speak',
    unmuteTts: 'Unmute Auto-Speak',
    stabilityDraft: 'Draft',
    stabilityStable: 'Stable',
    stabilityFinal: 'Final',
    rttLabel: 'RTT',
    firstPartialLabel: 'Latency',
    speak: 'Speak',
    copy: 'Copy',
    copied: 'Copied',
    highlight: 'Highlight',
    saveVocab: 'Save',
    savedVocab: 'Saved',
    vocabSyncedToast: 'Saved to Language Center FSRS Deck',
    rootAnalysis: 'Root Analysis',
    tapWordHint: 'Tap any word in subtitles to pronounce, inspect Arabic roots, or save to FSRS',
    pronounce: 'Pronounce',
    addToFsrs: 'Add to FSRS Vocab',
    addedToFsrs: 'Added to FSRS',
    arabicRoot: 'Arabic Root',
    msaNote: 'MSA Standard',
    analyzingWord: 'Analyzing morphology & root…',
    noRootFound: 'Save directly to Language Center FSRS deck for spaced review',
    facePartnerLabel: 'Partner',
    faceMeLabel: 'You',
    faceTapToSpeak: 'Tap to Speak',
    faceListeningNow: 'Listening…',
    faceEmptyPartner: 'Translations for your partner appear here upright for them',
    faceEmptyMe: 'Tap Speak to begin face-to-face bidirectional interpretation',
    glossaryTitle: 'Live Glossary & Domain Packs',
    glossaryPacksTitle: '1-Click Domain Packs',
    glossaryCustomTitle: 'Custom Term Mapping',
    glossarySourcePlaceholder: 'Source term (e.g. Transformer)',
    glossaryTargetPlaceholder: 'Target translation',
    glossaryAdd: 'Add',
    glossaryEmpty: 'No active glossary terms yet. Load a domain pack or add custom terms.',
    glossaryHitBadge: 'Hit',
    shortcutsHint: 'Space Mic · M Mute · S Swap · F Fullscreen · K Text',
    earbudFullDuplex: 'Earbud Full-Duplex',
    offlineReady: 'Offline Engine Ready',
    directionPartnerToMe: 'Partner → You',
    directionMeToPartner: 'You → Partner',
    liveBadge: 'LIVE',
    dismiss: 'Dismiss',
    fallbackTextPrompt: 'Quick Text Input',
  },
  ar: {
    title: 'الترجمة الفورية',
    subtitleIdle: 'اضغط ابدأ للترجمة الصوتية الفورية، أو استخدم النص السريع وصوت النظام',
    listening: 'جاري الاستماع…',
    listeningSub: 'توليد ترجمة ثنائية اللغة مباشرة',
    translating: 'جاري الترجمة…',
    startInterpret: 'ابدأ الترجمة',
    startClassroom: 'ابدأ المحاضرة',
    stop: 'إيقاف',
    connecting: 'جاري الاتصال…',
    pause: 'إيقاف مؤقت',
    resume: 'متابعة',
    micSource: 'الميكروفون',
    systemAudioSource: 'صوت النظام',
    quickText: 'نص سريع',
    quickTextPlaceholder: 'اكتب أو الصق أي جملة بالعربية أو الصينية أو الإنجليزية…',
    quickTranslateBtn: 'ترجم',
    modeSimple: 'ترجمة مركّزة',
    modeDual: 'المسار المزدوج',
    modeFaceToFace: 'وجهاً لوجه 180°',
    modeImmersive: 'ملء الشاشة',
    modeClassroom: 'محاضرة واجتماع',
    modeUli: 'مختبر اللغة',
    glossary: 'المسرد',
    cognitiveNotes: 'الملاحظات والجذور',
    exportLabel: 'تصدير',
    exportSrt: 'تصدير ترجمة (.srt)',
    exportMd: 'تصدير Markdown (.md)',
    exportTxt: 'تصدير نص (.txt)',
    exportPdf: 'تصدير PDF ثنائي',
    pipButton: 'نافذة عائمة',
    pipActive: 'عائمة نشطة',
    pipFallbackToast: 'نافذة الصورة داخل الصورة غير مدعومة هنا؛ التبديل بين تبويبات ONE يُفعّل شريط الترجمة العائم تلقائياً.',
    pipEmptyHint: 'في انتظار الصوت — ستظهر الترجمة الفورية هنا…',
    swapLanguages: 'تبديل اللغتين',
    moreSettings: 'المزيد',
    muteTts: 'كتم النطق التلقائي',
    unmuteTts: 'تفعيل النطق التلقائي',
    stabilityDraft: 'مسودة',
    stabilityStable: 'مستقر',
    stabilityFinal: 'نهائي',
    rttLabel: 'RTT',
    firstPartialLabel: 'الاستجابة',
    speak: 'نطق',
    copy: 'نسخ',
    copied: 'تم النسخ',
    highlight: 'تمييز',
    saveVocab: 'حفظ',
    savedVocab: 'محفوظ',
    vocabSyncedToast: 'تم الحفظ في بطاقات FSRS بمركز اللغة',
    rootAnalysis: 'تحليل الجذر',
    tapWordHint: 'انقر على أي كلمة للنطق وفحص الجذر العربي وحفظها في FSRS',
    pronounce: 'نطق',
    addToFsrs: 'إضافة إلى FSRS',
    addedToFsrs: 'تمت الإضافة',
    arabicRoot: 'الجذر العربي',
    msaNote: 'الفصحى MSA',
    analyzingWord: 'جاري تحليل الصرف والجذر…',
    noRootFound: 'احفظ الكلمة مباشرة في مركز اللغة للمراجعة المتباعدة',
    facePartnerLabel: 'الطرف الآخر',
    faceMeLabel: 'أنت',
    faceTapToSpeak: 'اضغط للتحدث',
    faceListeningNow: 'جاري الاستماع…',
    faceEmptyPartner: 'تظهر الترجمة للطرف المقابل هنا بشكل واضح ومقلوب 180°',
    faceEmptyMe: 'اضغط للتحدث لبدء الترجمة الفورية وجهاً لوجه',
    glossaryTitle: 'المسرد الفوري وحزم المجالات',
    glossaryPacksTitle: 'حزم المصطلحات الجاهزة',
    glossaryCustomTitle: 'إضافة مصطلح مخصص',
    glossarySourcePlaceholder: 'المصطلح المصدر',
    glossaryTargetPlaceholder: 'الترجمة المعتمدة',
    glossaryAdd: 'إضافة',
    glossaryEmpty: 'لا توجد مصطلحات بعد. حمّل حزمة مجال أو أضف مصطلحاً مخصصاً.',
    glossaryHitBadge: 'مطابق',
    shortcutsHint: 'Space تشغيل · M كتم · S تبديل · F شاشة كاملة · K نص',
    earbudFullDuplex: 'سماعة مزدوجة',
    offlineReady: 'المحرك المحلي جاهز',
    directionPartnerToMe: 'الطرف الآخر ← أنت',
    directionMeToPartner: 'أنت ← الطرف الآخر',
    liveBadge: 'مباشر',
    dismiss: 'إغلاق',
    fallbackTextPrompt: 'إدخال نص سريع',
  },
};

export function getInterpreterCopy(lang?: Language): InterpreterCopy {
  return COPY_MAP[resolveInterpreterLocale(lang)];
}
