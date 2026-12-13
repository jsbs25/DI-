/**
 * ONE 实时翻译 · Real-Time Simultaneous Interpreter
 * Unified with EARTH ONE "ONE F 朱砂印 · Bright Clear Glass × Quiet Heritage" design system.
 * Google-first sub-second hybrid engine (Gemini Live Translate + Gemini Flash-Lite speculative captions + OneAI router).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Headphones,
  History,
  Languages,
  Loader2,
  Mic,
  MicOff,
  Pause,
  PhoneCall,
  Play,
  Printer,
  RefreshCw,
  Search,
  Send,
  Feather,
  SlidersHorizontal,
  Square,
  Trash2,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import type {
  AudioControlState,
  InterpreterCapabilitiesResponse,
  InterpreterDocument,
  InterpreterLanguageSpec,
  InterpreterMode,
  InterpreterRecording,
  InterpreterRefinementBundle,
  InterpreterRefinedSegment,
  InterpreterSegment,
  InterpreterSession,
  LiveKitCaptionEvent,
  LivePartialState,
  PdfLayoutType,
  PipelineVersion,
} from '../../services/interpreter/types';
import {
  applyFinalizedSegment,
  applyPartialUpdate,
  createInitialTranscriptStore,
  hydrateFromHistorySegments,
  toInterpreterSegment,
  updateSegmentSpeaker,
  type TranscriptStoreState,
} from '../../services/interpreter/transcriptStore';
import { ChunkedRecordingUploader, InterpreterAudioEngine } from '../../services/interpreter/audioEngine';
import { LiveKitInterpreterSidecar, type LiveKitParticipantTrackState } from '../../services/interpreter/livekitBridge';
import { BreathRings, ElasticSlider, SegmentedControl, WaveBars, oneToast } from '../ui/interactions.tsx';
import { LanguageSelectorModal } from './LanguageSelectorModal';
import LiveIntelligence, { type LiveIntelligenceHandle } from '../live/LiveIntelligence.tsx';

export interface OneInterpreterProps {
  lang?: Language;
  pinkTheme?: boolean;
}

const MODES: Array<{
  id: InterpreterMode;
  zh: string;
  en: string;
  ar: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'face_to_face', zh: '面对面', en: 'Face to Face', ar: 'وجه لوجه', icon: ArrowLeftRight },
  { id: 'classroom', zh: '课堂听讲', en: 'Classroom', ar: 'محاضرة', icon: GraduationCap },
  { id: 'meeting', zh: '商务会议', en: 'Meeting', ar: 'اجتماع', icon: Users },
  { id: 'language_learning', zh: '语言学习', en: 'Learning', ar: 'تعلّم', icon: BookOpen },
  { id: 'live_call', zh: '远程连线', en: 'Remote Room', ar: 'غرفة عن بُعد', icon: PhoneCall },
];

const PDF_LAYOUTS: Array<{
  id: PdfLayoutType;
  zhTitle: string;
  zhDesc: string;
  enTitle: string;
  enDesc: string;
  arTitle: string;
  arDesc: string;
}> = [
  {
    id: 'vertical',
    zhTitle: '上下双语排版',
    zhDesc: '原文在上、译文紧随其下，适合顺畅阅读与课堂复习',
    enTitle: 'Vertical Bilingual',
    enDesc: 'Original paragraph on top with translation directly below',
    arTitle: 'عمودي ثنائي اللغة',
    arDesc: 'النص الأصلي في الأعلى وتليه الترجمة مباشرة',
  },
  {
    id: 'parallel',
    zhTitle: '左右双栏对照',
    zhDesc: '时间戳 + 原文与译文左右并排，适合会议纪要与合同核对',
    enTitle: 'Parallel Columns',
    enDesc: 'Side-by-side two-column table with timestamps',
    arTitle: 'أعمدة متوازية',
    arDesc: 'جدول من عمودين متقابلين مع الطوابع الزمنية',
  },
  {
    id: 'reverse_vertical',
    zhTitle: '译文优先排版',
    zhDesc: '译文置顶呈现、原文附后对照，适合快速审阅重点',
    enTitle: 'Translation First',
    enDesc: 'Translated text highlighted first, original below',
    arTitle: 'الترجمة أولاً',
    arDesc: 'تظهر الترجمة أولاً ويليها النص الأصلي',
  },
  {
    id: 'multilingual',
    zhTitle: '多语笔记归档',
    zhDesc: '完整收录发言人、语向、双语全文与术语备注',
    enTitle: 'Multilingual Record',
    enDesc: 'Complete record with speaker labels, timestamps, and notes',
    arTitle: 'سجل متعدد اللغات',
    arDesc: 'سجل شامل للمتحدثين والترجمة والملاحظات',
  },
];

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatMs(ms: number): string {
  return formatTimer(Math.floor(Math.max(0, ms) / 1000));
}

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const OneInterpreter: React.FC<OneInterpreterProps> = ({ lang = 'zh', pinkTheme = false }) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';

  const t = useMemo(() => {
    if (isZh) {
      return {
        eyebrow: 'ONE 独一 · 实时翻译',
        heroTitle: '实时同声传译',
        heroSub: '开口即出双语字幕与自然语音 · 支持 74 种语言与高清双语 PDF 导出',
        audioBtn: '语音设置',
        archiveBtn: '历史记录',
        secControl: '语种与同传',
        secControlEn: 'Studio',
        secStage: '双语工作区',
        secStageEn: 'Workspace',
        myLang: '我方语言',
        otherLang: '对方语言',
        swapLang: '互换语种',
        startBtn: '开始实时翻译',
        connectingBtn: '正在连接语音引擎…',
        reconnectingBtn: '正在自动重连…',
        stopBtn: '结束并保存',
        liveStatus: '正在实时同传',
        textOnlyTitle: '实时语音暂不可用，已切换为打字翻译',
        textOnlyDesc: '服务端未配置语音 Key，麦克风同传暂时用不了；在下方输入文字仍可即时翻译并朗读。',
        dirAuto: '双向自动识别',
        dirA: '仅译我方',
        dirB: '仅译对方',
        recordToggle: '同步保存录音',
        recBadge: '录音中',
        consentTitle: '录音隐私确认',
        consentBody: '开启同步录音后，本次对话音频将安全保存至您的个人记录库，便于会后点击字幕回听原声。请确保对方知情并同意录音。',
        consentConfirm: '确认并开启录音',
        consentCancel: '暂不录音',
        tabStream: '实时字幕',
        tabRefined: '精校笔记',
        tabPdf: '双语 PDF',
        tabRemote: '远程连线',
        quickPlaceholder: '不方便开口？输入文字即可极速翻译并语音播报…',
        quickSend: '翻译',
        emptyTitle: '点击上方「开始实时翻译」，开口即译',
        emptyDesc: '无需手动切换方向，系统自动识别双方语种，毫秒级呈现双语字幕并自然播报。也可在下方直接输入文字测试。',
        livePreviewTag: '实时速译',
        stateListening: '聆听中…',
        stateRecognizing: '识别中',
        stateTranslating: '翻译中',
        stateFinalized: '已定稿',
        stateRevised: '已校订',
        pipelineLabel: '音频帧格式',
        pipelineLegacy: '兼容 PCM16 格式',
        pipelineV2: '带序号的 PCM16 格式（推荐）',
        replay: '朗读',
        savePhrase: '存入语言中心',
        speakerMe: '我方',
        speakerOther: '对方',
        speakerUncertain: '待确认',
        save: '保存',
        cancel: '取消',
        audioPanelTitle: '语音播报与音量',
        autoPlay: '自动朗读译文',
        mute: '静音',
        unmute: '取消静音',
        audioMode: '播报模式',
        translatedOnly: '仅听译文',
        duckingMode: '保留原声（播报时自动压低）',
        translatedVol: '译文音量',
        originalVol: '原声音量',
        outputDevice: '输出设备与引擎',
        sysDefault: '系统默认扬声器',
        sysDefaultHint: '由系统自动管理音频输出',
        engineAuto: '极速实时通道（推荐 · 自动择优）',
        engineGemini: '高速实时语音通道（65+ 语种）',
        engineOpenai: '备用实时语音通道',
        engineFallback: '标准文本语音通道',
        iosHint: 'iPhone / iPad 提示：同传期间请保持屏幕常亮，佩戴耳机可获得最清晰的双语听感。',
        refineTitle: '会后精校与学习笔记',
        refineDesc: '整理口语断句与标点、核对专有名词，生成摘要、词汇与术语表；原始实录将独立保留。',
        refineBtn: '生成精校笔记',
        refiningBtn: '正在整理精校…',
        summaryTitle: '内容摘要',
        vocabTitle: '重点词汇与表达',
        glossaryTitle: '专业术语表',
        notesTitle: '学习笔记',
        refinedListTitle: '精校双语对照（原稿已独立保留）',
        addToLangCenter: '加入词库',
        pdfTitle: '导出高清双语 PDF',
        pdfDesc: '内置思源黑体矢量中文字库与阿拉伯语从右向左排版，文字清晰锐利、分页工整，支持直接下载或网页打印。',
        pdfUseRefined: '采用精校文本',
        pdfIncSummary: '附带内容摘要',
        pdfIncVocab: '附带重点词汇',
        pdfIncGlossary: '附带术语表',
        pdfIncNotes: '附带学习笔记',
        pdfGenBtn: '生成双语 PDF',
        pdfGenBusy: '正在排版生成…',
        pdfDownload: '下载最新 PDF',
        pdfHtmlPrint: '网页预览 / 打印',
        savedPdfs: '已生成的 PDF 文档',
        noPdfs: '本次对话尚未生成 PDF，点击左侧即可一键排版导出。',
        archiveTitle: '翻译历史记录',
        archiveSearch: '搜索标题或对话内容…',
        allModes: '全部场景',
        noArchive: '暂无保存的翻译记录',
        rename: '重命名',
        segsUnit: '条',
        hasAudio: '含录音',
        hasRefined: '已精校',
        remoteTitle: '远程会议房间同传',
        remoteDesc: '接入独立远程语音房间，自动区分每位发言人音轨并实时推送个人目标语字幕与语音。',
        remoteUrl: '房间服务地址 (wss://...)',
        remoteToken: '房间访问令牌',
        remoteListenLang: '我的收听语言',
        remoteConnect: '连接远程房间',
        remoteDisconnect: '断开连接',
        remoteCaptions: '远程实时字幕',
        remoteEmpty: '连接后，远端发言人的实时双语字幕将在这里同步显示。',
        selectMyTitle: '选择我方语言',
        selectOtherTitle: '选择对方语言',
        selectListenTitle: '选择收听语言',
        recordingBar: '本次对话录音回放（点击任意字幕即可跳转对应时间点）',
        toastSignIn: '实时翻译暂时不可用，请稍后再试。',
        toastNetwork: '网络连接异常，请稍后重试。',
        toastRecSaved: '录音已安全保存。',
        toastSpeakerSaved: '已更新发言人名称。',
        toastRefineDone: '精校笔记已生成，原始实录完整保留。',
        toastPdfDone: (p: number) => `高清双语 PDF 已生成（共 ${p} 页）。`,
        toastVocabSaved: (term: string) => `已将「${term}」存入语言中心词库。`,
        toastDeleted: '已删除该记录及关联文件。',
      };
    }
    if (isAr) {
      return {
        eyebrow: 'ONE · الترجمة الفورية',
        heroTitle: 'المترجم الفوري المباشر',
        heroSub: 'ترجمة فورية بالصوت والنص لأكثر من 74 لغة مع تصدير PDF ثنائي اللغة',
        audioBtn: 'الصوت',
        archiveBtn: 'السجل',
        secControl: 'اللغات والترجمة',
        secControlEn: 'Studio',
        secStage: 'مساحة الترجمة',
        secStageEn: 'Workspace',
        myLang: 'لغتي',
        otherLang: 'لغة الطرف الآخر',
        swapLang: 'تبديل اللغات',
        startBtn: 'بدء الترجمة الفورية',
        connectingBtn: 'جارٍ الاتصال…',
        reconnectingBtn: 'إعادة الاتصال…',
        stopBtn: 'إنهاء وحفظ',
        liveStatus: 'الترجمة الفورية نشطة',
        textOnlyTitle: 'الصوت المباشر غير متاح حالياً، تم التبديل إلى الترجمة الكتابية',
        textOnlyDesc: 'لم يتم إعداد مفتاح الصوت في الخادم، لذا لا يعمل التعرّف على الكلام حالياً. ما زال بإمكانك الكتابة بالأسفل للترجمة الفورية والنطق.',
        dirAuto: 'ثنائي تلقائي',
        dirA: 'لغتي فقط',
        dirB: 'الطرف الآخر',
        recordToggle: 'حفظ التسجيل الصوتي',
        recBadge: 'تسجيل',
        consentTitle: 'تأكيد تسجيل الصوت',
        consentBody: 'سيتم حفظ التسجيل الصوتي بأمان في أرشيفك الشخصي لإعادة الاستماع. يرجى التأكد من موافقة جميع الأطراف.',
        consentConfirm: 'موافق وبدء التسجيل',
        consentCancel: 'إلغاء',
        tabStream: 'الترجمة المباشرة',
        tabRefined: 'تنقيح ذكي',
        tabPdf: 'تصدير PDF',
        tabRemote: 'غرفة عن بُعد',
        quickPlaceholder: 'اكتب أي عبارة للترجمة الفورية والنطق الصوتي…',
        quickSend: 'ترجمة',
        emptyTitle: 'اضغط «بدء الترجمة الفورية» وتحدث بحرية',
        emptyDesc: 'يتعرف النظام تلقائياً على اللغة ويترجم بالصوت والنص في لحظتها، أو اكتب بالأسفل للترجمة السريعة.',
        livePreviewTag: 'معاينة فورية',
        stateListening: 'جارٍ الاستماع…',
        stateRecognizing: 'جارٍ التعرف',
        stateTranslating: 'جارٍ الترجمة',
        stateFinalized: 'معتمد',
        stateRevised: 'منقّح',
        pipelineLabel: 'تنسيق إطارات الصوت',
        pipelineLegacy: 'تنسيق PCM16 المتوافق',
        pipelineV2: 'PCM16 مع ترقيم الإطارات (موصى به)',
        replay: 'استماع',
        savePhrase: 'حفظ للمكتبة',
        speakerMe: 'أنا',
        speakerOther: 'الطرف الآخر',
        speakerUncertain: 'غير مؤكد',
        save: 'حفظ',
        cancel: 'إلغاء',
        audioPanelTitle: 'إعدادات الصوت والخلط',
        autoPlay: 'تشغيل الصوت تلقائياً',
        mute: 'كتم',
        unmute: 'إلغاء الكتم',
        audioMode: 'وضع الصوت',
        translatedOnly: 'الترجمة فقط',
        duckingMode: 'الأصل + خفض تلقائي',
        translatedVol: 'صوت الترجمة',
        originalVol: 'الصوت الأصلي',
        outputDevice: 'جهاز الإخراج والمحرك',
        sysDefault: 'الافتراضي للنظام',
        sysDefaultHint: 'يدير النظام إخراج الصوت تلقائياً',
        engineAuto: 'مسار فائق السرعة (تلقائي)',
        engineGemini: 'المسار الصوتي المباشر (65+ لغة)',
        engineOpenai: 'محرك احتياطي مباشر',
        engineFallback: 'المسار القياسي',
        iosHint: 'نصيحة iOS: أبقِ الشاشة مضاءة واستخدم السماعات لأفضل جودة صوت ثنائية.',
        refineTitle: 'التنقيح الذكي وملاحظات التعلم',
        refineDesc: 'تحسين الترقيم والمصطلحات وإنشاء ملخص وقائمة مفردات مع الحفاظ الكامل على النص الأصلي.',
        refineBtn: 'تشغيل التنقيح الذكي',
        refiningBtn: 'جارٍ التنقيح…',
        summaryTitle: 'الملخص',
        vocabTitle: 'المفردات الأساسية',
        glossaryTitle: 'مسرد المصطلحات',
        notesTitle: 'ملاحظات التعلم',
        refinedListTitle: 'النص المنقّح (الأصل محفوظ بالكامل)',
        addToLangCenter: 'إضافة لمركز اللغات',
        pdfTitle: 'إنشاء ملف PDF ثنائي اللغة',
        pdfDesc: 'يدعم الخطوط العربية من اليمين لليسار والصينية والإنجليزية بوضوح عالٍ وطباعة احترافية.',
        pdfUseRefined: 'استخدام النص المنقّح',
        pdfIncSummary: 'تضمين الملخص',
        pdfIncVocab: 'تضمين المفردات',
        pdfIncGlossary: 'تضمين المسرد',
        pdfIncNotes: 'تضمين الملاحظات',
        pdfGenBtn: 'إنشاء PDF ثنائي اللغة',
        pdfGenBusy: 'جارٍ التجهيز…',
        pdfDownload: 'تحميل أحدث PDF',
        pdfHtmlPrint: 'معاينة / طباعة',
        savedPdfs: 'ملفات PDF المحفوظة',
        noPdfs: 'لم يتم إنشاء ملفات PDF لهذه الجلسة بعد.',
        archiveTitle: 'سجل الترجمة',
        archiveSearch: 'ابحث في العناوين أو النصوص…',
        allModes: 'كل الأوضاع',
        noArchive: 'لا توجد جلسات محفوظة بعد',
        rename: 'تسمية',
        segsUnit: 'فقرة',
        hasAudio: 'صوت',
        hasRefined: 'منقّح',
        remoteTitle: 'الترجمة الفورية للغرف عن بُعد',
        remoteDesc: 'اتصل بغرفة صوتية لترجمة كل متحدث على حدة.',
        remoteUrl: 'عنوان الخادم (wss://...)',
        remoteToken: 'رمز الغرفة',
        remoteListenLang: 'لغة الاستماع',
        remoteConnect: 'اتصال',
        remoteDisconnect: 'قطع الاتصال',
        remoteCaptions: 'الترجمة المباشرة للغرفة',
        remoteEmpty: 'ستظهر ترجمة المتحدثين هنا فور الاتصال.',
        selectMyTitle: 'اختر لغتي',
        selectOtherTitle: 'اختر لغة الطرف الآخر',
        selectListenTitle: 'اختر لغة الاستماع',
        recordingBar: 'تسجيل الجلسة (اضغط على أي فقرة للانتقال لوقتها)',
        toastSignIn: 'الترجمة الفورية غير متاحة مؤقتاً، حاول مرة أخرى.',
        toastNetwork: 'تعذر الاتصال بالشبكة.',
        toastRecSaved: 'تم حفظ التسجيل بنجاح.',
        toastSpeakerSaved: 'تم تحديث اسم المتحدث.',
        toastRefineDone: 'تم إنشاء النسخة المنقحة مع حفظ الأصل.',
        toastPdfDone: (p: number) => `تم إنشاء ملف PDF (${p} صفحة).`,
        toastVocabSaved: (term: string) => `تم حفظ «${term}» في مركز اللغات.`,
        toastDeleted: 'تم حذف الجلسة والملفات المرتبطة.',
      };
    }
    return {
      eyebrow: 'ONE · Real-Time Translation',
      heroTitle: 'Live Simultaneous Interpreter',
      heroSub: 'Instant bidirectional captions & natural voice · 74 languages · crisp bilingual PDF export',
      audioBtn: 'Audio',
      archiveBtn: 'History',
      secControl: 'Languages & Live Control',
      secControlEn: 'Studio',
      secStage: 'Bilingual Workspace',
      secStageEn: 'Workspace',
      myLang: 'My Language',
      otherLang: 'Other Language',
      swapLang: 'Swap languages',
      startBtn: 'Start Live Translation',
      connectingBtn: 'Connecting…',
      reconnectingBtn: 'Reconnecting…',
      stopBtn: 'End & Save',
      liveStatus: 'Live interpreting',
      textOnlyTitle: 'Live voice is unavailable — switched to text translation',
      textOnlyDesc: 'No voice key is configured on the server, so microphone interpreting is off for now. Type below for instant translation and playback.',
      dirAuto: 'Auto Bidirectional',
      dirA: 'My Side Only',
      dirB: 'Other Side Only',
      recordToggle: 'Save audio recording',
      recBadge: 'REC',
      consentTitle: 'Recording Consent',
      consentBody: 'Audio will be stored privately in your archive so you can click any line to replay original speech. Please confirm all participants consent.',
      consentConfirm: 'Confirm & Record',
      consentCancel: 'Not now',
      tabStream: 'Live Stream',
      tabRefined: 'Polished Notes',
      tabPdf: 'Bilingual PDF',
      tabRemote: 'Remote Room',
      quickPlaceholder: 'Type a phrase for instant translation and voice playback…',
      quickSend: 'Translate',
      emptyTitle: 'Press “Start Live Translation” and speak naturally',
      emptyDesc: 'Bidirectional speech is detected automatically with instant subtitles and voice, or type below for silent translation.',
      livePreviewTag: 'Instant preview',
      stateListening: 'Listening…',
      stateRecognizing: 'Recognizing',
      stateTranslating: 'Translating',
      stateFinalized: 'Finalized',
      stateRevised: 'Revised',
      pipelineLabel: 'Audio Frame Format',
      pipelineLegacy: 'Compatible PCM16 format',
      pipelineV2: 'Sequenced PCM16 format (recommended)',
      replay: 'Speak',
      savePhrase: 'Save phrase',
      speakerMe: 'Me',
      speakerOther: 'Other',
      speakerUncertain: 'check',
      save: 'Save',
      cancel: 'Cancel',
      audioPanelTitle: 'Voice Playback & Mixer',
      autoPlay: 'Auto-speak translations',
      mute: 'Mute',
      unmute: 'Unmute',
      audioMode: 'Playback Mode',
      translatedOnly: 'Translation Only',
      duckingMode: 'Original + Auto-Duck',
      translatedVol: 'Translated Voice',
      originalVol: 'Original Audio',
      outputDevice: 'Output Device & Engine',
      sysDefault: 'System Default Speaker',
      sysDefaultHint: 'Managed automatically by browser',
      engineAuto: 'Ultra-Fast Live Route (Recommended)',
      engineGemini: 'Primary Live Voice Route (65+ langs)',
      engineOpenai: 'Secondary Live Voice Route',
      engineFallback: 'Standard Text-to-Voice Route',
      iosHint: 'iOS Safari: Keep screen awake during live interpretation and use earbuds for clearest bidirectional sound.',
      refineTitle: 'Post-Session Polish & Study Notes',
      refineDesc: 'Refines punctuation and terminology, extracts an executive summary, vocabulary, and glossary while preserving your raw transcript.',
      refineBtn: 'Generate Polish & Notes',
      refiningBtn: 'Refining…',
      summaryTitle: 'Summary',
      vocabTitle: 'Key Vocabulary & Phrases',
      glossaryTitle: 'Terminology Glossary',
      notesTitle: 'Learning Notes',
      refinedListTitle: 'Polished Transcript (Raw preserved separately)',
      addToLangCenter: 'Save to Library',
      pdfTitle: 'Export Bilingual PDF',
      pdfDesc: 'Publication-grade vector CJK, Latin, and RTL Arabic typography with clean pagination, download, and browser print view.',
      pdfUseRefined: 'Use polished text',
      pdfIncSummary: 'Include summary',
      pdfIncVocab: 'Include vocabulary',
      pdfIncGlossary: 'Include glossary',
      pdfIncNotes: 'Include learning notes',
      pdfGenBtn: 'Generate Bilingual PDF',
      pdfGenBusy: 'Rendering PDF…',
      pdfDownload: 'Download Latest PDF',
      pdfHtmlPrint: 'Preview / Print',
      savedPdfs: 'Saved PDF Documents',
      noPdfs: 'No PDF exported for this session yet.',
      archiveTitle: 'Translation History',
      archiveSearch: 'Search titles or transcripts…',
      allModes: 'All Modes',
      noArchive: 'No saved sessions yet.',
      rename: 'Rename',
      segsUnit: 'lines',
      hasAudio: 'Audio',
      hasRefined: 'Polished',
      remoteTitle: 'Remote Room Sidecar',
      remoteDesc: 'Join a remote room to translate each participant’s audio track independently.',
      remoteUrl: 'Room Server URL (wss://...)',
      remoteToken: 'Room Access Token',
      remoteListenLang: 'My Listening Language',
      remoteConnect: 'Connect Room',
      remoteDisconnect: 'Disconnect',
      remoteCaptions: 'Remote Live Captions',
      remoteEmpty: 'Translated captions from remote speakers will appear here.',
      selectMyTitle: 'Select My Language',
      selectOtherTitle: 'Select Other Language',
      selectListenTitle: 'Select Listening Language',
      recordingBar: 'Session Recording (click any caption to jump to that moment)',
      toastSignIn: 'Live Translation is temporarily unavailable, please retry.',
      toastNetwork: 'Network error, please try again.',
      toastRecSaved: 'Recording saved securely.',
      toastSpeakerSaved: 'Speaker name updated.',
      toastRefineDone: 'Polished notes ready (raw transcript preserved).',
      toastPdfDone: (p: number) => `Bilingual PDF ready (${p} page${p > 1 ? 's' : ''}).`,
      toastVocabSaved: (term: string) => `Saved “${term}” to Language Center.`,
      toastDeleted: 'Session and files removed.',
    };
  }, [isZh, isAr]);

  const accent = pinkTheme ? 'var(--i2-pink-strong)' : 'var(--i2-seal, var(--i2-brand))';
  const accentSoft = pinkTheme ? 'var(--i2-pink-soft)' : 'var(--i2-brand-soft)';
  const mutedText = pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)';

  // Capabilities & languages
  const [capabilities, setCapabilities] = useState<InterpreterCapabilitiesResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Active mode & languages
  const [mode, setMode] = useState<InterpreterMode>('face_to_face');
  const [myLanguage, setMyLanguage] = useState<string>('zh');
  const [otherLanguage, setOtherLanguage] = useState<string>('en');
  const [bidirectional] = useState<boolean>(true);
  const [activeSpeakerDir, setActiveSpeakerDir] = useState<'AUTO' | 'A' | 'B'>('AUTO');
  const [preferProvider, setPreferProvider] = useState<'auto' | 'openai' | 'gemini' | 'fallback'>('auto');
  const [pipelineVersion, setPipelineVersion] = useState<PipelineVersion>('v2');

  // Language selector modal
  const [langModalTarget, setLangModalTarget] = useState<'my' | 'other' | 'livekit' | null>(null);

  // Active session & live state
  const [activeSession, setActiveSession] = useState<InterpreterSession | null>(null);
  const [engineStatus, setEngineStatus] = useState<'idle' | 'connecting' | 'live' | 'reconnecting' | 'error' | 'text-only'>('idle');
  // F2：服务端无语音 Key 时的纯文本降级（不再假装“正在实时同传”）。
  const [textOnlyMode, setTextOnlyMode] = useState(false);
  // F6：游客付费路熔断降级原因（常驻明示，不静默降级）。
  const [degradedNotice, setDegradedNotice] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [elapsedSec, setElapsedSec] = useState<number>(0);

  // Unified segment-identity transcript store (prevents livePartials vs segments duplication/desync)
  const [transcriptStore, setTranscriptStore] = useState<TranscriptStoreState>(() => createInitialTranscriptStore());
  const reconciledSegments = useMemo(
    () =>
      transcriptStore.orderedIds
        .map((id) => transcriptStore.byId[id])
        .filter((s): s is NonNullable<typeof s> => Boolean(s && (s.sourceText.trim() || s.translatedText.trim()))),
    [transcriptStore],
  );
  const segments = useMemo(
    () => reconciledSegments.filter((s) => s.isFinalized).map((s) => toInterpreterSegment(s, activeSession?.id || '')),
    [reconciledSegments, activeSession?.id],
  );
  const activeProvisionalCount = useMemo(
    () => reconciledSegments.filter((s) => !s.isFinalized).length,
    [reconciledSegments],
  );
  const [refinedSegments, setRefinedSegments] = useState<InterpreterRefinedSegment[]>([]);
  const [refinementBundle, setRefinementBundle] = useState<InterpreterRefinementBundle | null>(null);
  const [refining, setRefining] = useState<boolean>(false);

  // Speaker correction inline editor
  const [editingSpeakerSegId, setEditingSpeakerSegId] = useState<string | null>(null);
  const [editingSpeakerName, setEditingSpeakerName] = useState<string>('');

  // Quick text utterance input
  const [quickText, setQuickText] = useState<string>('');
  const [sendingQuickText, setSendingQuickText] = useState<boolean>(false);
  const [replayingSegId, setReplayingSegId] = useState<string | null>(null);

  // Per-session V2 diagnostics. These are provider/ASR response timings, not total conversation latency.
  const [firstSourceMs, setFirstSourceMs] = useState<number | null>(null);
  const [firstTokenMs, setFirstTokenMs] = useState<number | null>(null);
  const [finalTranslationMs, setFinalTranslationMs] = useState<number | null>(null);
  // 2026-12-12 追加：声纹识别到的当前说话人（按声音分，不是按通道）
  const [voiceSpeakers, setVoiceSpeakers] = useState<Record<string, { label: string; confidence: number }>>({});
  // A4 接线：链路状态（legacy/live-shadow/live-new）、健康快照、学习卡片、上行丢帧。
  // 默认 legacy 时只有链路标签，健康/卡片仅新链路事件到达后出现。
  const [pipelineStatus, setPipelineStatus] = useState<{
    pipeline: string;
    asrProvider?: string;
    asrLocality?: string;
    ttsProvider?: string;
  } | null>(null);
  const [liveHealth, setLiveHealth] = useState<{ status: string; message: string; droppedFrames: number } | null>(null);
  const [learningCard, setLearningCard] = useState<any | null>(null);
  const [uplinkDropped, setUplinkDropped] = useState<number>(0);
  // A4：新界面挂载（仅 live-new 时显示，与旧界面并存，旧字幕逻辑不动）。
  const liveIntelligenceRef = useRef<LiveIntelligenceHandle | null>(null);
  const liveSeqRef = useRef<{ next: number; bySegment: Map<string, { seq: number; version: number }> }>({
    next: 1,
    bySegment: new Map(),
  });
  const feedLiveIntelligence = useCallback(
    (input: {
      segmentId: string;
      sourceText: string;
      targetText: string;
      status: 'PARTIAL' | 'FINAL';
      speakerId?: string;
      speakerLabel?: string;
      targetLanguage?: string;
    }) => {
      if (!input.segmentId || input.segmentId === 'spec_live') return;
      const state = liveSeqRef.current;
      let entry = state.bySegment.get(input.segmentId);
      if (!entry) {
        entry = { seq: state.next++, version: 0 };
        state.bySegment.set(input.segmentId, entry);
      }
      entry.version += 1;
      liveIntelligenceRef.current?.ingest({
        segmentId: input.segmentId,
        sequenceNumber: entry.seq,
        sourceText: input.sourceText,
        targetText: input.targetText,
        version: entry.version,
        status: input.status,
        speakerId: input.speakerId,
        speakerLabel: input.speakerLabel,
        targetLanguage: input.targetLanguage,
      });
    },
    [],
  );

  // Audio playback controls
  const [showAudioMixer, setShowAudioMixer] = useState<boolean>(false);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioControls, setAudioControls] = useState<AudioControlState>({
    playbackMode: 'ducking',
    translatedVolume: 0.92,
    originalVolume: 0.3,
    autoPlay: true,
    muted: false,
    outputDeviceId: '',
  });

  // Recording controls
  const [recordEnabled, setRecordEnabled] = useState<boolean>(false);
  const [consentConfirmed, setConsentConfirmed] = useState<boolean>(false);
  const [showConsentPrompt, setShowConsentPrompt] = useState<boolean>(false);
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused' | 'finalizing' | 'saved' | 'error'>('idle');
  const [recordings, setRecordings] = useState<InterpreterRecording[]>([]);
  const [activeAudioUrl, setActiveAudioUrl] = useState<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  // Workspace tab
  const [activeTab, setActiveTab] = useState<'stream' | 'refined' | 'pdf' | 'livekit'>('stream');

  // PDF Export controls
  const [pdfLayout, setPdfLayout] = useState<PdfLayoutType>('parallel');
  const [pdfUseRefined, setPdfUseRefined] = useState<boolean>(false);
  const [pdfIncludeSummary, setPdfIncludeSummary] = useState<boolean>(true);
  const [pdfIncludeVocab, setPdfIncludeVocab] = useState<boolean>(true);
  const [pdfIncludeGlossary, setPdfIncludeGlossary] = useState<boolean>(true);
  const [pdfIncludeNotes, setPdfIncludeNotes] = useState<boolean>(true);
  const [generatingPdf, setGeneratingPdf] = useState<boolean>(false);
  const [documents, setDocuments] = useState<InterpreterDocument[]>([]);
  const [latestPdfUrl, setLatestPdfUrl] = useState<string | null>(null);

  // Archive drawer
  const [showArchive, setShowArchive] = useState<boolean>(false);
  const [archiveSessions, setArchiveSessions] = useState<InterpreterSession[]>([]);
  const [archiveSearch, setArchiveSearch] = useState<string>('');
  const [archiveModeFilter, setArchiveModeFilter] = useState<string>('all');
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');

  // Remote Room Sidecar (LiveKit)
  const [lkUrl, setLkUrl] = useState<string>('');
  const [lkToken, setLkToken] = useState<string>('');
  const [lkTargetLang, setLkTargetLang] = useState<string>('zh');
  const [lkStatus, setLkStatus] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');
  const [lkDetail, setLkDetail] = useState<string>('');
  const [lkParticipants, setLkParticipants] = useState<LiveKitParticipantTrackState[]>([]);
  const [lkCaptions, setLkCaptions] = useState<LiveKitCaptionEvent[]>([]);

  // Refs for engines
  const engineRef = useRef<InterpreterAudioEngine | null>(null);
  const recorderRef = useRef<ChunkedRecordingUploader | null>(null);
  const lkSidecarRef = useRef<LiveKitInterpreterSidecar | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const startingRef = useRef<boolean>(false);
  const replayAudioRef = useRef<{ el: HTMLAudioElement; url: string } | null>(null);

  const showToast = useCallback((msg: string) => {
    oneToast(msg);
  }, []);

  const fetchCapabilities = useCallback(async () => {
    try {
      const res = await fetch('/api/interpreter/capabilities', { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data?.error || t.toastSignIn);
        return;
      }
      setCapabilities(data);
      setLoadError(null);
    } catch {
      setLoadError(t.toastNetwork);
    }
  }, [t.toastNetwork, t.toastSignIn]);

  const fetchArchive = useCallback(
    async (search = archiveSearch, modeFilter = archiveModeFilter) => {
      try {
        const qs = new URLSearchParams();
        if (search.trim()) qs.set('search', search.trim());
        if (modeFilter !== 'all') qs.set('mode', modeFilter);
        const res = await fetch(`/api/interpreter/sessions?${qs.toString()}`, { credentials: 'include' });
        const data = await res.json();
        if (res.ok && Array.isArray(data.sessions)) {
          setArchiveSessions(data.sessions);
        }
      } catch {}
    },
    [archiveSearch, archiveModeFilter],
  );

  useEffect(() => {
    void fetchCapabilities();
    void fetchArchive('', 'all');
  }, [fetchCapabilities, fetchArchive]);

  // F6：入口预检——游客付费额度已熔断时提前明示降级，不等点开始才报错。
  useEffect(() => {
    const gb = capabilities?.guestBreaker;
    if (gb?.tripped && gb.message) {
      setDegradedNotice(gb.message);
      setTextOnlyMode(true);
    }
  }, [capabilities?.guestBreaker?.tripped, capabilities?.guestBreaker?.message]);

  useEffect(() => {
    if (!showAudioMixer || !navigator.mediaDevices?.enumerateDevices) return;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setOutputDevices(list.filter((d) => d.kind === 'audiooutput')))
      .catch(() => {});
  }, [showAudioMixer]);

  useEffect(() => {
    if (engineStatus !== 'live' && engineStatus !== 'reconnecting') return;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [engineStatus]);

  useEffect(() => {
    return () => {
      engineRef.current?.stop();
      lkSidecarRef.current?.disconnect();
      if (replayAudioRef.current) {
        try {
          replayAudioRef.current.el.pause();
          URL.revokeObjectURL(replayAudioRef.current.url);
        } catch {}
        replayAudioRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {}
      }
    };
  }, []);

  useEffect(() => {
    engineRef.current?.updateAudioControls(audioControls);
    lkSidecarRef.current?.setOriginalVolume(
      audioControls.playbackMode === 'translated_only' ? 0 : audioControls.originalVolume,
    );
  }, [audioControls]);

  const langByCode = useMemo(() => {
    const map = new Map<string, InterpreterLanguageSpec>();
    for (const l of capabilities?.languages || []) map.set(l.code, l);
    return map;
  }, [capabilities]);

  const myLangSpec = langByCode.get(myLanguage);
  const otherLangSpec = langByCode.get(otherLanguage);

  const displayLangName = useCallback(
    (code: string) => {
      const spec = langByCode.get(code);
      if (!spec) return code.toUpperCase();
      if (isZh) return spec.nameZh || spec.nameNative;
      if (isAr) return spec.nameNative;
      return spec.nameEn;
    },
    [langByCode, isZh, isAr],
  );

  const displayLangSub = useCallback(
    (code: string) => {
      const spec = langByCode.get(code);
      if (!spec) return code.toUpperCase();
      if (isZh) return `${spec.nameNative} · ${spec.code.toUpperCase()}`;
      return `${spec.nameNative} · ${spec.code.toUpperCase()}`;
    },
    [langByCode, isZh],
  );

  const isMobileSafari = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent;
    return /iP(hone|ad|od)/i.test(ua) && /WebKit/i.test(ua) && !/CriOS|FxiOS/i.test(ua);
  }, []);

  const modeLabel = (m: (typeof MODES)[number]) => (isZh ? m.zh : isAr ? m.ar : m.en);

  const ensureSession = useCallback(async (): Promise<InterpreterSession | null> => {
    if (activeSession && activeSession.status !== 'ended') return activeSession;
    const curMode = MODES.find((m) => m.id === mode);
    const title = `${displayLangName(myLanguage)} ↔ ${displayLangName(otherLanguage)} · ${
      curMode ? modeLabel(curMode) : isZh ? '实时翻译' : 'Session'
    }`;
    const res = await fetch('/api/interpreter/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        title,
        mode,
        myLanguage,
        otherLanguage,
        sourceLanguage: 'auto',
        targetLanguage: activeSpeakerDir === 'B' ? myLanguage : otherLanguage,
        bidirectional,
        preferProvider,
        recordingConsentConfirmed: consentConfirmed,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.session) {
      showToast(data?.error || t.toastNetwork);
      return null;
    }
    setActiveSession(data.session);
    setTranscriptStore(createInitialTranscriptStore());
    setRefinedSegments([]);
    setRefinementBundle(null);
    setRecordings([]);
    setDocuments([]);
    setLatestPdfUrl(null);
    setActiveAudioUrl(null);
    setElapsedSec(0);
    void fetchArchive();
    return data.session as InterpreterSession;
  }, [
    activeSession,
    displayLangName,
    myLanguage,
    otherLanguage,
    mode,
    isZh,
    activeSpeakerDir,
    bidirectional,
    preferProvider,
    consentConfirmed,
    showToast,
    t.toastNetwork,
    fetchArchive,
  ]);

  const syncLiveLanguages = useCallback(
    (nextMy: string, nextOther: string) => {
      if (engineRef.current) {
        engineRef.current.updateChannelConfig('A', {
          sourceLanguage: nextMy,
          targetLanguage: nextOther,
          speakerId: 'spk_a',
          speakerLabel: t.speakerMe,
        });
        engineRef.current.updateChannelConfig('B', {
          sourceLanguage: nextOther,
          targetLanguage: nextMy,
          speakerId: 'spk_b',
          speakerLabel: t.speakerOther,
        });
      }
      if (activeSession && activeSession.status !== 'ended') {
        void fetch(`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            myLanguage: nextMy,
            otherLanguage: nextOther,
            targetLanguage: activeSpeakerDir === 'B' ? nextMy : nextOther,
          }),
        }).catch(() => {});
      }
    },
    [activeSession, activeSpeakerDir, t.speakerMe, t.speakerOther],
  );

  const handleStartInterpreter = async () => {
    if (startingRef.current) return;
    if (recordEnabled && !consentConfirmed) {
      setShowConsentPrompt(true);
      return;
    }

    startingRef.current = true;
    try {
      // F6：游客付费路已熔断——不开麦克风，直接降级免费文字翻译并明示。
      const gb = capabilities?.guestBreaker;
      if (gb?.tripped) {
        setDegradedNotice(gb.message || '已切换到免费文字翻译。打字翻译不限次，可继续使用。');
        setTextOnlyMode(true);
        setEngineStatus('text-only');
        await ensureSession();
        return;
      }
      setDegradedNotice(null);
      // Tear down any prior active engine before creating a fresh one
      if (engineRef.current) {
        engineRef.current.stop();
        engineRef.current = null;
      }

      const engine = new InterpreterAudioEngine(
        {
          onStatusChange: (status) => {
            setEngineStatus(status);
          },
          onRouteResolved: () => {},
          onPartial: (partial) => {
            feedLiveIntelligence({
              segmentId: partial.segmentId,
              sourceText: partial.sourceText || '',
              targetText: partial.translatedText || '',
              status: 'PARTIAL',
              speakerId: partial.speakerId,
              speakerLabel: partial.speakerLabel,
              targetLanguage: partial.targetLanguage,
            });
            setTranscriptStore((prev) => applyPartialUpdate(prev, partial));
          },
          onSegmentFinalized: (seg, meta) => {
            feedLiveIntelligence({
              segmentId: seg.id,
              sourceText: seg.sourceText || '',
              targetText: seg.translatedText || '',
              status: 'FINAL',
              speakerId: seg.speakerId,
              speakerLabel: seg.speakerLabel,
              targetLanguage: seg.targetLanguage,
            });
            setTranscriptStore((prev) => applyFinalizedSegment(prev, seg, meta));
            setTimeout(() => streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 50);
          },
          onAudioLevel: (lvl) => setAudioLevel(lvl),
          // V2 emits measured per-segment ASR / translation provider timings.
          // Keep them separate: recognition latency is not translation latency,
          // and final provider latency is not end-to-end turn latency.
          onLatencyMetric: (metric, ms) => {
            if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return;
            const value = Math.round(ms);
            if (metric === 'first_source_transcript_ms') {
              setFirstSourceMs(value);
            } else if (metric === 'first_translated_transcript_ms' || metric === 'first_translated_audio_ms') {
              setFirstTokenMs(value);
            } else if (metric === 'final_sentence_latency_ms') {
              setFinalTranslationMs(value);
            }
          },
          onError: (msg) => showToast(msg),
          onPipelineStatus: (info) => setPipelineStatus(info),
          onHealth: (health) => setLiveHealth(health),
          onLearningCard: (card) => setLearningCard(card),
          onUplinkDropped: (total) => setUplinkDropped(total),
          onTextOnlyMode: (info) => {
            setTextOnlyMode(true);
            if (info?.fallbackReason && info.fallbackReason.includes('免费文字翻译')) {
              setDegradedNotice(info.fallbackReason);
            }
          },
          onSpeakerChanged: (info) => {
            setVoiceSpeakers((prev) => ({ ...prev, [info.channel]: { label: info.speakerLabel, confidence: info.confidence } }));
          },
          onTranslatedSpeechActive: (active) => {
            if (audioControls.playbackMode === 'ducking') {
              lkSidecarRef.current?.setDuckingActive(active);
            }
          },
        },
        audioControls,
      );
      // Unlock audio synchronously within user tap gesture
      engine.unlockAudio();
      setTextOnlyMode(false);
      setFirstSourceMs(null);
      setFirstTokenMs(null);
      setFinalTranslationMs(null);
      setEngineStatus('connecting');

      // Run microphone acquisition and session creation IN PARALLEL (eliminates 200-400ms cold-start waterfall!)
      const preMicPromise: Promise<MediaStream | null> = navigator.mediaDevices
        .getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
            sampleRate: { ideal: 16000 },
            ...({ voiceIsolation: true } as any),
          },
          video: false,
        })
        .catch(() =>
          navigator.mediaDevices
            .getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
              video: false,
            })
            .catch(() => null),
        );

      const [session, preMic] = await Promise.all([ensureSession(), preMicPromise]);
      if (!session) {
        if (preMic) {
          for (const tr of preMic.getTracks()) tr.stop();
        }
        setEngineStatus('idle');
        return;
      }

      engineRef.current = engine;
      engine.setActiveChannel(bidirectional ? activeSpeakerDir : 'A');

      const started = await engine.start({
        sessionId: session.id,
        channelA: {
          sourceLanguage: myLanguage,
          targetLanguage: otherLanguage,
          speakerId: 'spk_a',
          speakerLabel: t.speakerMe,
        },
        channelB: {
          sourceLanguage: otherLanguage,
          targetLanguage: myLanguage,
          speakerId: 'spk_b',
          speakerLabel: t.speakerOther,
        },
        bidirectional,
        preferProvider,
        pipelineVersion,
        preAcquiredStream: preMic,
      });

      if (started.ok && recordEnabled) {
        const mic = engine.getMicStream();
        if (mic) {
          const uploader = new ChunkedRecordingUploader(session.id, (info) => {
            setRecState(info.state);
            if (info.recording) {
              setRecordings((prev) => [info.recording!, ...prev.filter((r) => r.id !== info.recording!.id)]);
            }
            if (info.error) showToast(info.error);
          });
          recorderRef.current = uploader;
          uploader.start(mic);
        }
      }
    } finally {
      startingRef.current = false;
    }
  };

  const handleStopInterpreter = async () => {
    engineRef.current?.stop();
    engineRef.current = null;
    setTranscriptStore((prev) => {
      const nextById: TranscriptStoreState['byId'] = {};
      const nextOrder: string[] = [];
      for (const id of prev.orderedIds) {
        const seg = prev.byId[id];
        if (seg && seg.isFinalized) {
          nextById[id] = seg;
          nextOrder.push(id);
        }
      }
      return { ...prev, byId: nextById, orderedIds: nextOrder };
    });
    // F6：降级明示不因停止而消失（额度恢复前仍显示原因）
    setTextOnlyMode(degradedNotice ? true : false);
    setEngineStatus(degradedNotice ? 'text-only' : 'idle');

    if (recorderRef.current) {
      const rec = await recorderRef.current.stopAndFinalize();
      recorderRef.current = null;
      if (rec) {
        setRecordings((prev) => [rec, ...prev.filter((r) => r.id !== rec.id)]);
        const urlRes = await fetch(`/api/interpreter/recordings/${encodeURIComponent(rec.id)}/signed-url`, {
          method: 'POST',
          credentials: 'include',
        });
        const urlData = await urlRes.json().catch(() => null);
        if (urlData?.streamUrl) setActiveAudioUrl(urlData.streamUrl);
        showToast(t.toastRecSaved);
      }
    }

    if (activeSession) {
      const endedId = activeSession.id;
      const endedDur = elapsedSec;
      setActiveSession((prev) => (prev && prev.id === endedId ? { ...prev, status: 'ended', durationSec: endedDur } : prev));
      await fetch(`/api/interpreter/sessions/${encodeURIComponent(endedId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: 'ended', durationSec: endedDur }),
      }).catch(() => {});
      void fetchArchive();
      void fetchCapabilities();
    }
  };

  const handleSwitchDirection = (dir: 'AUTO' | 'A' | 'B') => {
    setActiveSpeakerDir(dir);
    engineRef.current?.setActiveChannel(dir);
  };

  const handleSwapLanguages = () => {
    const nextMy = otherLanguage;
    const nextOther = myLanguage;
    setMyLanguage(nextMy);
    setOtherLanguage(nextOther);
    syncLiveLanguages(nextMy, nextOther);
  };

  const stopActiveReplay = () => {
    if (replayAudioRef.current) {
      try {
        replayAudioRef.current.el.pause();
        replayAudioRef.current.el.src = '';
        URL.revokeObjectURL(replayAudioRef.current.url);
      } catch {}
      replayAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
  };

  const handleReplaySegment = async (seg: InterpreterSegment) => {
    stopActiveReplay();
    setReplayingSegId(seg.id);
    try {
      const res = await fetch('/api/interpreter/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          text: seg.translatedText,
          targetLanguage: seg.targetLanguage,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.base64Audio) {
        const bin = atob(data.base64Audio);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.volume = audioControls.muted ? 0 : audioControls.translatedVolume;
        replayAudioRef.current = { el: audio, url };
        audio.onended = () => {
          if (replayAudioRef.current?.url === url) replayAudioRef.current = null;
          URL.revokeObjectURL(url);
          setReplayingSegId((cur) => (cur === seg.id ? null : cur));
        };
        audio.onerror = () => {
          if (replayAudioRef.current?.url === url) replayAudioRef.current = null;
          URL.revokeObjectURL(url);
          setReplayingSegId((cur) => (cur === seg.id ? null : cur));
        };
        await audio.play();
        return;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(seg.translatedText);
        u.lang = seg.targetLanguage;
        u.onend = () => setReplayingSegId((cur) => (cur === seg.id ? null : cur));
        window.speechSynthesis.speak(u);
        return;
      }
    } catch {}
    setReplayingSegId((cur) => (cur === seg.id ? null : cur));
  };

  const handleSendQuickText = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = quickText.trim();
    if (!text) return;

    const session = await ensureSession();
    if (!session) return;

    setQuickText('');
    setSendingQuickText(true);
    // 2026-12-12 顶尖版：打字翻译也计时，首字延迟显示在状态旁。
    const quickStart = Date.now();
    try {
      const effectiveDir: 'A' | 'B' = activeSpeakerDir === 'B' ? 'B' : 'A';
      const targetLang = effectiveDir === 'A' ? otherLanguage : myLanguage;
      const sourceLang = effectiveDir === 'A' ? myLanguage : otherLanguage;
      const res = await fetch('/api/interpreter/translate-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          sessionId: session.id,
          direction: effectiveDir,
          speakerId: effectiveDir === 'A' ? 'spk_a' : 'spk_b',
          speakerLabel: effectiveDir === 'A' ? t.speakerMe : t.speakerOther,
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
          text,
          startMs: elapsedSec * 1000,
          endMs: elapsedSec * 1000 + 2000,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || t.toastNetwork);
        return;
      }
      if (data.segment) {
        setTranscriptStore((prev) => applyFinalizedSegment(prev, data.segment));
        setFirstTokenMs(Date.now() - quickStart);
        setTimeout(() => streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 50);
        if (audioControls.autoPlay && !audioControls.muted) {
          void handleReplaySegment(data.segment);
        }
      }
    } catch {
      showToast(t.toastNetwork);
    } finally {
      setSendingQuickText(false);
    }
  };

  const handleCorrectSpeaker = async (segId: string) => {
    if (!activeSession || !editingSpeakerName.trim()) return;
    const res = await fetch(
      `/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/segments/${encodeURIComponent(segId)}/speaker`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          speakerId: `spk_${editingSpeakerName.trim().toLowerCase().replace(/\W+/g, '_')}`,
          speakerLabel: editingSpeakerName.trim(),
        }),
      },
    );
    const data = await res.json();
    if (res.ok && data.segment) {
      setTranscriptStore((prev) => updateSegmentSpeaker(prev, segId, data.segment));
      setEditingSpeakerSegId(null);
      showToast(t.toastSpeakerSaved);
    }
  };

  // 2026-12-12 LecSync 对标：精校可静默跑（直播小结用），不切页、不弹窗。
  const handleOptimizeTranscript = async (opts?: { silent?: boolean }) => {
    if (!activeSession || segments.length === 0) return;
    setRefining(true);
    try {
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/refine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        if (!opts?.silent) showToast(data?.error || t.toastNetwork);
        return;
      }
      setRefinedSegments(data.refinement?.segments || []);
      setRefinementBundle(data.refinement?.bundle || null);
      setPdfUseRefined(true);
      if (!opts?.silent) {
        setActiveTab('refined');
        showToast(t.toastRefineDone);
      }
    } catch {
      if (!opts?.silent) showToast(t.toastNetwork);
    } finally {
      setRefining(false);
    }
  };

  // 2026-12-12 LecSync 对标：直播中每满 8 句定稿自动生成一次结构化小结（复用精校接口，
  // 免费通道），显示在字幕区顶部；会话清空后计数归零。
  const digestSegCountRef = useRef(0);
  useEffect(() => {
    if (segments.length === 0) {
      digestSegCountRef.current = 0;
      return;
    }
    // 注意：isLive 在文件后面才声明，这里直接用 engineStatus 判断。
    if ((engineStatus !== 'live' && engineStatus !== 'reconnecting') || refining) return;
    const n = segments.length;
    if (n >= 8 && n % 8 === 0 && digestSegCountRef.current !== n) {
      digestSegCountRef.current = n;
      void handleOptimizeTranscript({ silent: true });
    }
  }, [engineStatus, refining, segments.length, handleOptimizeTranscript]);

  const handleGeneratePdf = async () => {
    if (!activeSession || segments.length === 0) return;
    setGeneratingPdf(true);
    try {
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          layout: pdfLayout,
          includeRefined: pdfUseRefined && refinedSegments.length > 0,
          includeAiSummary: pdfIncludeSummary,
          includeVocabulary: pdfIncludeVocab,
          includeGlossary: pdfIncludeGlossary,
          includeLearningNotes: pdfIncludeNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || t.toastNetwork);
        return;
      }
      if (data.document) setDocuments((prev) => [data.document, ...prev]);
      if (data.downloadUrl) setLatestPdfUrl(data.downloadUrl);
      showToast(t.toastPdfDone(data.document?.pageCount || 1));
    } catch {
      showToast(t.toastNetwork);
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleSaveToLanguageCenter = async (term: string, translation: string, language: string, context?: string) => {
    try {
      const res = await fetch('/api/interpreter/save-vocab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ term, translation, language, context }),
      });
      const data = await res.json();
      if (res.ok && data?.ok) {
        showToast(t.toastVocabSaved(term.slice(0, 24)));
      } else {
        showToast(data?.error || t.toastNetwork);
      }
    } catch {
      showToast(t.toastNetwork);
    }
  };

  const handleOpenArchiveSession = async (sessionId: string) => {
    if (
      engineStatus === 'live' ||
      engineStatus === 'connecting' ||
      engineStatus === 'reconnecting' ||
      engineStatus === 'text-only' ||
      recorderRef.current
    ) {
      await handleStopInterpreter();
    }
    stopActiveReplay();
    const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}`, {
      credentials: 'include',
    });
    const data = await res.json();
    if (!res.ok || !data.session) return;
    setActiveSession(data.session);
    setMode(data.session.mode);
    setMyLanguage(data.session.myLanguage);
    setOtherLanguage(data.session.otherLanguage);
    setTranscriptStore(hydrateFromHistorySegments(data.segments || []));
    setRefinedSegments(data.refinement?.segments || []);
    setRefinementBundle(data.refinement?.bundle || null);
    setRecordings(data.recordings || []);
    setDocuments(data.documents || []);
    setElapsedSec(Math.round(data.session.durationSec || 0));
    setLatestPdfUrl(null);
    setShowArchive(false);

    if (data.recordings?.[0]) {
      const urlRes = await fetch(`/api/interpreter/recordings/${encodeURIComponent(data.recordings[0].id)}/signed-url`, {
        method: 'POST',
        credentials: 'include',
      });
      const urlData = await urlRes.json().catch(() => null);
      setActiveAudioUrl(urlData?.streamUrl || null);
    } else {
      setActiveAudioUrl(null);
    }
  };

  const handleRenameSession = async (sessionId: string) => {
    if (!renameDraft.trim()) return;
    const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ title: renameDraft.trim() }),
    });
    const data = await res.json();
    if (res.ok && data.session) {
      setArchiveSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, title: data.session.title } : s)));
      if (activeSession?.id === sessionId) setActiveSession(data.session);
      setRenamingSessionId(null);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (res.ok) {
      setArchiveSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSession?.id === sessionId) {
        setActiveSession(null);
        setTranscriptStore(createInitialTranscriptStore());
        setRefinedSegments([]);
        setRefinementBundle(null);
        setRecordings([]);
        setDocuments([]);
        setActiveAudioUrl(null);
      }
      showToast(t.toastDeleted);
    }
  };

  // F6：重新检测游客付费额度（Boss 恢复/跨日后可回到语音同传）。
  const handleRecheckGuestBreaker = async () => {
    try {
      const res = await fetch('/api/interpreter/capabilities', { credentials: 'include' });
      const data = await res.json();
      if (res.ok) setCapabilities(data);
      if (!data?.guestBreaker?.tripped) {
        setDegradedNotice(null);
        setTextOnlyMode(false);
        setEngineStatus('idle');
        showToast('语音实时翻译已恢复，可以开始同传。');
      } else if (data?.guestBreaker?.message) {
        setDegradedNotice(data.guestBreaker.message);
      }
    } catch {
      showToast(t.toastNetwork);
    }
  };

  // C10：删除自己全部同传记录（二次确认，写明不可恢复）。
  const handleDeleteAllSessions = async () => {
    const ok1 = window.confirm(
      '删除全部同传记录？\n\n将删除你的全部同传会话、录音与 PDF，此操作不可恢复。',
    );
    if (!ok1) return;
    const ok2 = window.confirm('再次确认：真的删除全部记录吗？删除后无法找回。');
    if (!ok2) return;
    const res = await fetch('/api/interpreter/sessions', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ deleteAll: true, confirm: 'DELETE_ALL' }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok) {
      setArchiveSessions([]);
      setActiveSession(null);
      setTranscriptStore(createInitialTranscriptStore());
      setRefinedSegments([]);
      setRefinementBundle(null);
      setRecordings([]);
      setDocuments([]);
      setActiveAudioUrl(null);
      showToast(`已删除 ${data?.deletedSessions ?? 0} 条同传记录。`);
    } else {
      showToast(data?.error || t.toastNetwork);
    }
  };

  const handleSeekRecording = (startMs: number) => {
    if (!audioPlayerRef.current) return;
    audioPlayerRef.current.currentTime = Math.max(0, startMs / 1000);
    void audioPlayerRef.current.play().catch(() => {});
  };

  const handleConnectLiveKit = async () => {
    if (!lkUrl.trim() || !lkToken.trim()) {
      showToast(isZh ? '请输入远程房间地址和访问令牌。' : 'Enter room server URL and token.');
      return;
    }
    const session = await ensureSession();
    if (!session) return;
    if (!lkSidecarRef.current) {
      lkSidecarRef.current = new LiveKitInterpreterSidecar({
        onParticipantsChange: setLkParticipants,
        onCaption: (cap) => setLkCaptions((prev) => [...prev.slice(-80), cap]),
        onStatus: (st, detail) => {
          setLkStatus(st);
          setLkDetail(detail || '');
        },
        onTranslatedAudioPcm: (b64, sr) => engineRef.current?.playPcm16Base64(b64, sr),
      });
    }
    await lkSidecarRef.current.connectRoom({
      url: lkUrl.trim(),
      token: lkToken.trim(),
      sessionId: session.id,
      targetLanguage: lkTargetLang,
    });
  };

  const keyVocabulary = useMemo(
    () => safeParseJson<Array<{ term: string; translation: string; note?: string }>>(refinementBundle?.keyVocabularyJson, []),
    [refinementBundle],
  );
  const glossary = useMemo(
    () => safeParseJson<Array<{ term: string; definition: string }>>(refinementBundle?.glossaryJson, []),
    [refinementBundle],
  );
  const refinedByRawId = useMemo(() => {
    const m = new Map<string, InterpreterRefinedSegment>();
    for (const r of refinedSegments) m.set(r.rawSegmentId, r);
    return m;
  }, [refinedSegments]);


  const isLive = engineStatus === 'live' || engineStatus === 'reconnecting';
  const isBusy = engineStatus === 'connecting';

  if (loadError) {
    return (
      <div className="mx-auto flex min-h-[65vh] w-full max-w-[540px] items-center justify-center px-4 py-12">
        <div className="i2-glass w-full p-8 text-center" style={{ borderRadius: '24px' }}>
          <Languages className="mx-auto mb-3 h-7 w-7" style={{ color: accent }} />
          <h2 className="qh-serif text-lg font-medium">{t.heroTitle}</h2>
          <p className="mt-2 text-sm" style={{ color: mutedText }}>
            {loadError}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="mx-auto flex w-full max-w-[720px] md:max-w-[860px] lg:max-w-[920px] flex-col gap-6 px-4 pt-3 pb-10 sm:px-6"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      {/* ── Quiet Heritage Top Header (matching OneHome.tsx) ── */}
      <section className="i2-enter flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="qh-meta">{t.eyebrow}</p>
            <h1 className="qh-serif mt-1 text-2xl sm:text-[26px] font-medium tracking-[0.04em] text-[var(--i2-text)]">
              {t.heroTitle}
            </h1>
            <p className="mt-1 text-xs sm:text-[13px]" style={{ color: mutedText }}>
              {t.heroSub}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAudioMixer((v) => !v)}
              className="i2-pressable inline-flex items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-transparent px-3 py-1.5 text-xs font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
              style={showAudioMixer ? { borderColor: accent, color: accent } : undefined}
            >
              {audioControls.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span>{t.audioBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowArchive(true);
                void fetchArchive();
              }}
              className="i2-pressable inline-flex items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-transparent px-3 py-1.5 text-xs font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
              <span>{t.archiveBtn}</span>
              {archiveSessions.length > 0 && (
                <span className="tabular-nums opacity-65">{archiveSessions.length}</span>
              )}
            </button>
          </div>
        </div>

        {/* Scene Modes — Architectural Editorial Underline Tabs */}
        <div className="flex items-center gap-5 overflow-x-auto border-b border-[var(--i2-separator)]">
          {MODES.map((m) => {
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setMode(m.id);
                  if (m.id === 'live_call') setActiveTab('livekit');
                  else if (activeTab === 'livekit') setActiveTab('stream');
                }}
                className="relative whitespace-nowrap pb-2.5 pt-1 text-[13px] transition-colors cursor-pointer"
                style={{
                  color: active ? 'var(--i2-text)' : 'var(--i2-text-secondary)',
                  fontWeight: active ? 600 : 400,
                  borderBottom: active ? `2px solid ${accent}` : '2px solid transparent',
                }}
              >
                {modeLabel(m)}
              </button>
            );
          })}
        </div>
      </section>

      {/* iOS Safari quiet tip */}
      {isMobileSafari && (
        <div
          className="i2-glass flex items-center gap-2.5 px-4 py-2.5 text-xs"
          style={{ borderRadius: '16px', color: mutedText }}
        >
          <Headphones className="h-4 w-4 shrink-0" style={{ color: accent }} />
          <span>{t.iosHint}</span>
        </div>
      )}

      {/* Collapsible Voice & Mixer Drawer */}
      {showAudioMixer && (
        <section className="i2-glass i2-enter p-5" style={{ borderRadius: '24px' }}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <SlidersHorizontal className="h-4 w-4" style={{ color: accent }} />
              <span>{t.audioPanelTitle}</span>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={audioControls.autoPlay}
                  onChange={(e) => setAudioControls((c) => ({ ...c, autoPlay: e.target.checked }))}
                />
                <span>{t.autoPlay}</span>
              </label>
              <button
                type="button"
                onClick={() => setAudioControls((c) => ({ ...c, muted: !c.muted }))}
                className="rounded-xl border border-[var(--i2-border)] px-3 py-1 text-xs font-medium cursor-pointer"
              >
                {audioControls.muted ? t.unmute : t.mute}
              </button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <div className="mb-1.5 text-xs font-medium" style={{ color: mutedText }}>
                {t.audioMode}
              </div>
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => setAudioControls((c) => ({ ...c, playbackMode: 'translated_only' }))}
                  className="rounded-xl border px-3 py-2 text-left text-xs font-medium transition cursor-pointer"
                  style={
                    audioControls.playbackMode === 'translated_only'
                      ? { borderColor: accent, background: accentSoft, color: 'var(--i2-text)' }
                      : { borderColor: 'var(--i2-border)', color: mutedText }
                  }
                >
                  {t.translatedOnly}
                </button>
                <button
                  type="button"
                  onClick={() => setAudioControls((c) => ({ ...c, playbackMode: 'ducking' }))}
                  className="rounded-xl border px-3 py-2 text-left text-xs font-medium transition cursor-pointer"
                  style={
                    audioControls.playbackMode === 'ducking'
                      ? { borderColor: accent, background: accentSoft, color: 'var(--i2-text)' }
                      : { borderColor: 'var(--i2-border)', color: mutedText }
                  }
                >
                  {t.duckingMode}
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span>{t.translatedVol}</span>
                  <span className="tabular-nums" style={{ color: mutedText }}>
                    {Math.round(audioControls.translatedVolume * 100)}%
                  </span>
                </div>
                <ElasticSlider
                  min={0}
                  max={1}
                  step={0.05}
                  value={audioControls.translatedVolume}
                  onChange={(e) => setAudioControls((c) => ({ ...c, translatedVolume: Number(e.target.value) }))}
                  className="w-full"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span>{t.originalVol}</span>
                  <span className="tabular-nums" style={{ color: mutedText }}>
                    {Math.round(audioControls.originalVolume * 100)}%
                  </span>
                </div>
                <ElasticSlider
                  min={0}
                  max={1}
                  step={0.05}
                  value={audioControls.originalVolume}
                  onChange={(e) => setAudioControls((c) => ({ ...c, originalVolume: Number(e.target.value) }))}
                  className="w-full"
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-medium" style={{ color: mutedText }}>
                {t.outputDevice}
              </div>
              {outputDevices.length > 0 ? (
                <select
                  value={audioControls.outputDeviceId}
                  onChange={(e) => setAudioControls((c) => ({ ...c, outputDeviceId: e.target.value }))}
                  className="mb-2 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-2 text-xs"
                >
                  <option value="">{t.sysDefault}</option>
                  {outputDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `${t.sysDefault} (${d.deviceId.slice(0, 4)})`}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="mb-2 text-[11px]" style={{ color: mutedText }}>
                  {t.sysDefaultHint}
                </div>
              )}
              <select
                value={preferProvider}
                onChange={(e) => setPreferProvider(e.target.value as any)}
                className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-2 text-xs"
              >
                <option value="auto">{t.engineAuto}</option>
                <option value="gemini">{t.engineGemini}</option>
                <option value="openai">{t.engineOpenai}</option>
                <option value="fallback">{t.engineFallback}</option>
              </select>
              <label className="mt-2.5 block text-[11px]" style={{ color: mutedText }}>
                {t.pipelineLabel}
              </label>
              <select
                value={pipelineVersion}
                disabled={isLive}
                onChange={(e) => setPipelineVersion(e.target.value as PipelineVersion)}
                className="mt-1 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-2 text-xs disabled:opacity-60"
              >
                <option value="v2">{t.pipelineV2}</option>
                <option value="legacy">{t.pipelineLegacy}</option>
              </select>
            </div>
          </div>
        </section>
      )}

      {/* ── Section 01: Languages & Live Interpreter Deck ── */}
      <section className="i2-enter" style={{ animationDelay: '60ms' }}>
        <div className="mb-2.5 flex items-baseline gap-2.5">
          <span className="qh-index-no">01</span>
          <h2 className="qh-serif" style={{ fontSize: '1.05rem', letterSpacing: '0.12em' }}>
            {t.secControl}
          </h2>
          <span className="qh-en-label ml-auto">{t.secControlEn}</span>
        </div>
        <hr className="qh-brush-rule mb-3.5" style={{ color: accent }} aria-hidden="true" />

        <div className="i2-panel p-5 sm:p-6" style={{ borderRadius: '24px' }}>
          {/* Language Pair Row */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2.5 sm:gap-3.5">
            <button
              type="button"
              onClick={() => setLangModalTarget('my')}
              className="i2-pressable flex min-h-[56px] flex-col items-start justify-center rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/65 px-3.5 py-3.5 text-left transition hover:border-[var(--i2-text-tertiary)] cursor-pointer"
            >
              <span className="text-[11px]" style={{ color: mutedText }}>
                {t.myLang}
              </span>
              <div className="mt-0.5 flex w-full items-center justify-between gap-1.5">
                <span className="truncate text-base sm:text-[17px] font-semibold text-[var(--i2-text)]">
                  {displayLangName(myLanguage)}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[var(--i2-text-tertiary)]" />
              </div>
              <span className="mt-0.5 truncate text-[11px]" style={{ color: mutedText }}>
                {displayLangSub(myLanguage)}
              </span>
            </button>

            <button
              type="button"
              onClick={handleSwapLanguages}
              className="i2-pressable flex h-11 w-11 items-center justify-center rounded-full border border-[var(--i2-border)] bg-[var(--i2-bg)]/80 text-[var(--i2-text)] transition hover:border-[var(--i2-text-tertiary)] cursor-pointer"
              title={t.swapLang}
              aria-label={t.swapLang}
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setLangModalTarget('other')}
              className="i2-pressable flex min-h-[56px] flex-col items-start justify-center rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/65 px-3.5 py-3.5 text-left transition hover:border-[var(--i2-text-tertiary)] cursor-pointer"
            >
              <span className="text-[11px]" style={{ color: mutedText }}>
                {t.otherLang}
              </span>
              <div className="mt-0.5 flex w-full items-center justify-between gap-1.5">
                <span className="truncate text-base sm:text-[17px] font-semibold text-[var(--i2-text)]">
                  {displayLangName(otherLanguage)}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[var(--i2-text-tertiary)]" />
              </div>
              <span className="mt-0.5 truncate text-[11px]" style={{ color: mutedText }}>
                {displayLangSub(otherLanguage)}
              </span>
            </button>
          </div>

          {/* Primary Action Bar + Live Voice Meter */}
          <div className="mt-5 flex flex-col items-stretch justify-between gap-4 border-t border-[var(--i2-separator)] pt-5 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-3">
              {/* F2：纯文本降级——不显示“开始实时翻译”麦克风按钮，改放明确提示，打字翻译仍可用。 */}
              {textOnlyMode && !isLive ? (
                <div
                  className="i2-panel flex min-h-[52px] max-w-lg items-center gap-2.5 px-4 py-3"
                  style={{ borderRadius: '16px' }}
                >
                  <MicOff className="h-4 w-4 shrink-0" style={{ color: accent }} />
                  <div className="text-left">
                    <div className="text-sm font-semibold text-[var(--i2-text)]">
                      {degradedNotice ? '已切换到免费文字翻译' : t.textOnlyTitle}
                    </div>
                    <div className="mt-0.5 text-xs leading-relaxed" style={{ color: mutedText }}>
                      {degradedNotice || t.textOnlyDesc}
                    </div>
                    {degradedNotice && (
                      <button
                        type="button"
                        onClick={() => void handleRecheckGuestBreaker()}
                        className="mt-1.5 text-xs font-medium underline cursor-pointer"
                        style={{ color: accent }}
                      >
                        重新检测语音额度
                      </button>
                    )}
                  </div>
                </div>
              ) : !isLive ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleStartInterpreter()}
                  className="i2-pressable inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-full px-7 py-3.5 text-base font-semibold text-white shadow-sm transition disabled:opacity-60 cursor-pointer"
                  style={{ background: accent }}
                >
                  {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
                  <span>{isBusy ? t.connectingBtn : t.startBtn}</span>
                </button>
              ) : (
                <BreathRings>
                  <button
                    type="button"
                    onClick={() => void handleStopInterpreter()}
                    className="i2-pressable inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-full bg-[var(--i2-text)] px-7 py-3.5 text-base font-semibold text-[var(--i2-bg)] shadow-sm transition cursor-pointer"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>{t.stopBtn}</span>
                  </button>
                </BreathRings>
              )}

              {/* Live Timer & Voice Level Bars */}
              {isLive && (
                <div className="flex items-center gap-2.5">
                  <WaveBars live={audioLevel > 0.03} bars={5} />
                  <div className="text-xs font-medium tabular-nums">
                    <span style={{ color: accent }}>
                      {engineStatus === 'reconnecting' ? t.reconnectingBtn : t.liveStatus}
                    </span>
                    <span className="ml-2 text-[var(--i2-text-secondary)]">{formatTimer(elapsedSec)}</span>
                    {firstSourceMs !== null && (
                      <span
                        className="ml-2 rounded-full border border-[var(--i2-border)] px-2 py-0.5"
                        style={{ color: accent }}
                        title="最近一次 ASR 首个源语言转写的响应时间；不代表整句翻译完成时间"
                      >
                        {lang === 'zh' ? '识别' : lang === 'ar' ? 'التعرّف' : 'ASR'} {firstSourceMs}ms
                      </span>
                    )}
                    {firstTokenMs !== null && (
                      <span
                        className="ml-2 rounded-full border border-[var(--i2-border)] px-2 py-0.5"
                        style={{ color: accent }}
                        title="最近一次译文首响应的翻译服务耗时；不代表端到端通话延迟"
                      >
                        {lang === 'zh' ? '首译' : lang === 'ar' ? 'أول ترجمة' : 'First translation'} {firstTokenMs}ms
                      </span>
                    )}
                    {finalTranslationMs !== null && (
                      <span
                        className="ml-2 rounded-full border border-[var(--i2-border)] px-2 py-0.5"
                        style={{ color: accent }}
                        title="最近一次定稿翻译请求的服务响应耗时；不包含说话停顿与断句等待"
                      >
                        {lang === 'zh' ? '定稿' : lang === 'ar' ? 'نهائي' : 'Final'} {finalTranslationMs}ms
                      </span>
                    )}
                    {Object.entries(voiceSpeakers).map(([ch, sp]) => (
                      <span key={ch} className="ml-2 rounded-full border border-[var(--i2-border)] px-2 py-0.5" title="声纹识别：按声音分清说话人">
                        声纹：{sp.label}
                      </span>
                    ))}
                    {pipelineStatus && pipelineStatus.pipeline !== 'legacy' && (
                      <span className="ml-2 rounded-full border border-[var(--i2-border)] px-2 py-0.5" title="当前同传链路与识别提供方">
                        {pipelineStatus.pipeline === 'live-new' ? '新链路' : '影子链路'}
                        {pipelineStatus.asrProvider ? ` · ${pipelineStatus.asrProvider}` : ''}
                        {pipelineStatus.asrLocality ? `（${pipelineStatus.asrLocality === 'local' ? '本地' : pipelineStatus.asrLocality}）` : ''}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* A4：健康状态条（丢帧/积压/链路不稳定必须可见，不静默） */}
              {isLive && liveHealth && liveHealth.status !== 'healthy' && (
                <div className="w-full text-xs" style={{ color: accent }} role="status">
                  {liveHealth.message}
                  {liveHealth.droppedFrames > 0 ? `（已丢 ${liveHealth.droppedFrames} 帧）` : ''}
                </div>
              )}
              {isLive && uplinkDropped > 0 && (
                <div className="w-full text-xs" style={{ color: accent }} role="status">
                  网络跟不上，正在缓冲（上行已丢 {uplinkDropped} 帧）
                </div>
              )}
              {/* A4：学习卡片（定稿后异步到达，与实时字幕分离） */}
              {learningCard && Array.isArray(learningCard.words) && learningCard.words.length > 0 && (
                <div className="w-full rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/70 px-4 py-3 text-xs">
                  <div className="font-semibold text-[var(--i2-text)]">学习卡片</div>
                  <div className="mt-1 flex flex-wrap gap-1.5" style={{ color: mutedText }}>
                    {learningCard.words.slice(0, 8).map((w: any, i: number) => (
                      <span key={i} className="rounded-full border border-[var(--i2-border)] px-2 py-0.5">
                        {w.word}
                        {w.meaning ? ` · ${w.meaning}` : ''}
                        {w.root ? ` · 词根 ${w.root}` : ''}
                      </span>
                    ))}
                  </div>
                  {learningCard.register?.daily && (
                    <div className="mt-1.5" style={{ color: mutedText }}>
                      日常说法：{learningCard.register.daily}
                      {learningCard.register.formal ? `　正式说法：${learningCard.register.formal}` : ''}
                    </div>
                  )}
                </div>
              )}

              {recState === 'recording' && (
                <span
                  className="rounded-md px-2 py-0.5 text-[11px] font-medium text-white"
                  style={{ background: accent }}
                >
                  {t.recBadge}
                </span>
              )}
            </div>

            {/* Direction & Recording Controls */}
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl
                value={activeSpeakerDir}
                onChange={(v) => handleSwitchDirection(v as 'AUTO' | 'A' | 'B')}
                options={[
                  { value: 'AUTO', label: t.dirAuto },
                  { value: 'A', label: t.dirA },
                  { value: 'B', label: t.dirB },
                ]}
              />

              {/* 2026-12-11 23:51：游客不限次使用实时翻译，但不保存录音，故不显示录音开关。 */}
              {capabilities?.quota?.unlimited !== true && (
                <label className="flex cursor-pointer items-center gap-1.5 text-xs" style={{ color: mutedText }}>
                  <input
                    type="checkbox"
                    checked={recordEnabled}
                    disabled={isLive}
                    onChange={(e) => setRecordEnabled(e.target.checked)}
                  />
                  <span>{t.recordToggle}</span>
                </label>
              )}
            </div>
          </div>

          {/* A4：新链路字幕界面（live-new 时挂载；legacy/shadow 不出现） */}
          {pipelineStatus?.pipeline === 'live-new' && activeSession && (
            <div className="mt-4">
              <LiveIntelligence
                ref={liveIntelligenceRef}
                sessionId={activeSession.id}
                kind="interpretation"
                mode="AUTO"
                myLanguage={myLanguage}
                otherLanguage={otherLanguage}
              />
            </div>
          )}

          {/* Recording Consent Prompt */}
          {showConsentPrompt && (
            <div className="mt-4 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/85 p-4 text-xs">
              <div className="font-semibold text-[var(--i2-text)]">{t.consentTitle}</div>
              <p className="mt-1 leading-relaxed" style={{ color: mutedText }}>
                {t.consentBody}
              </p>
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConsentConfirmed(true);
                    setShowConsentPrompt(false);
                    setTimeout(() => void handleStartInterpreter(), 20);
                  }}
                  className="rounded-full px-4 py-1.5 text-xs font-medium text-white cursor-pointer"
                  style={{ background: accent }}
                >
                  {t.consentConfirm}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecordEnabled(false);
                    setShowConsentPrompt(false);
                  }}
                  className="rounded-full border border-[var(--i2-border)] px-4 py-1.5 text-xs font-medium cursor-pointer"
                >
                  {t.consentCancel}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Saved Recording Playback Bar */}
      {activeAudioUrl && (
        <section className="i2-glass flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between" style={{ borderRadius: '20px' }}>
          <div className="flex items-center gap-2 text-xs font-medium">
            <Play className="h-3.5 w-3.5" style={{ color: accent }} />
            <span>{t.recordingBar}</span>
          </div>
          <audio ref={audioPlayerRef} src={activeAudioUrl} controls className="h-8 w-full sm:w-72" />
        </section>
      )}

      {/* ── Section 02: Bilingual Workspace (Live Stream / AI Notes / PDF / Remote) ── */}
      <section className="i2-enter flex flex-col gap-4" style={{ animationDelay: '120ms' }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <span className="qh-index-no">02</span>
            <h2 className="qh-serif" style={{ fontSize: '1.05rem', letterSpacing: '0.12em' }}>
              {t.secStage}
            </h2>
          </div>

          <SegmentedControl
            value={activeTab}
            onChange={(v) => setActiveTab(v as any)}
            options={[
              { value: 'stream', label: `${t.tabStream}${segments.length > 0 ? ` (${segments.length})` : ''}` },
              { value: 'refined', label: t.tabRefined },
              { value: 'pdf', label: t.tabPdf },
              ...(mode === 'live_call' ? [{ value: 'livekit', label: t.tabRemote }] : []),
            ]}
          />
        </div>
        <hr className="qh-brush-rule -mt-1.5" style={{ color: accent }} aria-hidden="true" />

        {/* TAB 1: Live Simultaneous Subtitles & Quick Text Input */}
        {activeTab === 'stream' && (
          <div className="flex flex-col gap-3.5">
            {/* 2026-12-12 LecSync 对标：直播结构化小结（每 8 句自动更新，也可手动更新） */}
            {refinementBundle?.executiveSummary && (
              <div className="i2-panel p-4 sm:p-5" style={{ borderRadius: '20px' }}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold" style={{ color: accent }}>
                    实时小结
                  </span>
                  <button
                    type="button"
                    disabled={refining || segments.length === 0}
                    onClick={() => void handleOptimizeTranscript()}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--i2-border)] px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-40"
                  >
                    {refining ? '更新中…' : '更新小结'}
                  </button>
                </div>
                <p className="text-sm leading-relaxed text-[var(--i2-text)]">{refinementBundle.executiveSummary}</p>
                {keyVocabulary.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {keyVocabulary.slice(0, 4).map((kv) => (
                      <span
                        key={kv.term}
                        className="rounded-full border border-[var(--i2-border)] px-2 py-0.5 text-[11px]"
                        style={{ color: mutedText }}
                      >
                        {kv.term} · {kv.translation}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="i2-panel flex min-h-[280px] flex-col p-4 sm:p-5" style={{ borderRadius: '24px' }}>
              {reconciledSegments.length === 0 && !isLive ? (
                <div className="my-auto flex flex-col items-center justify-center py-10 text-center">
                  <div
                    className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl"
                    style={{ background: accentSoft, color: accent }}
                  >
                    <Languages className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-medium text-[var(--i2-text)]">{t.emptyTitle}</h3>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed" style={{ color: mutedText }}>
                    {t.emptyDesc}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[var(--i2-separator)]/80">
                  {reconciledSegments.map((rec) => {
                    const seg = toInterpreterSegment(rec, activeSession?.id || '');
                    const srcRtl = langByCode.get(rec.sourceLanguage)?.rtl;
                    const tgtRtl = langByCode.get(rec.targetLanguage)?.rtl;
                    const isFinal = rec.isFinalized;
                    const stateLabel =
                      rec.state === 'recognizing'
                        ? t.stateRecognizing
                        : rec.state === 'translating'
                          ? t.stateTranslating
                          : rec.state === 'listening'
                            ? t.stateListening
                            : rec.isRevision
                              ? t.stateRevised
                              : t.stateFinalized;
                    const stateToneClass =
                      rec.state === 'recognizing'
                        ? 'text-amber-600 dark:text-amber-400'
                        : rec.state === 'translating'
                          ? 'text-sky-600 dark:text-sky-400'
                          : rec.state === 'listening'
                            ? 'text-zinc-500 dark:text-zinc-400'
                            : 'text-emerald-600 dark:text-emerald-400';
                    return (
                      <article
                        key={rec.segmentId}
                        className={`py-3.5 first:pt-1 last:pb-1 transition-opacity ${!isFinal ? 'pl-3 border-l-2' : ''}`}
                        style={!isFinal ? { borderLeftColor: accent } : undefined}
                      >
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: mutedText }}>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleSeekRecording(rec.startMs)}
                              className="font-mono text-[11px] tabular-nums hover:underline cursor-pointer"
                              style={{ color: accent }}
                            >
                              {formatMs(rec.startMs)}
                              {rec.endMs > rec.startMs ? `–${formatMs(rec.endMs)}` : ''}
                            </button>

                            {isFinal && editingSpeakerSegId === rec.segmentId ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editingSpeakerName}
                                  onChange={(e) => setEditingSpeakerName(e.target.value)}
                                  className="w-28 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 py-0.5 text-xs text-[var(--i2-text)]"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleCorrectSpeaker(rec.segmentId)}
                                  className="rounded-lg px-2 py-0.5 text-[11px] font-medium text-white cursor-pointer"
                                  style={{ background: accent }}
                                >
                                  {t.save}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingSpeakerSegId(null)}
                                  className="text-[11px] cursor-pointer"
                                >
                                  {t.cancel}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={!isFinal}
                                onClick={() => {
                                  if (!isFinal) return;
                                  setEditingSpeakerSegId(rec.segmentId);
                                  setEditingSpeakerName(rec.speakerLabel);
                                }}
                                className="inline-flex items-center gap-1 font-medium text-[var(--i2-text)] enabled:hover:underline enabled:cursor-pointer"
                              >
                                <UserCheck className="h-3 w-3 opacity-60" />
                                <span>{rec.speakerLabel}</span>
                                {rec.speakerUncertain && (
                                  <span className="text-[10px] text-amber-600 dark:text-amber-400">
                                    ({t.speakerUncertain})
                                  </span>
                                )}
                              </button>
                            )}

                            <span className="text-[11px] opacity-70">
                              {displayLangName(rec.sourceLanguage)} → {displayLangName(rec.targetLanguage)}
                            </span>

                            <span className={`inline-flex items-center gap-1 text-[10px] font-medium ${stateToneClass}`}>
                              {!isFinal && <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />}
                              {stateLabel}
                            </span>
                          </div>

                          {isFinal && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleReplaySegment(seg)}
                                disabled={replayingSegId === rec.segmentId}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] transition hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                              >
                                {replayingSegId === rec.segmentId ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Volume2 className="h-3 w-3" />
                                )}
                                <span>{t.replay}</span>
                              </button>
                              {mode === 'language_learning' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleSaveToLanguageCenter(
                                      rec.sourceText.slice(0, 80),
                                      rec.translatedText.slice(0, 140),
                                      rec.sourceLanguage,
                                      rec.sourceText,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] transition hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                                >
                                  <BookOpen className="h-3 w-3" />
                                  <span>{t.savePhrase}</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {rec.sourceText && (
                          <div
                            dir={srcRtl ? 'rtl' : 'ltr'}
                            className={`text-[15px] leading-relaxed ${!isFinal ? 'italic opacity-90' : ''}`}
                            style={{ color: mutedText }}
                          >
                            {rec.sourceText}
                          </div>
                        )}
                        {rec.translatedText ? (
                          <div
                            dir={tgtRtl ? 'rtl' : 'ltr'}
                            className={`mt-1 text-[18px] leading-relaxed text-[var(--i2-text)] ${isFinal ? 'font-medium' : 'font-normal opacity-85'}`}
                          >
                            {rec.translatedText}
                          </div>
                        ) : !isFinal ? (
                          <div className="mt-1 text-xs italic opacity-60" style={{ color: mutedText }}>
                            {rec.state === 'translating' ? `${t.stateTranslating}…` : `${t.stateRecognizing}…`}
                          </div>
                        ) : null}
                      </article>
                    );
                  })}

                  {/* Listening state row when mic is live and waiting for next utterance */}
                  {isLive && activeProvisionalCount === 0 && (
                    <div className="flex items-center gap-2.5 py-3 text-xs" style={{ color: mutedText }}>
                      <span
                        className="h-2 w-2 rounded-full animate-pulse"
                        style={{ background: audioLevel > 0.08 ? accent : 'currentColor' }}
                      />
                      <span>{t.stateListening}</span>
                    </div>
                  )}
                  <div ref={streamEndRef} />
                </div>
              )}
            </div>

            {/* Quick Text Input Bar (always ready for silent instant translation) */}
            <form
              onSubmit={(e) => void handleSendQuickText(e)}
              className="i2-panel flex min-h-[52px] items-center gap-2 px-3.5 py-3"
              style={{ borderRadius: '20px' }}
            >
              <input
                type="text"
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                placeholder={t.quickPlaceholder}
                className="min-w-0 flex-1 bg-transparent px-1.5 text-base text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-tertiary)]"
              />
              <button
                type="submit"
                disabled={sendingQuickText || !quickText.trim()}
                className="i2-pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-5 py-2.5 text-sm font-medium text-white transition disabled:opacity-40 cursor-pointer"
                style={{ background: accent }}
              >
                {sendingQuickText ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>{t.quickSend}</span>
              </button>
            </form>
          </div>
        )}

        {/* TAB 2: AI Polish & Study Notes */}
        {activeTab === 'refined' && (
          <div className="space-y-4">
            {!refinementBundle && refinedSegments.length === 0 ? (
              <div className="i2-glass px-6 py-12 text-center" style={{ borderRadius: '24px' }}>
                <Feather className="mx-auto mb-3 h-5 w-5" style={{ color: accent }} />
                <h3 className="text-sm font-semibold">{t.refineTitle}</h3>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed" style={{ color: mutedText }}>
                  {t.refineDesc}
                </p>
                <button
                  type="button"
                  disabled={refining || segments.length === 0}
                  onClick={() => void handleOptimizeTranscript()}
                  className="i2-pressable mt-5 inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                  style={{ background: accent }}
                >
                  {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Feather className="h-3.5 w-3.5" />}
                  <span>{refining ? t.refiningBtn : t.refineBtn}</span>
                </button>
              </div>
            ) : (
              <>
                {refinementBundle?.executiveSummary && (
                  <div className="i2-glass p-5" style={{ borderRadius: '24px' }}>
                    <h3 className="mb-2 text-xs font-semibold" style={{ color: accent }}>
                      {t.summaryTitle}
                    </h3>
                    <p className="text-sm leading-relaxed text-[var(--i2-text)]">
                      {refinementBundle.executiveSummary}
                    </p>
                  </div>
                )}

                {keyVocabulary.length > 0 && (
                  <div className="i2-glass p-5" style={{ borderRadius: '24px' }}>
                    <h3 className="mb-3 text-xs font-semibold" style={{ color: accent }}>
                      {t.vocabTitle}
                    </h3>
                    <div className="divide-y divide-[var(--i2-separator)]/70">
                      {keyVocabulary.map((v, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                          <div>
                            <span className="font-medium">{v.term}</span>
                            <span className="mx-2 opacity-50">—</span>
                            <span>{v.translation}</span>
                            {v.note && (
                              <span className="ml-2 text-xs" style={{ color: mutedText }}>
                                （{v.note}）
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleSaveToLanguageCenter(v.term, v.translation, otherLanguage, v.note)}
                            className="shrink-0 rounded-xl border border-[var(--i2-border)] px-3 py-1 text-[11px] font-medium hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                          >
                            {t.addToLangCenter}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {glossary.length > 0 && (
                  <div className="i2-glass p-5" style={{ borderRadius: '24px' }}>
                    <h3 className="mb-2.5 text-xs font-semibold" style={{ color: accent }}>
                      {t.glossaryTitle}
                    </h3>
                    <ul className="space-y-1.5 text-sm">
                      {glossary.map((g, i) => (
                        <li key={i}>
                          <span className="font-medium">{g.term}：</span>
                          <span style={{ color: mutedText }}>{g.definition}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {refinementBundle?.learningNotes && (
                  <div className="i2-glass p-5" style={{ borderRadius: '24px' }}>
                    <h3 className="mb-2 text-xs font-semibold" style={{ color: accent }}>
                      {t.notesTitle}
                    </h3>
                    <p className="text-sm leading-relaxed" style={{ color: mutedText }}>
                      {refinementBundle.learningNotes}
                    </p>
                  </div>
                )}

                <div className="i2-glass p-5" style={{ borderRadius: '24px' }}>
                  <h3 className="mb-3 text-xs font-semibold" style={{ color: mutedText }}>
                    {t.refinedListTitle}
                  </h3>
                  <div className="divide-y divide-[var(--i2-separator)]/70">
                    {segments.map((seg) => {
                      const ref = refinedByRawId.get(seg.id);
                      const flags = safeParseJson<string[]>(ref?.uncertainFlagsJson, []);
                      return (
                        <div key={seg.id} className="py-3 first:pt-0 last:pb-0">
                          <div className="mb-1 flex items-center justify-between text-xs" style={{ color: mutedText }}>
                            <span>
                              {formatMs(seg.startMs)} · {seg.speakerLabel}
                            </span>
                            {flags.length > 0 && (
                              <span className="text-amber-600 dark:text-amber-400">{flags.join('、')}</span>
                            )}
                          </div>
                          <div className="text-sm" style={{ color: mutedText }}>
                            {ref?.refinedSourceText || seg.sourceText}
                          </div>
                          <div className="mt-1 text-[15px] font-medium">
                            {ref?.refinedTranslatedText || seg.translatedText}
                          </div>
                          {ref?.terminologyNotes && (
                            <div className="mt-1 text-xs" style={{ color: mutedText }}>
                              {ref.terminologyNotes}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 3: Bilingual Vector PDF Generator */}
        {activeTab === 'pdf' && (
          <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
            <div className="i2-glass p-5" style={{ borderRadius: '24px' }}>
              <h3 className="text-sm font-semibold">{t.pdfTitle}</h3>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: mutedText }}>
                {t.pdfDesc}
              </p>

              <div className="mt-4 space-y-2">
                {PDF_LAYOUTS.map((l) => {
                  const selected = pdfLayout === l.id;
                  const lTitle = isZh ? l.zhTitle : isAr ? l.arTitle : l.enTitle;
                  const lDesc = isZh ? l.zhDesc : isAr ? l.arDesc : l.enDesc;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => setPdfLayout(l.id)}
                      className="flex w-full items-start justify-between rounded-2xl border px-3.5 py-2.5 text-left transition cursor-pointer"
                      style={
                        selected
                          ? { borderColor: accent, background: accentSoft }
                          : { borderColor: 'var(--i2-border)', background: 'var(--i2-bg)' }
                      }
                    >
                      <div>
                        <div className="text-xs font-semibold text-[var(--i2-text)]">{lTitle}</div>
                        <div className="mt-0.5 text-[11px]" style={{ color: mutedText }}>
                          {lDesc}
                        </div>
                      </div>
                      {selected && <Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: accent }} />}
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfUseRefined}
                    disabled={refinedSegments.length === 0}
                    onChange={(e) => setPdfUseRefined(e.target.checked)}
                  />
                  <span>{t.pdfUseRefined}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfIncludeSummary}
                    onChange={(e) => setPdfIncludeSummary(e.target.checked)}
                  />
                  <span>{t.pdfIncSummary}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfIncludeVocab}
                    onChange={(e) => setPdfIncludeVocab(e.target.checked)}
                  />
                  <span>{t.pdfIncVocab}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfIncludeGlossary}
                    onChange={(e) => setPdfIncludeGlossary(e.target.checked)}
                  />
                  <span>{t.pdfIncGlossary}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfIncludeNotes}
                    onChange={(e) => setPdfIncludeNotes(e.target.checked)}
                  />
                  <span>{t.pdfIncNotes}</span>
                </label>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={generatingPdf || !activeSession || segments.length === 0}
                  onClick={() => void handleGeneratePdf()}
                  className="i2-pressable inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-white transition disabled:opacity-40 cursor-pointer"
                  style={{ background: accent }}
                >
                  {generatingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                  <span>{generatingPdf ? t.pdfGenBusy : t.pdfGenBtn}</span>
                </button>

                {latestPdfUrl && (
                  <a
                    href={latestPdfUrl}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--i2-border)] px-4 py-2.5 text-xs font-medium hover:bg-[var(--i2-fill-secondary)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.pdfDownload}</span>
                  </a>
                )}

                {activeSession && segments.length > 0 && (
                  <a
                    href={`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/preview-html?layout=${pdfLayout}&refined=${pdfUseRefined ? '1' : '0'}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--i2-border)] px-4 py-2.5 text-xs font-medium hover:bg-[var(--i2-fill-secondary)]"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>{t.pdfHtmlPrint}</span>
                    <ExternalLink className="h-3 w-3 opacity-60" />
                  </a>
                )}
              </div>
            </div>

            <div className="i2-glass p-5" style={{ borderRadius: '24px' }}>
              <h3 className="text-sm font-semibold">{t.savedPdfs}</h3>
              {documents.length === 0 ? (
                <p className="mt-4 text-xs leading-relaxed" style={{ color: mutedText }}>
                  {t.noPdfs}
                </p>
              ) : (
                <div className="mt-3 divide-y divide-[var(--i2-separator)]/70">
                  {documents.map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">{d.title}</div>
                        <div className="mt-0.5 text-[11px] tabular-nums" style={{ color: mutedText }}>
                          {d.pageCount} {isZh ? '页' : 'p'} · {(d.byteSize / 1024).toFixed(0)} KB
                        </div>
                      </div>
                      <a
                        href={`/api/interpreter/documents/${encodeURIComponent(d.id)}/download`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--i2-border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--i2-fill-secondary)]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>PDF</span>
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: Remote Room (only visible in Remote Room mode) */}
        {activeTab === 'livekit' && (
          <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
            <div className="i2-glass p-5" style={{ borderRadius: '24px' }}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">{t.remoteTitle}</h3>
                <span className="text-xs" style={{ color: mutedText }}>
                  {lkStatus}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: mutedText }}>
                {t.remoteDesc}
              </p>

              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="mb-1 block" style={{ color: mutedText }}>
                    {t.remoteUrl}
                  </label>
                  <input
                    type="text"
                    value={lkUrl}
                    onChange={(e) => setLkUrl(e.target.value)}
                    placeholder="wss://..."
                    className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block" style={{ color: mutedText }}>
                    {t.remoteToken}
                  </label>
                  <input
                    type="password"
                    value={lkToken}
                    onChange={(e) => setLkToken(e.target.value)}
                    className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span style={{ color: mutedText }}>{t.remoteListenLang}</span>
                  <button
                    type="button"
                    onClick={() => setLangModalTarget('livekit')}
                    className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-1.5 font-medium cursor-pointer"
                  >
                    {displayLangName(lkTargetLang)}
                  </button>
                </div>

                <div className="pt-2">
                  {lkStatus !== 'connected' ? (
                    <button
                      type="button"
                      onClick={() => void handleConnectLiveKit()}
                      className="w-full rounded-full py-2.5 text-xs font-semibold text-white cursor-pointer"
                      style={{ background: accent }}
                    >
                      {t.remoteConnect}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => lkSidecarRef.current?.disconnect()}
                      className="w-full rounded-full bg-[var(--i2-text)] py-2.5 text-xs font-semibold text-[var(--i2-bg)] cursor-pointer"
                    >
                      {t.remoteDisconnect}
                    </button>
                  )}
                </div>
                {lkDetail && (
                  <div className="text-[11px]" style={{ color: mutedText }}>
                    {lkDetail}
                  </div>
                )}
              </div>

              {lkParticipants.length > 0 && (
                <div className="mt-4 border-t border-[var(--i2-separator)] pt-3">
                  <ul className="space-y-1.5 text-xs">
                    {lkParticipants.map((p) => (
                      <li key={p.identity} className="flex items-center justify-between">
                        <span>{p.name}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="i2-glass p-5" style={{ borderRadius: '24px' }}>
              <h3 className="text-sm font-semibold">{t.remoteCaptions}</h3>
              <div className="mt-3 max-h-80 space-y-2.5 overflow-y-auto">
                {lkCaptions.length === 0 ? (
                  <p className="text-xs" style={{ color: mutedText }}>
                    {t.remoteEmpty}
                  </p>
                ) : (
                  lkCaptions.map((c, idx) => (
                    <div key={idx} className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/70 p-3">
                      <div className="text-[11px]" style={{ color: mutedText }}>
                        {c.participantName} · {displayLangName(c.sourceLanguage)} → {displayLangName(c.targetLanguage)}
                      </div>
                      <div className="mt-1 text-xs" style={{ color: mutedText }}>
                        {c.sourceText}
                      </div>
                      <div className="mt-0.5 text-sm font-medium">{c.translatedText}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Slide-Over History Archive Drawer */}
      {showArchive && (
        <div
          className="fixed inset-0 z-[80] flex justify-end bg-black/50"
          onClick={() => setShowArchive(false)}
        >
          <aside
            className="i2-glass-strong flex h-full w-full max-w-md flex-col border-l border-[var(--i2-border)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--i2-separator)] px-5 py-4">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4" style={{ color: accent }} />
                <h2 className="qh-serif text-base font-medium">{t.archiveTitle}</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowArchive(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5 border-b border-[var(--i2-separator)] p-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
                <input
                  type="text"
                  value={archiveSearch}
                  onChange={(e) => {
                    setArchiveSearch(e.target.value);
                    void fetchArchive(e.target.value, archiveModeFilter);
                  }}
                  placeholder={t.archiveSearch}
                  className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/80 py-2 pl-9 pr-3 text-xs outline-none"
                />
              </div>
              <select
                value={archiveModeFilter}
                onChange={(e) => {
                  setArchiveModeFilter(e.target.value);
                  void fetchArchive(archiveSearch, e.target.value);
                }}
                className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/80 px-3 py-1.5 text-xs"
              >
                <option value="all">{t.allModes}</option>
                {MODES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {modeLabel(m)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 divide-y divide-[var(--i2-separator)]/70 overflow-y-auto px-4">
              {archiveSessions.length === 0 && (
                <div className="py-12 text-center text-xs" style={{ color: mutedText }}>
                  {t.noArchive}
                </div>
              )}
              {archiveSessions.map((s) => (
                <div key={s.id} className="py-3.5">
                  {renamingSessionId === s.id ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        className="flex-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1 text-xs"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => void handleRenameSession(s.id)}
                        className="rounded-lg px-2.5 py-1 text-xs text-white cursor-pointer"
                        style={{ background: accent }}
                      >
                        {t.save}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingSessionId(null)}
                        className="text-xs cursor-pointer"
                        style={{ color: mutedText }}
                      >
                        {t.cancel}
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void handleOpenArchiveSession(s.id)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 truncate text-xs font-semibold text-[var(--i2-text)]">
                          <span className="truncate">{s.title}</span>
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" />
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] tabular-nums" style={{ color: mutedText }}>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {s.startedAt.slice(0, 16).replace('T', ' ')}
                          </span>
                          <span>·</span>
                          <span>
                            {displayLangName(s.myLanguage)} ↔ {displayLangName(s.otherLanguage)}
                          </span>
                          <span>·</span>
                          <span>
                            {s.segmentCount || 0} {t.segsUnit}
                          </span>
                          {s.hasRecording && <span>· {t.hasAudio}</span>}
                          {s.hasRefined && <span>· {t.hasRefined}</span>}
                        </div>
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingSessionId(s.id);
                            setRenameDraft(s.title);
                          }}
                          className="rounded-lg px-2 py-1 text-[11px] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                          style={{ color: mutedText }}
                        >
                          {t.rename}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSession(s.id)}
                          className="rounded-lg p-1 hover:text-red-500 cursor-pointer"
                          style={{ color: mutedText }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* C10：删除全部记录（二次确认，不可恢复） */}
            {archiveSessions.length > 0 && (
              <div className="border-t border-[var(--i2-separator)] p-4">
                <button
                  type="button"
                  onClick={() => void handleDeleteAllSessions()}
                  className="w-full rounded-xl border border-red-500/40 px-3 py-2 text-xs font-medium text-red-500 cursor-pointer"
                >
                  删除全部记录（不可恢复）
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Searchable 74-Language Selector Modal */}
      <LanguageSelectorModal
        open={langModalTarget !== null}
        lang={lang}
        pinkTheme={pinkTheme}
        title={
          langModalTarget === 'my'
            ? t.selectMyTitle
            : langModalTarget === 'other'
              ? t.selectOtherTitle
              : t.selectListenTitle
        }
        languages={capabilities?.languages || []}
        selectedCode={
          langModalTarget === 'my'
            ? myLanguage
            : langModalTarget === 'other'
              ? otherLanguage
              : lkTargetLang
        }
        availability={capabilities?.availability}
        onSelect={(code) => {
          if (langModalTarget === 'my') {
            setMyLanguage(code);
            syncLiveLanguages(code, otherLanguage);
          } else if (langModalTarget === 'other') {
            setOtherLanguage(code);
            syncLiveLanguages(myLanguage, code);
          } else if (langModalTarget === 'livekit') {
            setLkTargetLang(code);
          }
        }}
        onClose={() => setLangModalTarget(null)}
      />

      {/* Toast notifications routed via root OneToastHost */}
    </div>
  );
};

export default OneInterpreter;
