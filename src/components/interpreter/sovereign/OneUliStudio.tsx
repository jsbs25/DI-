/**
 * ONE UNIVERSAL LANGUAGE INTELLIGENCE (ONE-ULI) — Flagship Interactive Frontend Studio
 *
 * Matches every backend layer of ONE-ULI in EARTH ONE's minimalist precision (--nh-*) design system:
 *  1. 语义对比 & 阿语实验室 (USIR Semantic Core, Arabic Morphology/Root/Wazn/G2P, Jordanian/Levantine->MSA->Chinese)
 *  2. 课堂多模态接地 (Whiteboard OCR, PDF/Slide Grounding Anchors bound to session)
 *  3. 语言知识库 (Curated Root/Dialect/Terminology Lookup + Human-Review Proposal Staging)
 *  4. 自主路由 & 离线边界看板 (Adaptive Model Router, Commercial License Gate, Full-Offline/Weak/Online Matrix, Telemetry)
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookMarked,
  CheckCircle2,
  Cpu,
  Database,
  FileSearch,
  GitBranch,
  Globe,
  Layers,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  uliApi,
  type UliAnalyzeArabicResponse,
  type UliKnowledgeRecordItem,
  type UliMultimodalAnchorItem,
  type UliStatusResponse,
  type UliTranslateResponse,
} from '../../../services/uli/client.ts';
import type { UserGlossaryItem } from './types.ts';

type UliSubTab = 'lab' | 'multimodal' | 'knowledge' | 'telemetry';

export interface OneUliStudioProps {
  sessionId: string | null;
  latestTranscriptText?: string;
  glossary: UserGlossaryItem[];
  onAddGlossaryTerm?: (source: string, target: string) => void;
}

const DIALECT_LABELS: Record<string, { zh: string; badge: string }> = {
  'ar-MSA': { zh: '现代标准阿语 MSA', badge: 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border-[var(--accent-brass)]/30' },
  'ar-JO-urban': { zh: '约旦城市口语 (Amman)', badge: 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border-[var(--accent-brass)]/30' },
  'ar-JO-rural': { zh: '约旦乡村口语', badge: 'bg-[var(--bg-console)] text-[var(--ink-primary)] border-[var(--hairline-strong)]' },
  'ar-PS': { zh: '巴勒斯坦口语', badge: 'bg-[var(--bg-console)] text-[var(--ink-primary)] border-[var(--hairline-strong)]' },
  'ar-LEV': { zh: '黎凡特口语', badge: 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border-[var(--accent-brass)]/30' },
  'ar-SY': { zh: '叙利亚方言', badge: 'bg-[var(--bg-console)] text-[var(--ink-primary)] border-[var(--hairline-strong)]' },
  'ar-LB': { zh: '黎巴嫩方言', badge: 'bg-[var(--bg-console)] text-[var(--ink-primary)] border-[var(--hairline-strong)]' },
  'ar-EG': { zh: '埃及方言', badge: 'bg-[var(--bg-console)] text-[var(--ink-stone)] border-[var(--hairline-strong)]' },
  'ar-GULF': { zh: '海湾方言', badge: 'bg-[var(--bg-console)] text-[var(--ink-stone)] border-[var(--hairline-strong)]' },
  'zh-CN': { zh: '简体中文', badge: 'bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)] border-[var(--accent-vermilion)]/30' },
  mixed: { zh: '多语代码切换 (Mixed)', badge: 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border-[var(--accent-brass)]/30' },
};

const QUICK_PRESETS: Array<{ label: string; text: string; target: string; dialectHint?: string }> = [
  {
    label: '约旦城市课堂',
    text: 'هسا بدنا نبلش بالدرس، ركزوا معي عشان هيك رح نفهم الجذر بالزبط.',
    target: 'zh',
  },
  {
    label: '约旦乡村口语',
    text: 'هاظ الكتاب مليح وگال الأستاذ إنه موجود غاد بالمكتبة.',
    target: 'zh',
  },
  {
    label: '环缀否定 ما...ش',
    text: 'أنا ما فهمتش المثال الثاني والموضوع لسا مش واضح.',
    target: 'zh',
  },
  {
    label: '条件 + 双重否定',
    text: 'إذا درست منيح، ما فش إشي مستحيل في تعلم العربية.',
    target: 'zh',
  },
  {
    label: '黑板指代 + 形态术语',
    text: 'شوفوا هون، هاد الوزن بيفيد التعدية في الصرف.',
    target: 'zh',
  },
  {
    label: '同形异义歧义 + 中阿混说',
    text: 'هسا خلينا نراجع علم و درس مع 语法规则 في صفحة 12.',
    target: 'zh',
  },
];

const TIER_META: Record<string, { label: string; tone: string }> = {
  tier0_light: { label: 'Tier 0 · 轻量极速', tone: 'text-[var(--ink-stone)] bg-[var(--bg-console)] border-[var(--hairline-strong)]' },
  tier1_balanced: { label: 'Tier 1 · 均衡语境', tone: 'text-[var(--accent-brass)] bg-[var(--accent-brass-soft)] border-[var(--accent-brass)]/30' },
  tier2_deep_verified: { label: 'Tier 2 · 深度语义校验', tone: 'text-[var(--accent-vermilion)] bg-[var(--accent-vermilion-soft)] border-[var(--accent-vermilion)]/30' },
};

const CONNECTIVITY_BADGE: Record<string, { label: string; cls: string }> = {
  full_offline: { label: '完全离线', cls: 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border-[var(--accent-brass)]/30' },
  weak_network: { label: '弱网韧性', cls: 'bg-[var(--bg-console)] text-[var(--ink-primary)] border-[var(--hairline-strong)]' },
  online_enhanced: { label: '在线增强', cls: 'bg-[var(--bg-console)] text-[var(--ink-stone)] border-[var(--hairline-strong)]' },
};

function hasArabic(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

export const OneUliStudio: React.FC<OneUliStudioProps> = ({
  sessionId,
  latestTranscriptText,
  glossary,
  onAddGlossaryTerm,
}) => {
  const [subTab, setSubTab] = useState<UliSubTab>('lab');
  const effectiveSessionId = useMemo(() => sessionId || 'uli_web_workspace', [sessionId]);

  // --- Lab State ---
  const [inputText, setInputText] = useState<string>(QUICK_PRESETS[0].text);
  const [targetLang, setTargetLang] = useState<string>('zh');
  const [dialectHint, setDialectHint] = useState<string>('auto');
  const [preferOffline, setPreferOffline] = useState<boolean>(false);
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [translating, setTranslating] = useState<boolean>(false);
  const [labError, setLabError] = useState<string>('');
  const [analysis, setAnalysis] = useState<UliAnalyzeArabicResponse | null>(null);
  const [translation, setTranslation] = useState<UliTranslateResponse['result'] | null>(null);

  // --- Multimodal State ---
  const [mmSourceType, setMmSourceType] = useState<UliMultimodalAnchorItem['sourceType']>('whiteboard_ocr');
  const [mmText, setMmText] = useState<string>('');
  const [mmSaving, setMmSaving] = useState<boolean>(false);
  const [mmAnchors, setMmAnchors] = useState<UliMultimodalAnchorItem[]>([]);
  const [mmNotice, setMmNotice] = useState<string>('');

  // --- Knowledge State ---
  const [knQuery, setKnQuery] = useState<string>('');
  const [knLoading, setKnLoading] = useState<boolean>(false);
  const [knRecords, setKnRecords] = useState<UliKnowledgeRecordItem[]>([]);
  const [proposeOpen, setProposeOpen] = useState<boolean>(false);
  const [propSource, setPropSource] = useState<string>('');
  const [propTarget, setPropTarget] = useState<string>('');
  const [propMsa, setPropMsa] = useState<string>('');
  const [propDialect, setPropDialect] = useState<string>('ar-JO-urban');
  const [propNotice, setPropNotice] = useState<string>('');
  const [propBusy, setPropBusy] = useState<boolean>(false);

  // --- Telemetry / Status State ---
  const [statusData, setStatusData] = useState<UliStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState<boolean>(false);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await uliApi.getStatus();
      setStatusData(res);
    } catch {
      // keep previous status snapshot
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const loadKnowledge = useCallback(async (q: string) => {
    setKnLoading(true);
    try {
      const res = await uliApi.searchKnowledge(q);
      setKnRecords(res.records || []);
    } catch {
      setKnRecords([]);
    } finally {
      setKnLoading(false);
    }
  }, []);

  const loadMultimodal = useCallback(async () => {
    try {
      const res = await uliApi.listMultimodalContext(effectiveSessionId);
      setMmAnchors(res.anchors || []);
    } catch {
      // empty if none attached yet
    }
  }, [effectiveSessionId]);

  useEffect(() => {
    void loadStatus();
    void loadKnowledge('');
    void loadMultimodal();
  }, [loadStatus, loadKnowledge, loadMultimodal]);

  const handleAnalyzeOnly = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText ?? inputText).trim();
      if (!text) return;
      setLabError('');
      setAnalyzing(true);
      try {
        const res = await uliApi.analyzeArabic({
          text,
          sourceLanguage: 'auto',
          dialectHint: dialectHint === 'auto' ? undefined : dialectHint,
        });
        setAnalysis(res);
      } catch (err: any) {
        setLabError(err?.message || '语义分析失败');
      } finally {
        setAnalyzing(false);
      }
    },
    [inputText, dialectHint],
  );

  const handleTranslate = useCallback(
    async (overrideText?: string, overrideTarget?: string) => {
      const text = (overrideText ?? inputText).trim();
      if (!text) return;
      setLabError('');
      setTranslating(true);
      try {
        const [analyzeRes, txRes] = await Promise.all([
          uliApi.analyzeArabic({
            text,
            sourceLanguage: 'auto',
            dialectHint: dialectHint === 'auto' ? undefined : dialectHint,
          }),
          uliApi.translate({
            text,
            sourceLanguage: 'auto',
            targetLanguage: overrideTarget || targetLang,
            dialectHint: dialectHint === 'auto' ? undefined : dialectHint,
            taskType: 'classroom_lecture',
            sessionId: effectiveSessionId,
            glossary: glossary.map((g) => ({ source: g.source, target: g.target, mandatory: true })),
            includeContrastiveAnalysis: true,
            preferOffline,
          }),
        ]);
        setAnalysis(analyzeRes);
        setTranslation(txRes.result);
        void loadStatus();
      } catch (err: any) {
        setLabError(err?.message || 'ONE-ULI 翻译失败');
      } finally {
        setTranslating(false);
      }
    },
    [inputText, targetLang, dialectHint, effectiveSessionId, glossary, preferOffline, loadStatus],
  );

  // Auto-analyze default Jordanian sample once on mount so the user sees immediate rich UI instead of an empty screen!
  useEffect(() => {
    void handleAnalyzeOnly(QUICK_PRESETS[0].text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAttachMultimodal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mmText.trim()) return;
    setMmSaving(true);
    setMmNotice('');
    try {
      const res = await uliApi.attachMultimodalContext({
        sessionId: effectiveSessionId,
        sourceType: mmSourceType,
        text: mmText.trim(),
      });
      setMmAnchors((prev) => [...prev, res.anchor]);
      setMmText('');
      setMmNotice(`已挂载多模态语境锚点（提取 ${res.anchor.extractedArabicTerms.length} 个阿语术语 / ${res.anchor.extractedRoots.length} 个词根）`);
    } catch (err: any) {
      setMmNotice(err?.message || '挂载失败');
    } finally {
      setMmSaving(false);
    }
  };

  const handleProposeKnowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!propSource.trim() || !propTarget.trim()) return;
    setPropBusy(true);
    setPropNotice('');
    try {
      const res = await uliApi.proposeKnowledge({
        kind: 'domain_term',
        sourceTerm: propSource.trim(),
        targetTerm: propTarget.trim(),
        msaEquivalent: propMsa.trim() || undefined,
        language: hasArabic(propSource) ? 'ar' : 'zh',
        targetLanguage: hasArabic(propSource) ? 'zh' : 'ar',
        dialect: propDialect,
        domain: 'classroom_user_submission',
      });
      setPropNotice(
        res.conflictWithIds?.length
          ? `已进入人工审核区（检测到 ${res.conflictWithIds.length} 条潜在译法冲突，未自动覆盖生产知识）`
          : `已进入人工审核区（${res.reason}）`,
      );
      if (res.accepted) {
        setPropSource('');
        setPropTarget('');
        setPropMsa('');
        void loadStatus();
      }
    } catch (err: any) {
      setPropNotice(err?.message || '提交需登录后操作');
    } finally {
      setPropBusy(false);
    }
  };

  const activeUsir = translation?.usir || analysis?.usir || null;
  const dialectMeta = activeUsir
    ? DIALECT_LABELS[activeUsir.detectedDialect] || {
        zh: activeUsir.detectedDialect,
        badge: 'bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)] border-[var(--nh-border)]',
      }
    : null;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--nh-canvas)] text-[var(--nh-ink)] select-text">
      {/* Studio Sub-Header Strip */}
      <div className="px-4 sm:px-6 py-2.5 border-b border-[var(--nh-border)] bg-[var(--nh-surface)] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[var(--nh-signal-soft)] border border-[var(--nh-signal-border)] flex items-center justify-center shrink-0">
            <Cpu className="w-4 h-4 text-[var(--nh-signal)]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs sm:text-[13px] font-semibold tracking-tight text-[var(--nh-ink)]">
                ONE-ULI 自主语言智能内核
              </span>
              <span className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono font-medium bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border border-[var(--accent-brass)]/28">
                {statusData?.version || 'one-uli-core-1.0.0'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--nh-ink-subtle)] truncate">
              约旦/黎凡特阿语形态实验室 · USIR 跨语言语义层 · 多模态黑板接地 · 自适应实测路由
            </p>
          </div>
        </div>

        {/* 4 Clean Sub-Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] overflow-x-auto">
          {(
            [
              { id: 'lab', label: '语义与阿语实验室', icon: Cpu },
              { id: 'multimodal', label: `黑板/课件接地${mmAnchors.length ? ` (${mmAnchors.length})` : ''}`, icon: Layers },
              { id: 'knowledge', label: '语言知识库', icon: BookMarked },
              { id: 'telemetry', label: '路由与离线边界', icon: Activity },
            ] as Array<{ id: UliSubTab; label: string; icon: React.ComponentType<{ className?: string }> }>
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`min-h-[30px] px-2.5 sm:px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[var(--nh-surface)] text-[var(--nh-signal)] shadow-xs border border-[var(--nh-border)] font-semibold'
                    : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5">
        <div className="max-w-[1360px] mx-auto space-y-4">
          {/* ==================== TAB 1: SEMANTIC & ARABIC LAB ==================== */}
          {subTab === 'lab' && (
            <>
              {/* Input Workbench Card */}
              <section className="rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 sm:p-5 space-y-3.5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-[var(--nh-ink-muted)] mr-1">一键试测：</span>
                    {QUICK_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setInputText(p.text);
                          setTargetLang(p.target);
                          void handleTranslate(p.text, p.target);
                        }}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] text-[var(--nh-ink-muted)] transition-colors cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  {latestTranscriptText && (
                    <button
                      type="button"
                      onClick={() => {
                        setInputText(latestTranscriptText);
                        void handleTranslate(latestTranscriptText);
                      }}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)] hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      导入当前实时字幕
                    </button>
                  )}
                </div>

                <textarea
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  rows={3}
                  dir={hasArabic(inputText) ? 'rtl' : 'ltr'}
                  placeholder="输入约旦/黎凡特口语、现代标准阿拉伯语、中阿混说或中文句子，体验 ONE-ULI 词根形态解剖、USIR 语义校验与三栏对照翻译…"
                  className={`w-full rounded-xl border border-[var(--nh-border-strong)] bg-[var(--nh-surface-muted)] px-4 py-3 text-[15px] leading-relaxed text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] focus:border-[var(--nh-signal)] focus:bg-[var(--nh-surface)] outline-none resize-none ${
                    hasArabic(inputText) ? 'font-[Amiri,Noto_Naskh_Arabic,serif] text-[18px]' : ''
                  }`}
                />

                {/* Controls Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="方言提示"
                      value={dialectHint}
                      onChange={(e) => setDialectHint(e.target.value)}
                      className="h-9 px-3 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-xs font-medium text-[var(--nh-ink)] outline-none focus:border-[var(--nh-signal)]"
                    >
                      <option value="auto">方言自动判别</option>
                      <option value="ar-JO-urban">约旦城市口语</option>
                      <option value="ar-JO-rural">约旦乡村口语</option>
                      <option value="ar-PS">巴勒斯坦口语</option>
                      <option value="ar-LEV">黎凡特通用</option>
                      <option value="ar-MSA">现代标准阿语 MSA</option>
                    </select>

                    <div className="inline-flex items-center gap-1.5 text-xs text-[var(--nh-ink-muted)]">
                      <ArrowRight className="w-3.5 h-3.5" />
                      <select
                        aria-label="目标语言"
                        value={targetLang}
                        onChange={(e) => setTargetLang(e.target.value)}
                        className="h-9 px-3 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-xs font-medium text-[var(--nh-ink)] outline-none focus:border-[var(--nh-signal)]"
                      >
                        <option value="zh">译为 · 简体中文</option>
                        <option value="ar">译为 · 阿拉伯语</option>
                        <option value="en">译为 · 英语</option>
                      </select>
                    </div>

                    <label className="h-9 px-3 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] inline-flex items-center gap-1.5 text-xs text-[var(--nh-ink-muted)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={preferOffline}
                        onChange={(e) => setPreferOffline(e.target.checked)}
                        className="accent-[var(--nh-signal)]"
                      />
                      <WifiOff className="w-3.5 h-3.5" />
                      <span>纯离线优先</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleAnalyzeOnly()}
                      disabled={analyzing || !inputText.trim()}
                      className="h-9 px-3.5 rounded-lg border border-[var(--nh-border-strong)] bg-[var(--nh-surface)] hover:bg-[var(--nh-surface-muted)] text-xs font-medium text-[var(--nh-ink)] inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors"
                    >
                      {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSearch className="w-3.5 h-3.5 text-[var(--nh-signal)]" />}
                      <span>离线 USIR / 形态解剖</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleTranslate()}
                      disabled={translating || !inputText.trim()}
                      className="h-9 px-4 rounded-[8px] bg-[var(--accent-brass)] hover:opacity-90 text-[var(--i2-on-brand)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-opacity"
                    >
                      {translating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Cpu className="w-3.5 h-3.5" />}
                      <span>ONE-ULI 语义翻译</span>
                    </button>
                  </div>
                </div>

                {labError && (
                  <div className="px-3 py-2 rounded-[8px] border border-[var(--accent-vermilion)]/35 bg-[var(--accent-vermilion-soft)] text-xs text-[var(--accent-vermilion)]">
                    {labError}
                  </div>
                )}
              </section>

              {/* 3-Column Contrastive Stage: Source -> MSA Parallel -> Target Translation */}
              {(analysis || translation) && (
                <section className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
                  {/* Column 1: Source & Dialect */}
                  <div className="rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 flex flex-col justify-between gap-3">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nh-ink-subtle)]">
                          1 · 原文与方言判别
                        </span>
                        {dialectMeta && (
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${dialectMeta.badge}`}>
                            {dialectMeta.zh} · {Math.round((activeUsir?.dialectConfidence ?? 0) * 100)}%
                          </span>
                        )}
                      </div>
                      <p
                        dir={hasArabic(activeUsir?.sourceText || '') ? 'rtl' : 'ltr'}
                        className={`text-[15px] leading-relaxed text-[var(--nh-ink)] ${
                          hasArabic(activeUsir?.sourceText || '') ? 'font-[Amiri,Noto_Naskh_Arabic,serif] text-[19px]' : ''
                        }`}
                      >
                        {activeUsir?.sourceText}
                      </p>
                    </div>

                    {activeUsir && (
                      <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--nh-border)]">
                        <span
                          className={`px-2 py-0.5 rounded-[5px] text-[11px] font-medium border ${
                            activeUsir.negation.isDoubleNegation
                              ? 'bg-[var(--bg-console)] text-[var(--ink-primary)] border-[var(--hairline-strong)]'
                              : activeUsir.negation.effectivePolarity === 'negative'
                                ? 'bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)] border-[var(--accent-vermilion)]/30'
                                : 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border-[var(--accent-brass)]/28'
                          }`}
                        >
                          {activeUsir.negation.isDoubleNegation
                            ? '双重否定 → 肯定极性'
                            : activeUsir.negation.effectivePolarity === 'negative'
                              ? `否定极性 (${activeUsir.negation.markers.join(', ')})`
                              : '肯定极性'}
                        </span>
                        {activeUsir.conditional.isConditional && (
                          <span className="px-2 py-0.5 rounded-[5px] text-[11px] font-medium bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border border-[var(--accent-brass)]/28">
                            条件从句 ({activeUsir.conditional.markers.join(', ')})
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)] border border-[var(--nh-border)]">
                          复杂度 {Math.round(activeUsir.complexityScore * 100)}%
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Column 2: MSA Contrastive Normalization */}
                  <div className="rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 flex flex-col justify-between gap-3">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nh-ink-subtle)]">
                          2 · 现代标准阿语对照 (MSA)
                        </span>
                        <span className="px-2 py-0.5 rounded-[5px] text-[10px] font-medium border border-[var(--accent-brass)]/28 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]">
                          纯离线零延迟
                        </span>
                      </div>
                      <p
                        dir="rtl"
                        className="font-[Amiri,Noto_Naskh_Arabic,serif] text-[19px] leading-relaxed text-[var(--nh-ink)]"
                      >
                        {analysis?.msaContrastive?.msaNormalizedText ||
                          translation?.msaEquivalent ||
                          activeUsir?.msaNormalizedText ||
                          '（当前输入已为标准书面语或非阿语）'}
                      </p>
                    </div>

                    {analysis?.msaContrastive?.replacements && analysis.msaContrastive.replacements.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--nh-border)]">
                        {analysis.msaContrastive.replacements.slice(0, 6).map((r, i) => (
                          <span
                            key={`${r.colloquial}_${i}`}
                            className="px-2 py-0.5 rounded text-[11px] bg-[var(--nh-surface-muted)] border border-[var(--nh-border)] text-[var(--nh-ink-muted)]"
                          >
                            <b className="text-[var(--nh-ink)]">{r.colloquial}</b> → {r.msa} ({r.chineseGloss.split('/')[0].trim()})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Column 3: ONE-ULI Translation + Fidelity + Routing */}
                  <div className="rounded-2xl border border-[var(--nh-signal-border)] bg-[var(--nh-surface)] p-4 flex flex-col justify-between gap-3">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nh-signal)]">
                          3 · ONE-ULI 语义译文
                        </span>
                        {translation?.routing?.computeTier && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                              TIER_META[translation.routing.computeTier]?.tone || ''
                            }`}
                          >
                            {TIER_META[translation.routing.computeTier]?.label || translation.routing.computeTier}
                          </span>
                        )}
                      </div>

                      {translation ? (
                        <p
                          dir={hasArabic(translation.translatedText) ? 'rtl' : 'ltr'}
                          className={`text-[16px] font-medium leading-relaxed text-[var(--nh-ink)] ${
                            hasArabic(translation.translatedText) ? 'font-[Amiri,Noto_Naskh_Arabic,serif] text-[20px]' : ''
                          }`}
                        >
                          {translation.translatedText}
                        </p>
                      ) : (
                        <div className="py-4 text-xs text-[var(--nh-ink-subtle)]">
                          点击右上角「ONE-ULI 语义翻译」执行自适应路由翻译与 USIR 语义忠实度校验。
                        </div>
                      )}
                    </div>

                    {translation && (
                      <div className="space-y-1.5 pt-2 border-t border-[var(--nh-border)] text-[11px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 font-medium text-[var(--accent-brass)]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            语义忠实度 {Math.round(translation.fidelity.score * 100)}%
                            {translation.fidelity.negationPreserved ? ' · 极性保真' : ' · 极性告警'}
                          </span>
                          <span className="font-mono text-[var(--nh-ink-subtle)]">
                            语义 {translation.stageLatencies.semanticAnalysisMs ?? 0}ms · 推理 {Math.round(translation.stageLatencies.translationInferenceMs ?? 0)}ms
                          </span>
                        </div>
                        <div className="text-[var(--nh-ink-subtle)] truncate">
                          路由引擎：<span className="font-mono text-[var(--nh-ink-muted)]">{translation.adapterUsed}</span>
                          {translation.secondaryVerified ? ' · 已启用二次语义校验' : ''}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Uncertainty-Aware Alerts & Multimodal Coreference Grounding */}
              {activeUsir && (activeUsir.uncertaintyMarkers.length > 0 || activeUsir.coreferenceLinks.length > 0) && (
                <section className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                  {activeUsir.uncertaintyMarkers.length > 0 && (
                    <div className="rounded-[12px] border border-[var(--accent-vermilion)]/35 bg-[var(--accent-vermilion-soft)] p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--accent-vermilion)] inline-flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4" />
                          不确定性感知告警（拒绝凭空脑补）
                        </span>
                        <span className="text-[11px] font-mono text-[var(--accent-vermilion)]">
                          不确定度 {Math.round(activeUsir.uncertaintyScore * 100)}%
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {activeUsir.uncertaintyMarkers.map((u, idx) => (
                          <div
                            key={`${u.span}_${idx}`}
                            className="rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--accent-vermilion)]/25 px-3 py-2 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[var(--ink-primary)]">「{u.span}」</span>
                              <span className="text-[10px] font-mono text-[var(--ink-archive)]">{u.reason}</span>
                            </div>
                            {u.candidates && u.candidates.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {u.candidates.map((cand) => (
                                  <span
                                    key={cand}
                                    className="px-2 py-0.5 rounded-[5px] bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)] text-[11px]"
                                  >
                                    {cand}
                                  </span>
                                ))}
                              </div>
                            )}
                            <p className="text-[11px] text-[var(--ink-stone)]">{u.guidance}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeUsir.coreferenceLinks.length > 0 && (
                    <div className="rounded-[12px] border border-[var(--accent-brass)]/30 bg-[var(--accent-brass-soft)] p-4 space-y-2">
                      <div className="text-xs font-semibold text-[var(--accent-brass)] inline-flex items-center gap-1.5">
                        <GitBranch className="w-4 h-4" />
                        跨模态 / 上下文指代消解命中
                      </div>
                      <div className="space-y-1.5">
                        {activeUsir.coreferenceLinks.map((link, idx) => (
                          <div
                            key={`${link.anaphor}_${idx}`}
                            className="rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--accent-brass)]/25 px-3 py-2 text-xs flex items-center justify-between gap-2"
                          >
                            <span>
                              指示词 <b className="text-[var(--ink-primary)]">{link.anaphor}</b> →{' '}
                              <span className="text-[var(--accent-brass)] font-medium">{link.resolvedText}</span>
                            </span>
                            <span className="text-[10px] font-mono text-[var(--ink-archive)]">{link.source}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Arabic Morphology, Root, Pattern (Wazn) & Dialect-Aware G2P Grid */}
              {activeUsir && activeUsir.arabicMorphology.length > 0 && (
                <section className="rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs sm:text-[13px] font-semibold text-[var(--nh-ink)]">
                        阿拉伯语形态解剖台（三辅音词根 · 词型 Wazn · 词缀切分 · 方言感知 G2P）
                      </h3>
                      <p className="text-[11px] text-[var(--nh-ink-subtle)]">
                        100% 本地离线零延迟解析 · 自动识别约旦/黎凡特 `بـ` 进行体与 `ما...ش` 环缀否定
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-[var(--nh-ink-muted)]">
                      共解析 {activeUsir.arabicMorphology.length} 词
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5">
                    {activeUsir.arabicMorphology.map((m, idx) => (
                      <div
                        key={`${m.surface}_${idx}`}
                        className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] p-3 space-y-1.5 hover:border-[var(--nh-signal-border)] transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span
                            dir="rtl"
                            className="font-[Amiri,Noto_Naskh_Arabic,serif] text-[20px] font-semibold text-[var(--nh-ink)] leading-snug"
                          >
                            {m.diacritizedHint || m.surface}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[var(--nh-surface)] border border-[var(--nh-border)] text-[var(--nh-ink-muted)]">
                            {m.pos}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-1 text-[11px]">
                          <div className="text-[var(--nh-ink-subtle)]">
                            词根：<span className="font-semibold text-[var(--nh-ink)]">{m.root || '—'}</span>
                          </div>
                          <div className="text-[var(--nh-ink-subtle)] font-mono truncate" title={m.g2pPhonetic}>
                            {m.g2pPhonetic || ''}
                          </div>
                        </div>

                        {m.patternWazn && (
                          <div className="text-[11px] text-[var(--nh-signal)] truncate" title={m.patternWazn}>
                            词型：{m.patternWazn}
                          </div>
                        )}

                        {(m.proclitics.length > 0 || m.enclitics.length > 0) && (
                          <div className="text-[10px] font-mono text-[var(--nh-ink-muted)] truncate">
                            切分：{[...m.proclitics, `[${m.stem}]`, ...m.enclitics].join(' + ')}
                          </div>
                        )}

                        {m.msaEquivalent && (
                          <div className="pt-1 border-t border-[var(--hairline)] text-[11px] text-[var(--accent-brass)] flex items-center justify-between gap-1">
                            <span>MSA: {m.msaEquivalent}</span>
                            {onAddGlossaryTerm && (
                              <button
                                type="button"
                                onClick={() => onAddGlossaryTerm(m.surface, m.msaEquivalent!)}
                                className="text-[10px] underline hover:opacity-80 cursor-pointer"
                              >
                                +术语
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}

          {/* ==================== TAB 2: MULTIMODAL CLASSROOM GROUNDING ==================== */}
          {subTab === 'multimodal' && (
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
              <form
                onSubmit={handleAttachMultimodal}
                className="lg:col-span-2 rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 sm:p-5 space-y-3.5"
              >
                <div>
                  <h3 className="text-sm font-semibold text-[var(--nh-ink)]">课堂多模态语境挂载</h3>
                  <p className="text-xs text-[var(--nh-ink-subtle)] mt-0.5">
                    将黑板板书 OCR、PDF 讲义或课件片段绑定到当前会话，自动提取阿语词根与术语，解决老师指着黑板说“هون / هاد الوزن”的指代歧义。
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'whiteboard_ocr', label: '黑板板书 OCR' },
                      { id: 'pdf_page', label: 'PDF 讲义' },
                      { id: 'slide', label: 'PPT 课件' },
                      { id: 'video_caption', label: '视频字幕' },
                    ] as Array<{ id: UliMultimodalAnchorItem['sourceType']; label: string }>
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setMmSourceType(item.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                        mmSourceType === item.id
                          ? 'border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                          : 'border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <textarea
                  value={mmText}
                  onChange={(e) => setMmText(e.target.value)}
                  rows={5}
                  dir={hasArabic(mmText) ? 'rtl' : 'ltr'}
                  placeholder="粘贴黑板板书文字、PDF 段落或语法例句…"
                  className="w-full rounded-xl border border-[var(--nh-border-strong)] bg-[var(--nh-surface-muted)] px-3.5 py-2.5 text-sm text-[var(--nh-ink)] outline-none focus:border-[var(--nh-signal)]"
                />

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setMmText('الوزن فَعَّلَ (Form II) — التعدية في علم الصرف مثل دَرَّسَ الأستاذُ النحوَ')}
                    className="text-xs text-[var(--nh-signal)] hover:underline cursor-pointer"
                  >
                    填入阿语语法板书示例
                  </button>
                  <button
                    type="submit"
                    disabled={mmSaving || !mmText.trim()}
                    className="h-9 px-4 rounded-[8px] bg-[var(--accent-brass)] hover:opacity-90 text-[var(--i2-on-brand)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-opacity"
                  >
                    {mmSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>绑定至当前会话</span>
                  </button>
                </div>

                {mmNotice && (
                  <div className="px-3 py-2 rounded-[8px] border border-[var(--accent-brass)]/30 bg-[var(--accent-brass-soft)] text-xs text-[var(--accent-brass)]">
                    {mmNotice}
                  </div>
                )}
              </form>

              <div className="lg:col-span-3 rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[var(--nh-ink)]">当前会话已接地锚点 ({mmAnchors.length})</h3>
                  <span className="text-[11px] font-mono text-[var(--nh-ink-subtle)] inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" /> 严格隔离于当前会话
                  </span>
                </div>

                {mmAnchors.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[var(--nh-ink-subtle)]">
                    尚未挂载黑板或课件锚点。在左侧粘贴一段板书并绑定后，回到「语义与阿语实验室」试测「黑板指代 + 形态术语」即可看到跨模态共指消解效果。
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {mmAnchors.map((a) => (
                      <div
                        key={a.id}
                        className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-[var(--nh-surface)] border border-[var(--nh-border)] font-mono text-[var(--nh-signal)]">
                            {a.sourceType}
                          </span>
                          <span className="text-[var(--nh-ink-subtle)]">
                            {new Date(a.capturedAtMs).toLocaleTimeString()}
                          </span>
                        </div>
                        <p
                          dir={hasArabic(a.text) ? 'rtl' : 'ltr'}
                          className={`text-sm text-[var(--nh-ink)] ${hasArabic(a.text) ? 'font-[Amiri,Noto_Naskh_Arabic,serif] text-[17px]' : ''}`}
                        >
                          {a.text}
                        </p>
                        {(a.extractedArabicTerms.length > 0 || a.extractedRoots.length > 0) && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {a.extractedArabicTerms.slice(0, 6).map((t) => (
                              <span key={t} className="px-2 py-0.5 rounded-[5px] text-[11px] bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--hairline-strong)]">
                                术语: {t}
                              </span>
                            ))}
                            {a.extractedRoots.slice(0, 6).map((r) => (
                              <span key={r} className="px-2 py-0.5 rounded-[5px] text-[11px] bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border border-[var(--accent-brass)]/28">
                                词根: {r}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 3: LANGUAGE KNOWLEDGE STORE ==================== */}
          {subTab === 'knowledge' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex-1 min-w-[220px] flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[var(--nh-ink-subtle)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={knQuery}
                      onChange={(e) => {
                        setKnQuery(e.target.value);
                        void loadKnowledge(e.target.value);
                      }}
                      placeholder="检索阿语词根、约旦方言（如 هسا / بدي / التعدية / 形态学）…"
                      className="w-full h-9 pl-9 pr-3 rounded-lg border border-[var(--nh-border-strong)] bg-[var(--nh-surface-muted)] text-xs text-[var(--nh-ink)] outline-none focus:border-[var(--nh-signal)]"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setProposeOpen((v) => !v)}
                  className="h-9 px-3.5 rounded-[8px] bg-[var(--accent-brass)] text-[var(--i2-on-brand)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 transition-opacity"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>提审新词条 / 翻译纠错</span>
                </button>
              </div>

              {proposeOpen && (
                <form
                  onSubmit={handleProposeKnowledge}
                  className="rounded-2xl border border-[var(--nh-signal-border)] bg-[var(--nh-surface)] p-4 space-y-3"
                >
                  <div className="text-xs font-semibold text-[var(--nh-ink)]">
                    提交词条至人工审核暂存区（系统自动执行去重与冲突检测，绝不将未审核内容直接写入生产事实）
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <input
                      type="text"
                      value={propSource}
                      onChange={(e) => setPropSource(e.target.value)}
                      placeholder="源词条（如 بالزبط）"
                      className="h-9 px-3 rounded-lg border border-[var(--nh-border-strong)] bg-[var(--nh-surface-muted)] text-xs text-[var(--nh-ink)] outline-none"
                    />
                    <input
                      type="text"
                      value={propTarget}
                      onChange={(e) => setPropTarget(e.target.value)}
                      placeholder="目标译法（如 准确地说）"
                      className="h-9 px-3 rounded-lg border border-[var(--nh-border-strong)] bg-[var(--nh-surface-muted)] text-xs text-[var(--nh-ink)] outline-none"
                    />
                    <input
                      type="text"
                      value={propMsa}
                      onChange={(e) => setPropMsa(e.target.value)}
                      placeholder="MSA 标准对应（可选）"
                      className="h-9 px-3 rounded-lg border border-[var(--nh-border-strong)] bg-[var(--nh-surface-muted)] text-xs text-[var(--nh-ink)] outline-none"
                    />
                    <select
                      value={propDialect}
                      onChange={(e) => setPropDialect(e.target.value)}
                      className="h-9 px-3 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-xs text-[var(--nh-ink)] outline-none"
                    >
                      <option value="ar-JO-urban">约旦城市</option>
                      <option value="ar-JO-rural">约旦乡村</option>
                      <option value="ar-PS">巴勒斯坦</option>
                      <option value="ar-MSA">标准阿语 MSA</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--nh-ink-subtle)]">{propNotice}</span>
                    <button
                      type="submit"
                      disabled={propBusy || !propSource.trim() || !propTarget.trim()}
                      className="h-8 px-4 rounded-[7px] bg-[var(--accent-brass)] text-[var(--i2-on-brand)] text-xs font-semibold disabled:opacity-45 cursor-pointer"
                    >
                      {propBusy ? '提交中…' : '提交进入审核队列'}
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {knLoading ? (
                  <div className="col-span-full py-10 text-center text-xs text-[var(--nh-ink-subtle)]">
                    正在检索语言知识库…
                  </div>
                ) : (
                  knRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-3.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div
                            dir={hasArabic(rec.sourceTerm) ? 'rtl' : 'ltr'}
                            className={`font-semibold text-[var(--nh-ink)] ${
                              hasArabic(rec.sourceTerm) ? 'font-[Amiri,Noto_Naskh_Arabic,serif] text-[18px]' : 'text-sm'
                            }`}
                          >
                            {rec.sourceTerm}
                          </div>
                          <div className="text-xs text-[var(--nh-signal)] font-medium mt-0.5">{rec.targetTerm}</div>
                        </div>
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[var(--nh-surface-muted)] border border-[var(--nh-border)] text-[var(--nh-ink-muted)] shrink-0">
                          {rec.kind}
                        </span>
                      </div>

                      {rec.msaEquivalent && (
                        <div className="text-xs text-[var(--nh-ink-muted)]">MSA 对照：{rec.msaEquivalent}</div>
                      )}

                      <div className="pt-2 border-t border-[var(--nh-border)] flex flex-wrap items-center justify-between gap-1 text-[10px] text-[var(--nh-ink-subtle)] font-mono">
                        <span>质量 {Math.round(rec.qualityScore * 100)}% · v{rec.version}</span>
                        <span>{rec.license}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 4: ROUTER, OFFLINE BOUNDARY & TELEMETRY ==================== */}
          {subTab === 'telemetry' && (
            <div className="space-y-4">
              {/* KPI Row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-3.5">
                  <div className="text-[11px] text-[var(--nh-ink-subtle)]">内核版本</div>
                  <div className="text-sm font-semibold font-mono text-[var(--nh-ink)] mt-1">
                    {statusData?.version || '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-3.5">
                  <div className="text-[11px] text-[var(--nh-ink-subtle)]">已审核语言知识</div>
                  <div className="text-sm font-semibold text-[var(--nh-ink)] mt-1">
                    {statusData?.knowledgeStats.approvedRecords ?? 0} 条（快照 v{statusData?.knowledgeStats.latestSnapshotVersion ?? 1}）
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-3.5">
                  <div className="text-[11px] text-[var(--nh-ink-subtle)]">隐私与音频保留</div>
                  <div className="text-sm font-semibold text-[var(--accent-brass)] mt-1 inline-flex items-center gap-1">
                    <ShieldCheck className="w-4 h-4" /> 内存即清 · 001/002 隔离
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-3.5 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-[var(--nh-ink-subtle)]">服务端内存 RSS</div>
                    <div className="text-sm font-semibold font-mono text-[var(--nh-ink)] mt-1">
                      {statusData?.telemetry.memoryRssMb ?? 0} MB
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadStatus()}
                    disabled={statusLoading}
                    aria-label="刷新状态"
                    className="w-8 h-8 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] flex items-center justify-center text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${statusLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Offline / Weak-Network / Online Capability Matrix */}
              <section className="rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs sm:text-[13px] font-semibold text-[var(--nh-ink)] inline-flex items-center gap-1.5">
                    <Globe className="w-4 h-4 text-[var(--nh-signal)]" />
                    服务器实测能力边界矩阵（绝不把联网功能标成离线）
                  </h3>
                  <span className="text-[11px] font-mono text-[var(--nh-ink-subtle)]">
                    探测时间：{statusData ? new Date(statusData.localCapabilities.probedAtIso).toLocaleTimeString() : '—'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {(statusData?.localCapabilities.capabilities || []).map((cap) => {
                    const badge = CONNECTIVITY_BADGE[cap.tier] || CONNECTIVITY_BADGE.online_enhanced;
                    return (
                      <div
                        key={cap.capability}
                        className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] p-3 flex items-start justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="text-xs font-semibold text-[var(--nh-ink)]">{cap.capability}</div>
                          <div className="text-[11px] text-[var(--nh-ink-muted)]">{cap.runtime}</div>
                          <div className="text-[10px] text-[var(--nh-ink-subtle)]">{cap.evidence}</div>
                        </div>
                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span
                            className={`text-[10px] font-semibold ${
                              cap.availableNow ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-archive)]'
                            }`}
                          >
                            {cap.availableNow ? '● 当前可用' : '○ 未启用'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Adaptive Model Router Registry & Commercial License Gate */}
              <section className="rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 sm:p-5 space-y-3">
                <h3 className="text-xs sm:text-[13px] font-semibold text-[var(--nh-ink)] inline-flex items-center gap-1.5">
                  <Database className="w-4 h-4 text-[var(--nh-signal)]" />
                  自适应模型路由注册表与商用许可证门控
                </h3>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[var(--nh-border)] text-[11px] text-[var(--nh-ink-subtle)]">
                        <th className="py-2 pr-3 font-medium">模型适配器</th>
                        <th className="py-2 px-3 font-medium">运行边界</th>
                        <th className="py-2 px-3 font-medium">许可证门控</th>
                        <th className="py-2 px-3 font-medium">健康状态</th>
                        <th className="py-2 pl-3 font-medium text-right">调用 / P95 延迟</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--nh-border)]">
                      {(statusData?.routerRegistry.models || []).map((m, idx) => (
                        <tr key={m.descriptor.id}>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-[var(--nh-ink)]">
                              ONE 语言引擎节点 #{idx + 1}
                            </div>
                            <div className="text-[10px] font-mono text-[var(--nh-ink-subtle)]">
                              one-uli-node-{idx + 1}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                                CONNECTIVITY_BADGE[m.descriptor.connectivityTier]?.cls || ''
                              }`}
                            >
                              {CONNECTIVITY_BADGE[m.descriptor.connectivityTier]?.label || m.descriptor.connectivityTier}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`px-2 py-0.5 rounded-[4px] text-[10px] font-mono border ${
                                m.descriptor.license.commercialAllowed
                                  ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border-[var(--accent-brass)]/28'
                                  : 'bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)] border-[var(--accent-vermilion)]/30'
                              }`}
                            >
                              {m.descriptor.license.spdxId}
                              {m.descriptor.license.commercialAllowed ? ' · 允许商用' : ' · 生产已硬屏蔽'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`text-[11px] font-medium ${
                                m.available ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-archive)]'
                              }`}
                            >
                              {m.available ? '在线就绪' : '离线/未配置'}
                            </span>
                          </td>
                          <td className="py-2.5 pl-3 text-right font-mono text-[11px] text-[var(--nh-ink-muted)]">
                            {m.totalCalls} 次 · {m.latencyPercentiles.count > 0 ? `${m.latencyPercentiles.p95Ms}ms` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
