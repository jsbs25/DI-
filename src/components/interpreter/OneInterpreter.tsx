/**
 * ONE 实时翻译 · Real-Time Simultaneous Interpreter
 * Unified with EARTH ONE "ONE F 朱砂印 · Bright Clear Glass × Quiet Heritage" design system.
 * Google-first sub-second hybrid engine (Gemini Live Translate + Gemini Flash-Lite speculative captions + OneAI router).
 */
import type { AcousticTelemetry } from '../../services/audio/adaptiveSpeechFrontEnd.ts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowLeftRight,
  BookOpen,
  ClipboardPaste,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Keyboard,
  Download,
  ExternalLink,
  FileText,
  FlipVertical2,
  GraduationCap,
  Headphones,
  History,
  Languages,
  Loader2,
  Maximize2,
  Mic,
  MoreHorizontal,
  Pause,
  Pencil,
  PhoneCall,
  Play,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Square,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import type {
  AudioControlState,
  CompanionRoomMode,
  EngineRolloutMode,
  InterpreterBookmark,
  InterpreterBookmarkKind,
  InterpreterCapabilitiesResponse,
  InterpreterDocument,
  InterpreterGlossaryEntry,
  InterpreterLanguageSpec,
  InterpreterTone,
  InterpreterMode,
  InterpreterRecording,
  InterpreterRefinementBundle,
  InterpreterRefinedSegment,
  InterpreterSegment,
  InterpreterSession,
  LiveKitCaptionEvent,
  PdfLayoutType,
  PipelineVersion,
} from '../../services/interpreter/types';
import {
  applyFinalizedSegment,
  applyPartialUpdate,
  cancelPartialSegment,
  createInitialTranscriptStore,
  finalizeStalePartials,
  groupConversationBubbles,
  hydrateFromHistorySegments,
  toInterpreterSegment,
  updateSegmentSpeaker,
  type TranscriptStoreState,
} from '../../services/interpreter/transcriptStore';
import { ChunkedRecordingUploader, InterpreterAudioEngine, supportsSystemAudioCapture } from '../../services/interpreter/audioEngine';
import type { InterpreterAudioSource, SyncAiIntent, SyncAiMessage } from '../../services/interpreter/types';
import type { LiveStreamCardItem } from './LecSyncLiveStreamView';
import { InterpreterSettingsDrawer } from './InterpreterSettingsDrawer';
import {
  ArchiveWorkspaceView,
  CompanionNotesView,
} from './InterpreterWorkspaceViews';
import {
  ObsidianInterpreterStage,
  type InterpreterViewMode,
} from './ObsidianInterpreterStage';
import { getObsidianCssVars } from '../shared/ObsidianAmbientCanvases';
import { LiveKitInterpreterSidecar, type LiveKitParticipantTrackState } from '../../services/interpreter/livekitBridge';
import { oneToast } from '../ui/interactions.tsx';
import { LanguageSelectorModal } from './LanguageSelectorModal';
import { CompanionViewer } from './CompanionViewer.tsx';
import { QrCodeSvg } from './QrCodeSvg.tsx';
import { INTERPRETER_SCENE_PRESETS, type InterpreterScenePreset } from '../../services/interpreter/scenePresets.ts';
import {
  buildMarkdownTranscript,
  buildPlainTextTranscript,
  buildSrtSubtitles,
  triggerTextDownload,
} from '../../services/interpreter/exportFormats';
import { type LiveIntelligenceHandle } from '../live/LiveIntelligence.tsx';

export interface OneInterpreterProps {
  lang?: Language;
  pinkTheme?: boolean;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onNavigateHome?: () => void;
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

export const OneInterpreter: React.FC<OneInterpreterProps> = ({ lang = 'zh', pinkTheme = false, theme = 'light', onToggleTheme, onNavigateHome }) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';

  const t = useMemo(() => {
    if (isZh) {
      return {
        eyebrow: 'ONE 独一 · 实时翻译',
        heroTitle: '实时同声传译',
        heroSub: '开口即出双语字幕与自然语音 · 开口即译 · 双语字幕与 PDF 导出',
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
  const [browserOnline, setBrowserOnline] = useState<boolean>(() => typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Active mode & languages
  const [mode, setMode] = useState<InterpreterMode>('classroom');
  // DeepL x Linear clean workspace state (lands directly on live bilingual workspace)
  const [workspaceTab, setWorkspaceTab] = useState<'live' | 'archive' | 'notes'>('live');
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState<boolean>(false);
  const workspaceMenuRef = useRef<HTMLDivElement | null>(null);
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState<boolean>(false);
  const [silenceStandby, setSilenceStandby] = useState<boolean>(false);
  useEffect(() => {
    if (!workspaceMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (workspaceMenuRef.current && !workspaceMenuRef.current.contains(ev.target as Node)) {
        setWorkspaceMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setWorkspaceMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [workspaceMenuOpen]);
  const [audioSource, setAudioSource] = useState<InterpreterAudioSource>('mic');
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [folders, setFolders] = useState<string[]>(['未分类', '上课', '会议']);
  const [currentFolder, setCurrentFolder] = useState<string>('未分类');
  const [selectedArchiveFolder, setSelectedArchiveFolder] = useState<string>('all');
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [acousticTelemetry, setAcousticTelemetry] = useState<AcousticTelemetry | null>(null);
  const [syncAiMessages, setSyncAiMessages] = useState<SyncAiMessage[]>([]);
  const [syncAiLoading, setSyncAiLoading] = useState<boolean>(false);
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
  const [captureStatus, setCaptureStatus] = useState<{
    state: 'requesting' | 'capturing' | 'muted' | 'ended' | 'error';
    detail?: string;
    sampleRate?: number;
  } | null>(null);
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
  const conversationBubbles = useMemo(
    () => groupConversationBubbles(reconciledSegments, myLanguage, otherLanguage),
    [reconciledSegments, myLanguage, otherLanguage],
  );
  const [showQuickInput, setShowQuickInput] = useState<boolean>(false);
  const [copiedBubbleId, setCopiedBubbleId] = useState<string | null>(null);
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
  const firstTextLatencySeenRef = useRef(false);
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
  useEffect(() => {
    if (!showAudioMixer) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowAudioMixer(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showAudioMixer]);
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioControls, setAudioControls] = useState<AudioControlState>({
    playbackMode: 'ducking',
    translatedVolume: 0.92,
    originalVolume: 0.3,
    autoPlay: true,
    muted: false,
    outputDeviceId: '',
    inputDeviceId: (() => {
      try { return localStorage.getItem('one_interpreter_input_device_v1') || ''; } catch { return ''; }
    })(),
    playbackRate: 1,
    noisyRoomMode: false,
    bargeInEnabled: true,
  });

  const [companionToken, setCompanionToken] = useState<string | null>(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('companion');
      return q && q.trim() ? q.trim() : null;
    } catch {
      return null;
    }
  });
  const [activeScenePresetId, setActiveScenePresetId] = useState<string>('everyday');
  const [editingBubbleId, setEditingBubbleId] = useState<string | null>(null);
  const [editingSegId, setEditingSegId] = useState<string | null>(null);
  const [editingSourceText, setEditingSourceText] = useState<string>('');
  const [retranslatingBubbleId, setRetranslatingBubbleId] = useState<string | null>(null);
  const [qrShareModal, setQrShareModal] = useState<{
    url: string;
    expiresAt: number;
    copied: boolean;
    roomMode: CompanionRoomMode;
    sessionId: string;
  } | null>(null);
  const [creatingQrShare, setCreatingQrShare] = useState<boolean>(false);
  const [companionRoomMode, setCompanionRoomMode] = useState<CompanionRoomMode>('pair_bidirectional');
  const [companionPresence, setCompanionPresence] = useState<{ roomMode: CompanionRoomMode; guestCount: number }>({
    roomMode: 'pair_bidirectional',
    guestCount: 0,
  });
  const [bookmarks, setBookmarks] = useState<InterpreterBookmark[]>([]);
  const [contextSummary, setContextSummary] = useState<string>(() => {
    try { return localStorage.getItem('one_interpreter_context_v1') || ''; } catch { return ''; }
  });
  const [classroomTopic, setClassroomTopic] = useState<string>(() => {
    try { return localStorage.getItem('one_interpreter_topic_v1') || ''; } catch { return ''; }
  });
  const [engineMode, setEngineMode] = useState<EngineRolloutMode>(() => {
    try {
      const saved = localStorage.getItem('one_interpreter_engine_mode_v1');
      if (saved === 'legacy' || saved === 'shadow' || saved === 'v3') return saved;
    } catch {}
    return 'shadow';
  });
  const [extractingGlossary, setExtractingGlossary] = useState<boolean>(false);
  const [earbudMode, setEarbudMode] = useState<boolean>(() => {
    try { return localStorage.getItem('one_interpreter_earbud_v1') === 'true'; } catch { return false; }
  });
  const [autoCategorizingId, setAutoCategorizingId] = useState<string | null>(null);
  const [selectedSynthIds, setSelectedSynthIds] = useState<string[]>([]);
  const [synthesizing, setSynthesizing] = useState<boolean>(false);
  const [synthesisResult, setSynthesisResult] = useState<string | null>(null);
  const [audioOutputMode, setAudioOutputMode] = useState<'speaker' | 'headphones'>('speaker');
  const [audioGateState, setAudioGateState] = useState<'LISTENING' | 'SPEAKING_TTS' | 'COOLDOWN' | 'FULL_DUPLEX'>('LISTENING');
  const isNearBottomRef = useRef<boolean>(true);

  // Flagship translator features (DeepL Voice tone/glossary + Apple Face-to-Face 180° split & Attention card)
  const [translationTone, setTranslationTone] = useState<InterpreterTone>(() => {
    try {
      const saved = localStorage.getItem('one_interpreter_tone_v1');
      if (saved === 'formal' || saved === 'casual' || saved === 'natural') return saved;
    } catch {}
    return 'natural';
  });
  const [customGlossary, setCustomGlossary] = useState<InterpreterGlossaryEntry[]>(() => {
    try {
      const raw = localStorage.getItem('one_interpreter_glossary_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed
            .filter((x) => x && typeof x.source === 'string' && typeof x.target === 'string')
            .slice(0, 48);
        }
      }
    } catch {}
    return [];
  });
  const [glossarySourceInput, setGlossarySourceInput] = useState<string>('');
  const [glossaryTargetInput, setGlossaryTargetInput] = useState<string>('');
  const [splitView, setSplitView] = useState<boolean>(false);
  const [attentionCard, setAttentionCard] = useState<{
    sourceText: string;
    translatedText: string;
    sourceLanguage: string;
    targetLanguage: string;
    segment?: InterpreterSegment;
  } | null>(null);

  // Recording controls
  const [recordEnabled, setRecordEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('one_interpreter_record_enabled_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try { localStorage.setItem('one_interpreter_record_enabled_v1', String(recordEnabled)); } catch {}
  }, [recordEnabled]);
  const [consentConfirmed, setConsentConfirmed] = useState<boolean>(false);
  const [showConsentPrompt, setShowConsentPrompt] = useState<boolean>(false);
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused' | 'finalizing' | 'saved' | 'error'>('idle');
  const [recordings, setRecordings] = useState<InterpreterRecording[]>([]);
  const [activeAudioUrl, setActiveAudioUrl] = useState<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  // Workspace tab & Obsidian 3-mode stage (对照 / 面对面 / 沉浸同传)
  const [activeTab, setActiveTab] = useState<'stream' | 'refined' | 'pdf' | 'livekit'>('stream');
  const [obsidianViewMode, setObsidianViewMode] = useState<InterpreterViewMode>('compare');

  // PDF Export controls
  const [pdfLayout, setPdfLayout] = useState<PdfLayoutType>('parallel');
  const [pdfUseRefined, setPdfUseRefined] = useState<boolean>(false);
  const [pdfIncludeSummary, setPdfIncludeSummary] = useState<boolean>(true);
  const [pdfIncludeVocab, setPdfIncludeVocab] = useState<boolean>(true);
  const [pdfIncludeGlossary, setPdfIncludeGlossary] = useState<boolean>(true);
  const [pdfIncludeNotes, setPdfIncludeNotes] = useState<boolean>(true);
  const [pdfIncludeBookmarks, setPdfIncludeBookmarks] = useState<boolean>(true);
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
          if (Array.isArray(data.folders) && data.folders.length > 0) {
            setFolders((prev) => Array.from(new Set([...prev, ...data.folders])));
          }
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
    if (!settingsDrawerOpen || !navigator.mediaDevices?.enumerateDevices) return;
    const refreshDevices = () => {
      void navigator.mediaDevices.enumerateDevices().then((list) => {
        setInputDevices(list.filter((device) => device.kind === 'audioinput'));
        setOutputDevices(list.filter((device) => device.kind === 'audiooutput'));
      }).catch(() => {});
    };
    refreshDevices();
    navigator.mediaDevices.addEventListener?.('devicechange', refreshDevices);
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', refreshDevices);
  }, [settingsDrawerOpen]);

  useEffect(() => {
    try {
      if (audioControls.inputDeviceId) localStorage.setItem('one_interpreter_input_device_v1', audioControls.inputDeviceId);
      else localStorage.removeItem('one_interpreter_input_device_v1');
    } catch {}
  }, [audioControls.inputDeviceId]);

  useEffect(() => {
    if ((engineStatus !== 'live' && engineStatus !== 'reconnecting') || isPaused) return;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [engineStatus, isPaused]);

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

  useEffect(() => {
    try {
      localStorage.setItem('one_interpreter_tone_v1', translationTone);
      localStorage.setItem('one_interpreter_glossary_v1', JSON.stringify(customGlossary));
      localStorage.setItem('one_interpreter_context_v1', contextSummary);
      localStorage.setItem('one_interpreter_topic_v1', classroomTopic);
      localStorage.setItem('one_interpreter_engine_mode_v1', engineMode);
    } catch {}
    engineRef.current?.updateTranslationPreferences({
      tone: translationTone,
      glossary: customGlossary,
      contextSummary,
      classroomTopic,
      engineMode,
    });
  }, [translationTone, customGlossary, contextSummary, classroomTopic, engineMode]);

  useEffect(() => {
    if (!attentionCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAttentionCard(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attentionCard]);

  // 3-second stale-partial watchdog: guarantees no chat bubble can stay stuck on "Translating..."
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTranscriptStore((prev) => finalizeStalePartials(prev, Date.now(), 3200));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const langByCode = useMemo(() => {
    const map = new Map<string, InterpreterLanguageSpec>();
    for (const l of capabilities?.languages || []) map.set(l.code, l);
    return map;
  }, [capabilities]);

  const myLangSpec = langByCode.get(myLanguage);
  const otherLangSpec = langByCode.get(otherLanguage);

  const displayLangName = useCallback(
    (code: string) => {
      if (isZh && (code === 'zh' || code === 'zh-CN' || code === 'zh-Hans')) {
        return '中文（简体）';
      }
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
        folderName: currentFolder,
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
    setBookmarks([]);
    setCompanionPresence({ roomMode: companionRoomMode, guestCount: 0 });
    setLatestPdfUrl(null);
    setActiveAudioUrl(null);
    setElapsedSec(0);
    setSyncAiMessages([]);
    if (data.session?.folderName) setCurrentFolder(data.session.folderName);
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

    startingRef.current = true;
    setSilenceStandby(false);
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
          onStandbyStateChange: (standby) => {
            setSilenceStandby(standby);
          },
          onRouteResolved: () => {},
          onOutputModeChange: (m) => setAudioOutputMode(m),
          onAudioStateChange: (s) => setAudioGateState(s),
          onSegmentCancelled: (segmentId) => {
            setTranscriptStore((prev) => cancelPartialSegment(prev, segmentId));
          },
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
            if (isNearBottomRef.current) {
              setTimeout(() => streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 50);
            }
          },
          onAudioLevel: (lvl) => setAudioLevel(lvl),
        onAcousticTelemetry: (t) => setAcousticTelemetry(t),
          onCaptureStatus: (status) => {
            setCaptureStatus(status);
            if (status.state === 'capturing' && navigator.mediaDevices?.enumerateDevices) {
              void navigator.mediaDevices.enumerateDevices().then((list) => {
                setInputDevices(list.filter((device) => device.kind === 'audioinput'));
                setOutputDevices(list.filter((device) => device.kind === 'audiooutput'));
              }).catch(() => {});
            }
          },
          // V2 emits measured per-segment ASR / translation provider timings.
          // Keep them separate: recognition latency is not translation latency,
          // and final provider latency is not end-to-end turn latency.
          onLatencyMetric: (metric, ms) => {
            if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return;
            const value = Math.round(ms);
            if (metric === 'first_source_transcript_ms') {
              setFirstSourceMs(value);
            } else if (metric === 'client_first_visible_translated_text_ms') {
              // Prefer the browser-measured capture-to-receive duration over the
              // server-only bridge duration once the client timestamp arrives.
              firstTextLatencySeenRef.current = true;
              setFirstTokenMs(value);
            } else if (metric === 'first_visible_translated_text_ms' || metric === 'first_translated_transcript_ms') {
              if (!firstTextLatencySeenRef.current) {
                firstTextLatencySeenRef.current = true;
                setFirstTokenMs(value);
              }
            } else if (metric === 'first_translated_audio_ms' && !firstTextLatencySeenRef.current) {
              // Preserve the existing audio-latency fallback when no text metric arrives.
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
          onCompanionPresence: (info) => {
            setCompanionPresence(info);
            setCompanionRoomMode(info.roomMode);
            setQrShareModal((cur) => (cur ? { ...cur, roomMode: info.roomMode } : null));
          },
        },
        audioControls,
      );
      // Unlock audio synchronously within user tap gesture
      engine.unlockAudio();
      setTextOnlyMode(false);
      setFirstSourceMs(null);
      setFirstTokenMs(null);
      firstTextLatencySeenRef.current = false;
      setFinalTranslationMs(null);
      setEngineStatus('connecting');

      // The engine owns one microphone-acquisition path for consistent device choice and validation.
      const session = await ensureSession();
      if (!session) {
        setEngineStatus('idle');
        return;
      }

      engine.updateTranslationPreferences({
        tone: translationTone,
        glossary: customGlossary,
        contextSummary,
        classroomTopic,
        engineMode,
      });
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
        engineMode,
        classroomTopic,
        audioSource,
        onAudioSourceNotice: (notice, actualSource) => {
          setAudioSource(actualSource);
          showToast(notice);
        },
      });
      if (started.ok) {
        setIsPaused(false);
        if (started.actualSource) setAudioSource(started.actualSource);
      }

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
    // 1. First pause the audio engine while keeping micStream tracks alive
    //    so MediaRecorder can cleanly flush and finalize its last audio chunk!
    engineRef.current?.setPaused(true);
    setSilenceStandby(false);
    setAudioLevel(0);

    // 2. Finalize chunked recording BEFORE tearing down MediaStream tracks
    if (recorderRef.current) {
      const uploader = recorderRef.current;
      recorderRef.current = null;
      const rec = await uploader.stopAndFinalize();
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

    // 3. Now safely stop the engine and release microphone tracks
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

  const handleReplaySegment = async (seg: InterpreterSegment, rateOverride?: number) => {
    stopActiveReplay();
    setReplayingSegId(seg.id);
    const requestLockedTts = async () => {
      const res = await fetch('/api/interpreter/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          text: seg.translatedText,
          targetLanguage: seg.targetLanguage,
          voiceName: 'Kore',
        }),
      });
      const data = await res.json().catch(() => null);
      return res.ok && data?.base64Audio ? data : null;
    };
    try {
      let data = await requestLockedTts();
      if (!data) {
        await new Promise((r) => setTimeout(r, 140));
        data = await requestLockedTts();
      }
      if (data?.base64Audio) {
        const bin = atob(data.base64Audio);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.volume = audioControls.muted ? 0 : audioControls.translatedVolume;
        audio.playbackRate = Math.min(1.5, Math.max(0.65, rateOverride ?? audioControls.playbackRate ?? 1));
        if ('preservesPitch' in audio) {
          (audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
        }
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
    } catch {}
    setReplayingSegId((cur) => (cur === seg.id ? null : cur));
  };

  const handleSendQuickText = async (e?: React.FormEvent, overrideText?: string) => {
    e?.preventDefault();
    const text = (overrideText ?? quickText).trim();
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
          tone: translationTone,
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
          includeBookmarks: pdfIncludeBookmarks,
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
    setCurrentFolder(data.session.folderName || '未分类');
    setSyncAiMessages([]);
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
    setBookmarks([]);

    // Fetch session bookmarks cleanly
    void fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}/bookmarks`, {
      credentials: 'include',
    })
      .then((r) => r.json())
      .then((bmData) => {
        if (Array.isArray(bmData?.bookmarks)) setBookmarks(bmData.bookmarks);
      })
      .catch(() => {});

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
      setSelectedSynthIds((prev) => prev.filter((id) => id !== sessionId));
      if (activeSession?.id === sessionId) {
        setActiveSession(null);
        setTranscriptStore(createInitialTranscriptStore());
        setRefinedSegments([]);
        setRefinementBundle(null);
        setRecordings([]);
        setDocuments([]);
        setBookmarks([]);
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
  const isSpeechEngineReady =
    browserOnline &&
    !textOnlyMode &&
    !degradedNotice &&
    engineStatus !== 'error' &&
    Boolean(capabilities?.availability?.geminiConfigured || capabilities?.availability?.openaiConfigured);

  const handleApplyScenePreset = (preset: InterpreterScenePreset) => {
    setActiveScenePresetId(preset.id);
    setTranslationTone(preset.tone);
    if (typeof preset.noisyRoomRecommended === 'boolean') {
      setAudioControls((c) => ({ ...c, noisyRoomMode: preset.noisyRoomRecommended }));
    }
    if (preset.glossary.length > 0) {
      setCustomGlossary((prev) => {
        const merged = new Map<string, InterpreterGlossaryEntry>();
        for (const item of preset.glossary) merged.set(item.source, item);
        for (const item of prev) merged.set(item.source, item);
        return [...merged.values()].slice(0, 48);
      });
    }
    if (preset.id === 'jordan_university_arabic' && !classroomTopic.trim()) {
      setClassroomTopic('约旦大学阿拉伯语课堂（MSA / 约旦与黎凡特口语）');
    }
    showToast(isZh ? `已切换到「${preset.zh}」场景预设` : `Applied preset: ${preset.en}`);
  };

  const handleOpenQrShare = async () => {
    if (creatingQrShare) return;
    setCreatingQrShare(true);
    try {
      const sess = await ensureSession();
      if (!sess) return;
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sess.id)}/companion-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ roomMode: companionRoomMode }),
      });
      const data = await res.json();
      if (!res.ok || !data?.sharePath) {
        showToast(data?.error || (isZh ? '生成同传二维码失败' : 'Failed to create companion link'));
        return;
      }
      const modeRes: CompanionRoomMode =
        data.roomMode === 'broadcast_multilingual' ? 'broadcast_multilingual' : 'pair_bidirectional';
      setCompanionRoomMode(modeRes);
      setCompanionPresence({ roomMode: modeRes, guestCount: Number(data.guestCount || 0) });
      setQrShareModal({
        url: `${window.location.origin}${data.sharePath}`,
        expiresAt: Number(data.expiresAt || 0),
        copied: false,
        roomMode: modeRes,
        sessionId: sess.id,
      });
    } catch {
      showToast(isZh ? '网络异常，生成二维码失败' : 'Network error generating QR code');
    } finally {
      setCreatingQrShare(false);
    }
  };

  const handleSwitchCompanionRoomMode = async (nextMode: CompanionRoomMode) => {
    setCompanionRoomMode(nextMode);
    setCompanionPresence((prev) => ({ ...prev, roomMode: nextMode }));
    setQrShareModal((cur) => (cur ? { ...cur, roomMode: nextMode } : null));
    const sid = qrShareModal?.sessionId || activeSession?.id;
    if (!sid) return;
    try {
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sid)}/companion-mode`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ roomMode: nextMode }),
      });
      if (res.ok) {
        showToast(
          nextMode === 'pair_bidirectional'
            ? '已切换为「双人面对面双向互译」模式'
            : '已切换为「多人多语同传广播」模式',
        );
      }
    } catch {}
  };

  const handleToggleEarbudMode = (next?: boolean) => {
    const target = typeof next === 'boolean' ? next : !earbudMode;
    setEarbudMode(target);
    try { localStorage.setItem('one_interpreter_earbud_v1', String(target)); } catch {}
    if (target) {
      setAudioControls((prev) => ({ ...prev, autoPlay: true, muted: false }));
      showToast('已开启 AI 同传耳机模式：大字聚焦译文并随播入耳');
    } else {
      showToast('已恢复标准双栏对照视图');
    }
  };

  const handleAddBookmark = async (opts: {
    segmentId?: string | null;
    timestampMs: number;
    kind: InterpreterBookmarkKind;
    note?: string;
  }) => {
    const sess = activeSession || (await ensureSession());
    if (!sess) return;
    try {
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sess.id)}/bookmarks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          segmentId: opts.segmentId || null,
          timestampMs: opts.timestampMs,
          kind: opts.kind,
          note: opts.note || '',
        }),
      });
      const data = await res.json();
      if (res.ok && data?.bookmark) {
        setBookmarks((prev) => [...prev, data.bookmark]);
        const label = opts.kind === 'action' ? '待办' : opts.kind === 'question' ? '疑问' : '重点';
        showToast(`已标记「${label}」书签`);
      }
    } catch {
      showToast('标记书签失败，请稍后重试');
    }
  };

  const handleDeleteBookmark = async (bookmarkId: string) => {
    if (!activeSession) return;
    setBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
    try {
      await fetch(
        `/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/bookmarks/${encodeURIComponent(bookmarkId)}`,
        { method: 'DELETE', credentials: 'include' },
      );
    } catch {}
  };

  const handleExtractGlossaryFromMaterial = async (text: string, filename?: string) => {
    if (!text.trim() || extractingGlossary) return;
    setExtractingGlossary(true);
    try {
      const res = await fetch('/api/interpreter/extract-glossary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          text,
          filename,
          sourceLanguage: otherLanguage,
          targetLanguage: myLanguage,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || '提取课件术语失败，请稍后重试');
        return;
      }
      if (data.contextSummary) {
        setContextSummary(String(data.contextSummary));
      }
      if (data.recommendedTone === 'formal' || data.recommendedTone === 'casual' || data.recommendedTone === 'natural') {
        setTranslationTone(data.recommendedTone);
      }
      if (Array.isArray(data.glossary) && data.glossary.length > 0) {
        setCustomGlossary((prev) => {
          const merged = new Map<string, InterpreterGlossaryEntry>();
          for (const g of prev) merged.set(g.source.toLowerCase(), g);
          for (const g of data.glossary) {
            if (g?.source && g?.target) {
              merged.set(String(g.source).toLowerCase(), { source: String(g.source), target: String(g.target) });
            }
          }
          return [...merged.values()].slice(0, 48);
        });
      }
      showToast(`已注入领域语境，并提取 ${Array.isArray(data.glossary) ? data.glossary.length : 0} 组专业术语`);
    } catch {
      showToast('网络异常，提取术语失败');
    } finally {
      setExtractingGlossary(false);
    }
  };

  const handleAutoCategorize = async (sessionId: string) => {
    if (autoCategorizingId) return;
    setAutoCategorizingId(sessionId);
    try {
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}/auto-categorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ existingFolders: folders }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || 'AI 自动归类失败');
        return;
      }
      const nextFolder = String(data.folderName || '未分类');
      setFolders((prev) => (prev.includes(nextFolder) ? prev : [...prev, nextFolder]));
      if (data.session) {
        setArchiveSessions((prev) =>
          prev.map((s) => (s.id === sessionId ? { ...s, folderName: nextFolder, title: data.session.title || s.title } : s)),
        );
        if (activeSession?.id === sessionId) {
          setCurrentFolder(nextFolder);
          setActiveSession((prev) => (prev ? { ...prev, folderName: nextFolder, title: data.session.title || prev.title } : prev));
        }
      }
      showToast(`已自动归类到「${nextFolder}」`);
    } catch {
      showToast('网络异常，自动归类失败');
    } finally {
      setAutoCategorizingId(null);
    }
  };

  const handleToggleSynthSelect = (sessionId: string) => {
    setSelectedSynthIds((prev) =>
      prev.includes(sessionId) ? prev.filter((id) => id !== sessionId) : [...prev, sessionId].slice(0, 12),
    );
  };

  const handleRunCrossSynthesis = async (goal: 'review' | 'exam' | 'project') => {
    if (selectedSynthIds.length === 0 || synthesizing) return;
    setSynthesizing(true);
    try {
      const res = await fetch('/api/interpreter/sessions/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ sessionIds: selectedSynthIds, goal }),
      });
      const data = await res.json();
      if (!res.ok || !data?.markdown) {
        showToast(data?.error || '跨场汇总失败，请稍后重试');
        return;
      }
      setSynthesisResult(String(data.markdown));
      showToast(`已完成 ${data.sessionCount || selectedSynthIds.length} 场跨场汇总`);
    } catch {
      showToast('网络异常，跨场汇总失败');
    } finally {
      setSynthesizing(false);
    }
  };

  const handleExportFormat = (fmt: 'md' | 'srt' | 'txt') => {
    if (!activeSession || segments.length === 0) {
      showToast('当前场次暂无可导出的字幕内容');
      return;
    }
    const baseName = (activeSession.title || 'one-interpreter').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60);
    if (fmt === 'md') {
      const md = buildMarkdownTranscript({
        session: activeSession,
        segments,
        refinementBundle,
        bookmarks,
      });
      triggerTextDownload(`${baseName}.md`, md, 'text/markdown;charset=utf-8');
      showToast('已导出 Markdown 双语笔记 (.md)');
    } else if (fmt === 'srt') {
      const srt = buildSrtSubtitles(segments);
      triggerTextDownload(`${baseName}.srt`, srt, 'application/x-subrip;charset=utf-8');
      showToast('已导出双语字幕文件 (.srt)');
    } else {
      const txt = buildPlainTextTranscript({ session: activeSession, segments });
      triggerTextDownload(`${baseName}.txt`, txt, 'text/plain;charset=utf-8');
      showToast('已导出纯文本实录 (.txt)');
    }
  };

  const handleSubmitInlineEdit = async (bubbleId: string, segId: string) => {
    const cleanText = editingSourceText.trim();
    if (!cleanText || !activeSession) return;
    setRetranslatingBubbleId(bubbleId);
    try {
      const res = await fetch(
        `/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/segments/${encodeURIComponent(segId)}/retranslate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ sourceText: cleanText, tone: translationTone, glossary: customGlossary }),
        },
      );
      const data = await res.json();
      if (!res.ok || !data?.segment) {
        showToast(data?.error || (isZh ? '重新翻译失败，请稍后重试' : 'Re-translation failed'));
        return;
      }
      setTranscriptStore((prev) => applyFinalizedSegment(prev, data.segment, { isRevision: true }));
      setEditingBubbleId(null);
      setEditingSegId(null);
      setEditingSourceText('');
      showToast(isZh ? '已更新原文并重新地道翻译' : 'Updated and re-translated');
    } catch {
      showToast(isZh ? '网络异常，重新翻译失败' : 'Network error');
    } finally {
      setRetranslatingBubbleId(null);
    }
  };

  if (companionToken) {
    return (
      <CompanionViewer
        token={companionToken}
        onExit={() => {
          setCompanionToken(null);
          try {
            const u = new URL(window.location.href);
            u.searchParams.delete('companion');
            window.history.replaceState({}, '', u.toString());
          } catch {}
        }}
      />
    );
  }

  if (loadError) {
    return (
      <div className="relative mx-auto flex h-full min-h-0 w-full max-w-[540px] items-center justify-center px-4 py-12">
        <button type="button" onClick={() => onNavigateHome?.()} className="absolute end-3 top-[calc(var(--one-safe-top,0px)+6px)] flex h-11 w-11 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]" aria-label={isZh ? '返回主页' : 'Back to home'}>
          {isAr ? <ArrowRight className="h-5 w-5" /> : <ArrowLeft className="h-5 w-5" />}
        </button>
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

  const handleCopyBubble = async (bubbleId: string, src: string, tgt: string) => {
    const combined = [src, tgt].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(combined);
      setCopiedBubbleId(bubbleId);
      setTimeout(() => setCopiedBubbleId((cur) => (cur === bubbleId ? null : cur)), 1600);
    } catch {}
  };

  const handlePasteClipboard = async () => {
    try {
      const pasted = await navigator.clipboard.readText();
      if (pasted.trim()) setQuickText(pasted);
    } catch {
      // Clipboard read permission is optional; the text box remains available.
    }
    setShowQuickInput(true);
  };


  // --- LecSync Orchestration Handlers ---
  const lecLifecycle: 'idle' | 'connecting' | 'recording' | 'paused' = isBusy
    ? 'connecting'
    : isLive
      ? isPaused
        ? 'paused'
        : 'recording'
      : 'idle';

  const finalizedLiveCards: LiveStreamCardItem[] = useMemo(
    () =>
      segments.map((seg) => ({
        id: seg.id,
        speakerId: seg.speakerId || (seg.direction === 'A' ? 'spk_a' : 'spk_b'),
        speakerLabel: seg.speakerLabel || (seg.direction === 'A' ? '发言人 1' : '发言人 2'),
        sourceLanguage: seg.sourceLanguage || myLanguage,
        targetLanguage: seg.targetLanguage || otherLanguage,
        sourceText: seg.sourceText || '',
        translatedText: seg.translatedText || '',
        segment: seg,
      })),
    [segments, myLanguage, otherLanguage],
  );

  const activeLivePartial = useMemo(() => {
    const partials = reconciledSegments.filter((s) => !s.isFinalized);
    if (partials.length === 0) return null;
    const latest = partials[partials.length - 1];
    return {
      sourceText: latest.sourceText || '',
      translatedText: latest.translatedText || '',
      sourceLanguage: latest.sourceLanguage,
      targetLanguage: latest.targetLanguage,
      subtitleState: latest.subtitleState,
      stableSourcePrefix: latest.stableSourcePrefix,
      stableTranslatedPrefix: latest.stableTranslatedPrefix,
      detectedDialect: latest.detectedDialect,
      glossaryHits: latest.glossaryHits,
    };
  }, [reconciledSegments]);

  const handleSelectAudioSource = (next: InterpreterAudioSource) => {
    if (next === 'system' && !supportsSystemAudioCapture()) {
      setAudioSource('mic');
      showToast('当前移动浏览器不支持采集系统声音，已自动使用麦克风收音');
      return;
    }
    setAudioSource(next);
    if (next === 'system') {
      showToast('已切换为系统声音，点击圆球后请在浏览器弹窗勾选「分享音频」');
    }
  };

  const handleTapOrb = async () => {
    if (isLive && !isPaused) {
      setWorkspaceTab('live');
      return;
    }
    if (isLive && isPaused) {
      handleResumeInterpreter();
      return;
    }
    setSavedBanner(null);
    setWorkspaceTab('live');
    await handleStartInterpreter();
  };

  const handlePauseInterpreter = () => {
    if (!isLive) return;
    engineRef.current?.setPaused(true);
    recorderRef.current?.pause();
    setIsPaused(true);
  };

  const handleResumeInterpreter = () => {
    if (!isLive) {
      void handleTapOrb();
      return;
    }
    engineRef.current?.setPaused(false);
    recorderRef.current?.resume();
    setIsPaused(false);
    setWorkspaceTab('live');
  };

  const handleEndAndSaveSession = async () => {
    const hadSegments = segments.length > 0 || Boolean(activeLivePartial?.sourceText);
    const sessionToRefineId = activeSession?.id || null;
    setIsPaused(false);
    await handleStopInterpreter();
    setSavedBanner(recordEnabled ? '本场翻译与录音已安全保存' : '本场翻译记录已保存');
    if (hadSegments && sessionToRefineId) {
      void handleOptimizeTranscript({ silent: true }).then(() => {
        void fetchArchive();
      });
    }
  };

  const handleChangeCurrentFolder = async (nextFolder: string) => {
    const clean = nextFolder.trim() || '未分类';
    setCurrentFolder(clean);
    setFolders((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    if (activeSession) {
      setActiveSession((prev) => (prev ? { ...prev, folderName: clean } : prev));
      await fetch(`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ folderName: clean }),
      }).catch(() => {});
      void fetchArchive();
    }
  };

  const handleCreateFolder = (folder: string) => {
    const clean = folder.trim();
    if (!clean) return;
    setFolders((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    void handleChangeCurrentFolder(clean);
  };

  const handleMoveArchiveFolder = async (sessionId: string, folderName: string) => {
    const clean = folderName.trim() || '未分类';
    setArchiveSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, folderName: clean } : s)));
    if (activeSession?.id === sessionId) {
      setCurrentFolder(clean);
      setActiveSession((prev) => (prev ? { ...prev, folderName: clean } : prev));
    }
    await fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ folderName: clean }),
    }).catch(() => {});
  };

  const handleInlineRenameSpeaker = async (segId: string, nextName: string) => {
    if (!activeSession || !nextName.trim()) return;
    try {
      const res = await fetch(
        `/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/segments/${encodeURIComponent(segId)}/speaker`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ speakerLabel: nextName.trim() }),
        },
      );
      const data = await res.json();
      if (res.ok && data.segment) {
        setTranscriptStore((prev) => updateSegmentSpeaker(prev, segId, data.segment));
        showToast('发言人名称已更新');
      }
    } catch {}
  };

  const handleAskSyncAi = async (opts: { intent: SyncAiIntent; question?: string }) => {
    if (syncAiLoading) return;
    const displayUserMsg =
      opts.question?.trim() ||
      (opts.intent === 'explain_missed'
        ? '没听懂，帮我用大白话拆解刚才讲的内容'
        : opts.intent === 'action_items'
          ? '要干嘛？帮我提取任务、作业或待办'
          : '帮我梳理到目前为止的核心要点');

    const userBubble: SyncAiMessage = {
      id: `u_${Date.now().toString(36)}`,
      role: 'user',
      content: displayUserMsg,
      intent: opts.intent,
      createdAt: Date.now(),
    };
    const nextHistory = [...syncAiMessages, userBubble];
    setSyncAiMessages(nextHistory);
    setSyncAiLoading(true);
    try {
      const res = await fetch('/api/interpreter/ask-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          sessionId: activeSession?.id || undefined,
          sessionTitle: activeSession?.title || '',
          mode,
          myLanguage,
          otherLanguage,
          uiLanguage: lang,
          intent: opts.intent,
          question: opts.question || '',
          segments: finalizedLiveCards.slice(-60).map((c) => ({
            speakerLabel: c.speakerLabel,
            sourceLanguage: c.sourceLanguage,
            targetLanguage: c.targetLanguage,
            sourceText: c.sourceText,
            translatedText: c.translatedText,
          })),
          livePartial: activeLivePartial,
          history: nextHistory.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      const answerText = res.ok && data?.answer
        ? String(data.answer)
        : String(data?.error || 'Sync AI 暂时没有响应，请稍后重试。');
      setSyncAiMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now().toString(36)}`,
          role: 'assistant',
          content: answerText,
          intent: opts.intent,
          provider: data?.provider,
          createdAt: Date.now(),
        },
      ]);
    } catch {
      setSyncAiMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now().toString(36)}`,
          role: 'assistant',
          content: '网络连接中断，请检查网络后重试。',
          createdAt: Date.now(),
        },
      ]);
    } finally {
      setSyncAiLoading(false);
    }
  };

  return (
    <div
      className="relative flex h-[var(--one-vvh,100dvh)] w-full flex-col overflow-hidden font-sans"
      style={{
        paddingTop: 'var(--one-safe-top, 0px)',
        paddingLeft: 'var(--one-safe-left, 0px)',
        paddingRight: 'var(--one-safe-right, 0px)',
        ...getObsidianCssVars(theme === 'dark'),
        ...(theme === 'dark'
          ? {
              backgroundColor: '#08080A',
              color: '#F5F3EE',
              '--i2-bg': '#08080A',
              '--i2-surface': '#111216',
              '--i2-surface-raised': '#17181E',
              '--i2-surface-sunken': '#060608',
              '--i2-fill-secondary': '#1B1D23',
              '--i2-border': 'rgba(255,255,255,0.09)',
              '--i2-separator': 'rgba(255,255,255,0.08)',
              '--i2-text': '#F5F3EE',
              '--i2-text-secondary': 'rgba(245,243,238,0.68)',
              '--i2-text-tertiary': 'rgba(245,243,238,0.44)',
            }
          : {
              backgroundColor: '#F7F6F2',
              color: '#141417',
              '--i2-bg': '#F7F6F2',
              '--i2-surface': '#FFFFFF',
              '--i2-surface-raised': '#FFFFFF',
              '--i2-surface-sunken': '#EFEDE7',
              '--i2-fill-secondary': '#ECEAE3',
              '--i2-border': 'rgba(20,20,24,0.09)',
              '--i2-separator': 'rgba(20,20,24,0.08)',
              '--i2-text': '#141417',
              '--i2-text-secondary': 'rgba(20,20,24,0.66)',
              '--i2-text-tertiary': 'rgba(20,20,24,0.44)',
            }),
      } as React.CSSProperties}
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <ObsidianInterpreterStage
        isDark={theme === 'dark'}
        isZh={isZh}
        isAr={isAr}
        viewMode={splitView ? 'face_to_face' : obsidianViewMode}
        onChangeViewMode={(nextMode) => {
          setObsidianViewMode(nextMode);
          setSplitView(nextMode === 'face_to_face');
          if (nextMode === 'face_to_face') {
            setMode('face_to_face');
          } else if (mode === 'face_to_face') {
            setMode('classroom');
          }
        }}
        translationTone={translationTone}
        onChangeTone={setTranslationTone}
        lifecycle={lecLifecycle}
        audioLevel={audioLevel}
        myLanguageLabel={displayLangName(myLanguage)}
        otherLanguageLabel={displayLangName(otherLanguage)}
        myIsRtl={Boolean(langByCode.get(myLanguage)?.rtl)}
        otherIsRtl={Boolean(langByCode.get(otherLanguage)?.rtl)}
        activeSpeakerDir={activeSpeakerDir === 'B' ? 'B' : 'A'}
        onOpenMyLangModal={() => setLangModalTarget('my')}
        onOpenOtherLangModal={() => setLangModalTarget('other')}
        onSwapLanguages={handleSwapLanguages}
        onToggleListen={(dir) => {
          if (dir && dir !== activeSpeakerDir) {
            handleSwitchDirection(dir);
            if (!isLive && !isBusy) {
              void handleStartInterpreter();
            }
            return;
          }
          if (isLive) {
            void handleStopInterpreter();
          } else {
            void handleTapOrb();
          }
        }}
        onStopAndSave={() => void handleEndAndSaveSession()}
        quickText={quickText}
        onChangeQuickText={setQuickText}
        onSubmitQuickText={(overrideText) => void handleSendQuickText(undefined, overrideText)}
        sendingQuickText={sendingQuickText}
        finalizedCards={finalizedLiveCards}
        livePartial={activeLivePartial}
        onClearDisplay={() => {
          setQuickText('');
        }}
        onReplaySegment={(seg) => void handleReplaySegment(seg)}
        replayingSegId={replayingSegId}
        onCopyText={(id, src, tgt) => void handleCopyBubble(id, src, tgt)}
        copiedId={copiedBubbleId}
        onSavePhrase={(seg) =>
          void handleSaveToLanguageCenter(
            seg.sourceText,
            seg.translatedText,
            seg.sourceLanguage || otherLanguage,
            activeSession?.title,
          )
        }
        onNavigateHome={onNavigateHome}
        onOpenArchive={() => {
          setWorkspaceTab('archive');
          void fetchArchive();
        }}
        onOpenNotes={() => setWorkspaceTab('notes')}
        onOpenSettings={() => setSettingsDrawerOpen(true)}
        onOpenQrShare={() => void handleOpenQrShare()}
        onToggleEarbudMode={() => handleToggleEarbudMode()}
        earbudMode={earbudMode}
        companionGuestCount={companionPresence.guestCount}
        onToggleTheme={onToggleTheme}
        workspaceTab={workspaceTab}
        onBackToLive={() => setWorkspaceTab('live')}
      />

      {workspaceTab === 'archive' && (
        <div className="relative z-20 flex min-h-0 flex-1 flex-col overflow-hidden border-t border-[var(--i2-border)] bg-[var(--i2-bg)]">
            <ArchiveWorkspaceView
              folders={folders}
              selectedFolder={selectedArchiveFolder}
              onSelectFolder={setSelectedArchiveFolder}
              onCreateFolder={handleCreateFolder}
              sessions={archiveSessions}
              searchQuery={archiveSearch}
              onSearchChange={(q) => {
                setArchiveSearch(q);
                void fetchArchive(q, 'all');
              }}
              activeSessionId={activeSession?.id || null}
              activeAudioUrl={activeAudioUrl}
              documents={documents}
              pdfLayout={pdfLayout}
              onChangePdfLayout={setPdfLayout}
              generatingPdf={generatingPdf}
              onOpenSession={(sid) => {
                void handleOpenArchiveSession(sid);
              }}
              onMoveSessionFolder={(sid, fn) => void handleMoveArchiveFolder(sid, fn)}
              onDeleteSession={(sid) => void handleDeleteSession(sid)}
              onGeneratePdf={() => void handleGeneratePdf()}
              onJumpToLive={() => setWorkspaceTab('live')}
              bookmarks={bookmarks}
              onAutoCategorize={(sid) => void handleAutoCategorize(sid)}
              autoCategorizingId={autoCategorizingId}
              selectedSynthIds={selectedSynthIds}
              onToggleSynthSelect={handleToggleSynthSelect}
              onRunCrossSynthesis={(goal) => void handleRunCrossSynthesis(goal)}
              synthesizing={synthesizing}
              synthesisResult={synthesisResult}
              onClearSynthesis={() => setSynthesisResult(null)}
              pdfIncludeRefined={pdfUseRefined}
              onTogglePdfRefined={setPdfUseRefined}
              pdfIncludeSummary={pdfIncludeSummary}
              onTogglePdfSummary={setPdfIncludeSummary}
              pdfIncludeVocab={pdfIncludeVocab}
              onTogglePdfVocab={setPdfIncludeVocab}
              pdfIncludeGlossary={pdfIncludeGlossary}
              onTogglePdfGlossary={setPdfIncludeGlossary}
              pdfIncludeBookmarks={pdfIncludeBookmarks}
              onTogglePdfBookmarks={setPdfIncludeBookmarks}
              onExportFormat={handleExportFormat}
            />
          </div>
        )}

      {workspaceTab === 'notes' && (
        <div className="relative z-20 flex min-h-0 flex-1 flex-col overflow-hidden border-t border-[var(--i2-border)] bg-[var(--i2-bg)]">
          <CompanionNotesView
            mode={mode}
            sessionTitle={activeSession?.title || ''}
            segmentCount={finalizedLiveCards.length}
            aiMessages={syncAiMessages}
            aiLoading={syncAiLoading}
            refinementBundle={refinementBundle}
            refining={refining}
            onAskSyncAi={(opts) => void handleAskSyncAi(opts)}
            onTriggerRefine={() => void handleOptimizeTranscript({ silent: true })}
            onClearMessages={() => setSyncAiMessages([])}
            onAddVocabToLangCenter={(term, translation) =>
              void handleSaveToLanguageCenter(term, translation, otherLanguage, activeSession?.title)
            }
          />
        </div>
      )}

      <InterpreterSettingsDrawer
        open={settingsDrawerOpen}
        onClose={() => setSettingsDrawerOpen(false)}
        theme={theme}
        onToggleTheme={onToggleTheme}
        mode={mode}
        onSelectMode={setMode}
        audioSource={audioSource}
        onSelectAudioSource={handleSelectAudioSource}
        activeSpeakerDir={activeSpeakerDir}
        onSwitchDirection={handleSwitchDirection}
        myLanguageLabel={displayLangName(myLanguage)}
        otherLanguageLabel={displayLangName(otherLanguage)}
        audioControls={audioControls}
        onUpdateAudioControls={(patch) => setAudioControls((prev) => ({ ...prev, ...patch }))}
        inputDevices={inputDevices}
        recordEnabled={recordEnabled}
        onToggleRecordEnabled={setRecordEnabled}
        showQuickInput={showQuickInput}
        onToggleQuickInput={setShowQuickInput}
        translationTone={translationTone}
        onChangeTone={setTranslationTone}
        customGlossary={customGlossary}
        onAddGlossary={(source, target) =>
          setCustomGlossary((prev) => [...prev, { source, target }].slice(0, 48))
        }
        onRemoveGlossary={(idx) =>
          setCustomGlossary((prev) => prev.filter((_, i) => i !== idx))
        }
        onOpenQrShare={() => {
          setSettingsDrawerOpen(false);
          void handleOpenQrShare();
        }}
        creatingQrShare={creatingQrShare}
        onOpenSplitView={() => {
          setSettingsDrawerOpen(false);
          setObsidianViewMode('face_to_face');
          setSplitView(true);
          setWorkspaceTab('live');
        }}
        contextSummary={contextSummary}
        onChangeContextSummary={setContextSummary}
        onExtractGlossaryFromMaterial={handleExtractGlossaryFromMaterial}
        extractingGlossary={extractingGlossary}
        scenePresets={INTERPRETER_SCENE_PRESETS}
        activeScenePresetId={activeScenePresetId}
        onApplyScenePreset={handleApplyScenePreset}
        earbudMode={earbudMode}
        onToggleEarbudMode={(v) => handleToggleEarbudMode(v)}
        classroomTopic={classroomTopic}
        onChangeClassroomTopic={setClassroomTopic}
        engineMode={engineMode}
        onChangeEngineMode={setEngineMode}
      />

      {/* Apple Translate Attention Mode — Fullscreen High-Contrast Card */}
      {attentionCard && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-between bg-[var(--i2-bg)] p-6 sm:p-10"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-[var(--i2-text-secondary)]">
              {displayLangName(attentionCard.sourceLanguage)} → {displayLangName(attentionCard.targetLanguage)}
            </span>
            <button
              type="button"
              onClick={() => setAttentionCard(null)}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="my-auto mx-auto w-full max-w-4xl overflow-y-auto py-6">
            <p
              dir={Boolean(langByCode.get(attentionCard.targetLanguage)?.rtl) ? 'rtl' : 'ltr'}
              className="text-3xl sm:text-5xl font-semibold leading-[1.4] tracking-tight text-[var(--i2-text)] whitespace-pre-wrap break-words"
            >
              {attentionCard.translatedText || attentionCard.sourceText}
            </p>
            {attentionCard.sourceText && attentionCard.translatedText && (
              <p
                dir={Boolean(langByCode.get(attentionCard.sourceLanguage)?.rtl) ? 'rtl' : 'ltr'}
                className="mt-6 border-t border-[var(--i2-border)] pt-4 text-base sm:text-xl leading-relaxed text-[var(--i2-text-secondary)] whitespace-pre-wrap break-words"
              >
                {attentionCard.sourceText}
              </p>
            )}
          </div>

          <div className="flex items-center justify-center gap-3">
            {attentionCard.segment && (
              <>
                <button
                  type="button"
                  onClick={() => void handleReplaySegment(attentionCard.segment!, 1)}
                  className="inline-flex h-11 items-center gap-2 rounded-full px-6 text-sm font-medium text-white cursor-pointer"
                  style={{ background: accent }}
                >
                  <Volume2 className="h-4 w-4" />
                  <span>{isZh ? '正常朗读' : isAr ? 'استماع' : 'Speak'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleReplaySegment(attentionCard.segment!, 0.75)}
                  className="inline-flex h-11 items-center gap-2 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-5 text-sm font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                >
                  <span className="font-mono text-xs">0.75x</span>
                  <span>{isZh ? '慢速清晰' : isAr ? 'بطيء' : 'Slow'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {qrShareModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setQrShareModal(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--i2-separator)] pb-3">
              <div className="flex items-center gap-2">
                <QrCode className="h-4 w-4" style={{ color: accent }} />
                <h3 className="text-sm font-semibold text-[var(--i2-text)]">
                  跨设备扫码同传房间
                </h3>
                <span className="rounded border border-[var(--i2-border)] bg-[var(--i2-bg)] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[var(--i2-text-secondary)]">
                  在线 {companionPresence.guestCount} 人
                </span>
              </div>
              <button
                type="button"
                onClick={() => setQrShareModal(null)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Live Room Mode Switcher: Pair Bi-Directional vs 1-to-N Multi-Language Broadcast */}
            <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] p-1">
              <button
                type="button"
                onClick={() => void handleSwitchCompanionRoomMode('pair_bidirectional')}
                className={`rounded-md px-2 py-1.5 text-xs font-medium transition cursor-pointer ${
                  qrShareModal.roomMode === 'pair_bidirectional'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                }`}
              >
                双人面对面双向互译
              </button>
              <button
                type="button"
                onClick={() => void handleSwitchCompanionRoomMode('broadcast_multilingual')}
                className={`rounded-md px-2 py-1.5 text-xs font-medium transition cursor-pointer ${
                  qrShareModal.roomMode === 'broadcast_multilingual'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                }`}
              >
                多人多语同传广播
              </button>
            </div>

            <div className="my-4 flex flex-col items-center">
              <div className="rounded-xl border border-[var(--i2-border)] bg-white p-3">
                <QrCodeSvg value={qrShareModal.url} size={208} />
              </div>
              <p className="mt-3 text-center text-xs leading-relaxed" style={{ color: mutedText }}>
                {qrShareModal.roomMode === 'pair_bidirectional'
                  ? '对方扫码免登录加入，可用语音或文字直接回复，译文实时同步回传到你的主屏幕。链接 2 小时内有效。'
                  : '多位听众扫码免登录加入，每人可在自己手机上自由切换 15 种母语实时收看双语字幕与语音播报。链接 2 小时内有效。'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={qrShareModal.url}
                className="min-w-0 flex-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--i2-text-secondary)]"
              />
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(qrShareModal.url).then(() => {
                    setQrShareModal((cur) => (cur ? { ...cur, copied: true } : null));
                    setTimeout(() => setQrShareModal((cur) => (cur ? { ...cur, copied: false } : null)), 1800);
                  });
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-3 text-xs font-medium text-white cursor-pointer"
                style={{ background: accent }}
              >
                {qrShareModal.copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{qrShareModal.copied ? '已复制' : '复制链接'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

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
