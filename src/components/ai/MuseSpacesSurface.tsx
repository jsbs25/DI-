import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Cloud,
  Code2,
  Copy,
  Download,
  Laptop,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  Pin,
  Play,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { readAIStream } from '../../utils/aiStream.ts';
import { aiMemoryTokenHeaders, getAiProfileKey } from '../../utils/aiProfile.ts';
import {
  extractHtmlArtifactFromReply,
  type MuseMode,
  type MusePersonalSpace,
} from '../../utils/museThreads.ts';
import { generateMuseSpaceBackend, writeWorkspaceFile } from './agentWorkspaceApi.ts';

interface MuseSpacesSurfaceProps {
  isZh: boolean;
  spaces: MusePersonalSpace[];
  activeSpaceId: string | null;
  draftIdeaPrompt?: string;
  onConsumeDraftIdea?: () => void;
  onSelectSpace: (spaceId: string | null) => void;
  onSaveSpace: (space: MusePersonalSpace) => void;
  onTogglePinSpace: (spaceId: string) => void;
  onDeleteSpace: (spaceId: string) => void;
  onLaunchRoutine: (space: MusePersonalSpace) => void;
  onOpenInComputer?: (code: string, codeLang: string) => void;
}

const STARTER_PROMPTS = [
  {
    zh: '每日阿语 / 英语背词打卡与复习统计空间（带词卡翻转与本地保存）',
    en: 'Daily flashcard study & spaced review board with card flip and local persistence',
  },
  {
    zh: '旅行行程与预算规划器（按天数安排景点、交通与花销汇总）',
    en: 'Trip itinerary & budget planner organized by day with live expense totals',
  },
  {
    zh: '极简灵感便签与白板（支持标签筛选、置顶与一键导出 Markdown）',
    en: 'Minimal idea scratchpad with tags, pinning, and 1-click Markdown export',
  },
];

export const MuseSpacesSurface: React.FC<MuseSpacesSurfaceProps> = ({
  isZh,
  spaces,
  activeSpaceId,
  draftIdeaPrompt,
  onConsumeDraftIdea,
  onSelectSpace,
  onSaveSpace,
  onTogglePinSpace,
  onDeleteSpace,
  onLaunchRoutine,
  onOpenInComputer,
}) => {
  const [builderPrompt, setBuilderPrompt] = useState('');
  const [builderTitle, setBuilderTitle] = useState('');
  const [building, setBuilding] = useState(false);
  const [streamChars, setStreamChars] = useState(0);
  const [buildError, setBuildError] = useState<string | null>(null);

  // Active space viewer controls
  const [refinePrompt, setRefinePrompt] = useState('');
  const [refining, setRefining] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [editableHtml, setEditableHtml] = useState('');
  const [sourceDirty, setSourceDirty] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  // 真全屏（2026-12-04）：优先浏览器 Fullscreen API；不可用/被拒时回落 CSS 覆盖层
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) setFullscreen(false);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    if (fullscreen) {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {}
      }
      setFullscreen(false);
      return;
    }
    const el = viewportRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
        setFullscreen(true);
        return;
      } catch {}
    }
    // API 不可用（如 iOS Safari 对普通元素限制）：回落 CSS 覆盖层
    setFullscreen(true);
  };
  const [copied, setCopied] = useState(false);
  const [cloudSyncedId, setCloudSyncedId] = useState<string | null>(null);

  const activeSpace = activeSpaceId ? spaces.find((s) => s.id === activeSpaceId) || null : null;

  useEffect(() => {
    if (activeSpace?.html) {
      setEditableHtml(activeSpace.html);
      setSourceDirty(false);
    }
  }, [activeSpace?.id, activeSpace?.updatedAt, activeSpace?.html]);

  useEffect(() => {
    if (draftIdeaPrompt && draftIdeaPrompt.trim()) {
      setBuilderPrompt(draftIdeaPrompt.trim());
      onSelectSpace(null);
      onConsumeDraftIdea?.();
    }
  }, [draftIdeaPrompt, onConsumeDraftIdea, onSelectSpace]);

  const syncSpaceToCloudVm = async (space: MusePersonalSpace) => {
    if (!space.html) return;
    const safeSlug = space.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'custom_space';
    const res = await writeWorkspaceFile(`muse-spaces/${safeSlug}.html`, space.html);
    if (res.ok) {
      setCloudSyncedId(space.id);
    }
  };

  const generateHtmlMiniApp = async (instruction: string, previousHtml?: string): Promise<string> => {
    setStreamChars(0);
    const systemDirective = previousHtml
      ? isZh
        ? `请根据以下修改要求，直接改造这份单文件可交互 HTML 微应用，并返回完整的单个 \`\`\`html 代码块（不要省略任何代码，保留已有有效功能，所有样式与脚本内联，数据用 localStorage 持久化，视觉风格保持干净克制的现代暖白质感）：\n\n修改要求：${instruction}\n\n当前 HTML：\n\`\`\`html\n${previousHtml.slice(0, 14000)}\n\`\`\``
        : `Update this self-contained interactive HTML mini-app according to the request and return a complete single \`\`\`html code block with all CSS/JS inline and localStorage persistence:\n\nChange request: ${instruction}\n\nCurrent HTML:\n\`\`\`html\n${previousHtml.slice(0, 14000)}\n\`\`\``
      : isZh
        ? `请为我现场制作一个完整、精致、可直接交互使用的单文件 HTML 微应用（Muse Space）。要求：\n1. 只输出一个完整的 \`\`\`html 代码块（<!doctype html>...</html>），全部 CSS 与 JS 内联，不依赖外部 CDN。\n2. 视觉风格保持极简高级的暖白纸面与深墨对比（#faf9f7 背景、#ffffff 卡片、#171717 主墨色、圆角 16–20px、清晰的留白与数字等宽字体）。\n3. 所有交互功能真实可用，并自动用 localStorage 持久化用户数据。\n\n用户需求：${instruction}`
        : `Build a complete, polished, self-contained single-file interactive HTML mini-app (Muse Space). Output one complete \`\`\`html code block (<!doctype html>...</html>) with all CSS/JS inline, zero external CDN dependencies, serene warm-white & deep-ink visual polish, and localStorage persistence.\n\nUser request: ${instruction}`;

    const res = await fetch('/api/one-ai/chat', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
      body: JSON.stringify({
        message: systemDirective,
        mode: 'code' as MuseMode,
        profileKey: getAiProfileKey(),
        lang: isZh ? 'zh' : 'en',
        history: [],
      }),
    });

    let streamed = '';
    const result = await readAIStream(res, (delta) => {
      streamed += delta;
      setStreamChars(streamed.length);
    });
    const fullText = result.reply || streamed;
    const html = extractHtmlArtifactFromReply(fullText);
    if (!html) {
      throw new Error(
        isZh
          ? '这次回复没有生成完整的 HTML 微应用代码块，请换一种更具体的描述再试一次。'
          : 'Could not extract a complete HTML mini-app from the response — please try a more specific description.'
      );
    }
    return html;
  };

  const handleBuildNewSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = builderPrompt.trim();
    if (!prompt || building) return;
    setBuilding(true);
    setBuildError(null);
    try {
      let nextSpace: MusePersonalSpace | null = null;
      const backendRes = await generateMuseSpaceBackend({
        prompt,
        title: builderTitle.trim() || undefined,
        lang: isZh ? 'zh' : 'en',
      });
      if (backendRes.ok && backendRes.data?.space?.html) {
        const sp = backendRes.data.space;
        nextSpace = {
          id: sp.id,
          title: sp.title,
          subtitle: sp.subtitle || (prompt.slice(0, 36) + (prompt.length > 36 ? '…' : '')),
          prompt: sp.prompt || prompt,
          mode: sp.mode || 'code',
          kind: 'app',
          html: sp.html,
          pinned: sp.pinned ?? true,
          updatedAt: sp.updatedAt || Date.now(),
          builtIn: false,
        };
      } else if (backendRes.status === 401 || backendRes.status === 403 || backendRes.status === 404) {
        // Unauthenticated fallback via unified chat stream
        const html = await generateHtmlMiniApp(prompt);
        const title =
          builderTitle.trim() ||
          prompt.replace(/^(帮我|请|为我|做|做一个|制作一个|生成一个)\s*/i, '').slice(0, 18) ||
          (isZh ? '我的专属空间' : 'Custom Space');
        nextSpace = {
          id: `space_${Date.now().toString(36)}`,
          title,
          subtitle: prompt.slice(0, 36) + (prompt.length > 36 ? '…' : ''),
          prompt,
          mode: 'code',
          kind: 'app',
          html,
          pinned: true,
          updatedAt: Date.now(),
          builtIn: false,
        };
      } else {
        throw new Error(backendRes.error || (isZh ? '服务端生成微应用失败，请重试。' : 'Failed to build Space.'));
      }

      onSaveSpace(nextSpace);
      void syncSpaceToCloudVm(nextSpace);
      onSelectSpace(nextSpace.id);
      setBuilderTitle('');
      setBuilderPrompt('');
      setShowSource(false);
    } catch (err: any) {
      setBuildError(err?.message || (isZh ? '生成专属空间失败，请重试。' : 'Failed to build Space.'));
    } finally {
      setBuilding(false);
      setStreamChars(0);
    }
  };

  const handleRefineSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSpace?.html || !refinePrompt.trim() || refining) return;
    setRefining(true);
    setBuildError(null);
    try {
      let updatedHtml: string | null = null;
      const backendRes = await generateMuseSpaceBackend({
        prompt: refinePrompt.trim(),
        title: activeSpace.title,
        spaceId: activeSpace.id,
        previousHtml: activeSpace.html,
        lang: isZh ? 'zh' : 'en',
      });
      if (backendRes.ok && backendRes.data?.space?.html) {
        updatedHtml = backendRes.data.space.html;
      } else if (backendRes.status === 401 || backendRes.status === 403 || backendRes.status === 404) {
        updatedHtml = await generateHtmlMiniApp(refinePrompt.trim(), activeSpace.html);
      } else {
        throw new Error(backendRes.error || (isZh ? '更新空间失败，请重试。' : 'Failed to update Space.'));
      }

      const updated: MusePersonalSpace = {
        ...activeSpace,
        html: updatedHtml!,
        updatedAt: Date.now(),
      };
      onSaveSpace(updated);
      void syncSpaceToCloudVm(updated);
      setRefinePrompt('');
    } catch (err: any) {
      setBuildError(err?.message || (isZh ? '更新空间失败，请重试。' : 'Failed to update Space.'));
    } finally {
      setRefining(false);
      setStreamChars(0);
    }
  };

  const handleApplyEditedSource = () => {
    if (!activeSpace || !editableHtml.trim()) return;
    const updated: MusePersonalSpace = {
      ...activeSpace,
      html: editableHtml,
      updatedAt: Date.now(),
    };
    onSaveSpace(updated);
    void syncSpaceToCloudVm(updated);
    setSourceDirty(false);
    setShowSource(false);
  };

  const handleDownloadSpace = (space: MusePersonalSpace) => {
    if (!space.html) return;
    try {
      const blob = new Blob([space.html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${space.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'muse-space'}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {}
  };

  // Active Live Mini-App Viewport
  if (activeSpace && activeSpace.html) {
    return (
      <div
        ref={viewportRef}
        className={`one-ai-surface one-ai-space-view flex min-h-0 flex-1 flex-col bg-[var(--i2-bg)] ${
          fullscreen && !document.fullscreenElement ? 'fixed inset-0 z-[95]' : ''
        }`}
      >
        {/* Top Control Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--i2-border)] px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) {
                  void document.exitFullscreen().catch(() => {});
                }
                setFullscreen(false);
                onSelectSpace(null);
                setShowSource(false);
              }}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{isZh ? '全部空间' : 'All Spaces'}</span>
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[14.5px] font-semibold text-[var(--i2-text)]">
                  {activeSpace.title}
                </span>
                {cloudSyncedId === activeSpace.id && (
                  <span className="hidden items-center gap-1 text-[11px] text-emerald-600 sm:inline-flex">
                    <Cloud className="h-3 w-3" />
                    <span>{isZh ? '已同步云端工作区' : 'Cloud synced'}</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onTogglePinSpace(activeSpace.id)}
              className={`inline-flex h-8 items-center gap-1 rounded-xl border px-2.5 text-[12px] font-medium cursor-pointer ${
                activeSpace.pinned
                  ? 'border-[var(--i2-brand)]/40 bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]'
                  : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              <span>{activeSpace.pinned ? (isZh ? '已固定' : 'Pinned') : isZh ? '固定侧栏' : 'Pin'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSource((v) => !v)}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              {showSource ? <Play className="h-3.5 w-3.5" /> : <Code2 className="h-3.5 w-3.5" />}
              <span>{showSource ? (isZh ? '返回运行' : 'Live View') : isZh ? '编辑源码' : 'Edit Code'}</span>
            </button>

            {showSource && sourceDirty && (
              <button
                type="button"
                onClick={handleApplyEditedSource}
                className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--i2-brand)] px-3 text-[12px] font-medium text-white cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{isZh ? '保存并运行' : 'Apply & Run'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleDownloadSpace(activeSpace)}
              title={isZh ? '下载独立 HTML 微应用' : 'Download standalone HTML'}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{isZh ? '下载' : 'Export'}</span>
            </button>

            {onOpenInComputer && (
              <button
                type="button"
                onClick={() => onOpenInComputer(activeSpace.html!, 'html')}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                <Laptop className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{isZh ? '小电脑' : 'Canvas'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                try {
                  void navigator.clipboard.writeText(activeSpace.html || '');
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                } catch {}
              }}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{copied ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={fullscreen ? (isZh ? '退出全屏' : 'Exit fullscreen') : isZh ? '全屏运行' : 'Fullscreen'}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Sandboxed Live Mini-App Canvas OR Live Editable Source Editor */}
        <div className="min-h-0 flex-1 overflow-hidden bg-white">
          {showSource ? (
            <textarea
              value={editableHtml}
              onChange={(e) => {
                setEditableHtml(e.target.value);
                setSourceDirty(true);
              }}
              spellCheck={false}
              className="h-full w-full resize-none bg-[#17191C] p-5 font-mono text-[12.5px] leading-6 text-[#F1F2F3] outline-none"
            />
          ) : (
            <iframe
              key={`${activeSpace.id}_${activeSpace.updatedAt || 0}`}
              title={activeSpace.title}
              srcDoc={activeSpace.html}
              sandbox="allow-scripts allow-forms"
              className="h-full w-full border-0 bg-[#faf9f7]"
            />
          )}
        </div>

        {/* Live Iterative Refinement Bar ("Design the Muse App" in real time) */}
        <form
          onSubmit={(e) => void handleRefineSpace(e)}
          className="shrink-0 border-t border-[var(--i2-border)] bg-[var(--i2-bg)] px-4 py-3 sm:px-6"
        >
          {buildError && <div className="mb-2 text-[12px] text-rose-600">{buildError}</div>}
          <div className="mx-auto flex max-w-[780px] items-center gap-2">
            <Wand2 className="h-4 w-4 shrink-0 text-[var(--i2-brand)]" />
            <input
              type="text"
              value={refinePrompt}
              onChange={(e) => setRefinePrompt(e.target.value)}
              placeholder={
                isZh
                  ? '一句话继续改造这个空间，例如：加上数据导出按钮、增加搜索筛选或切换深色主题…'
                  : 'Ask ONE AI to refine this Space live, e.g. add CSV export or dark mode…'
              }
              className="h-9 flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-[13px] text-[var(--i2-text)] outline-none focus:border-[var(--i2-border-strong)]"
            />
            <button
              type="submit"
              disabled={!refinePrompt.trim() || refining}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-3.5 text-[12.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
            >
              {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              <span>
                {refining
                  ? isZh
                    ? `改造中${streamChars > 0 ? ` (${streamChars}字)` : '…'}`
                    : `Updating${streamChars > 0 ? ` (${streamChars})` : '…'}`
                  : isZh
                    ? '实时改造'
                    : 'Update'}
              </span>
            </button>
          </div>
        </form>
      </div>
    );
  }

  // Spaces Gallery + On-Demand Space Generator
  return (
    <div className="one-ai-surface one-ai-spaces-surface min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-6 sm:px-8">
      <div className="mx-auto w-full max-w-[920px] space-y-8">
        <header className="border-b border-[var(--i2-border)] pb-5">
          <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--i2-text-tertiary)]">
            <LayoutGrid className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
            <span>{isZh ? '生成式微应用 · Muse Spaces' : 'Generative Mini-Apps · Spaces'}</span>
          </div>
          <h1 className="mt-1.5 text-[24px] font-semibold tracking-tight text-[var(--i2-text)]">
            {isZh ? '专属空间 · Spaces' : 'Personal Spaces'}
          </h1>
          <p className="mt-1 text-[13.5px] text-[var(--i2-text-secondary)]">
            {isZh
              ? '一句话现场生成你专属的可交互微应用，自动保存并同步到云端工作区，支持全屏运行、源码直编、独立下载与一句话迭代改造。'
              : 'Describe any personal mini-app — ONE AI builds it live, runs it in a sandbox, syncs to your cloud workspace, and lets you refine it anytime.'}
          </p>
        </header>

        {/* On-Demand Generative UI Space Builder */}
        <form
          onSubmit={(e) => void handleBuildNewSpace(e)}
          className="space-y-3 rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface)] p-5 shadow-[var(--i2-shadow-xs)]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="text-[14px] font-semibold text-[var(--i2-text)]">
              {isZh ? '一句话生成新的专属空间' : 'Design a New Space on Demand'}
            </div>
            <span className="font-mono text-[11.5px] text-[var(--i2-text-tertiary)] tabular-nums">
              {building && streamChars > 0
                ? isZh ? `正在实时写入代码 · ${streamChars} 字符` : `Streaming code · ${streamChars} chars`
                : isZh ? '沙箱安全隔离运行' : 'Sandboxed live execution'}
            </span>
          </div>

          <input
            type="text"
            value={builderTitle}
            onChange={(e) => setBuilderTitle(e.target.value)}
            placeholder={isZh ? '空间名称（可选），如：阿语背词打卡台 / 约旦行程规划' : 'Space title (optional)'}
            className="h-9 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[13px] text-[var(--i2-text)] outline-none focus:border-[var(--i2-border-strong)]"
          />

          <textarea
            rows={3}
            value={builderPrompt}
            onChange={(e) => setBuilderPrompt(e.target.value)}
            placeholder={
              isZh
                ? '描述你想让 ONE AI 现场做成的微应用，例如：帮我做一个极简的每日习惯打卡和阅读页数统计面板，带图表与本地保存…'
                : 'Describe the interactive tracker, planner, or custom workspace you want ONE AI to build…'
            }
            className="w-full resize-none rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-[13px] text-[var(--i2-text)] outline-none focus:border-[var(--i2-border-strong)]"
          />

          {buildError && <div className="text-[12px] text-rose-600">{buildError}</div>}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap gap-1.5">
              {STARTER_PROMPTS.map((sp, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setBuilderPrompt(isZh ? sp.zh : sp.en)}
                  className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1 text-[11.5px] text-[var(--i2-text-secondary)] hover:border-[var(--i2-border-strong)] hover:text-[var(--i2-text)] cursor-pointer"
                >
                  {(isZh ? sp.zh : sp.en).slice(0, 16)}…
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={!builderPrompt.trim() || building}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-4 text-[13px] font-medium text-white disabled:opacity-40 cursor-pointer"
            >
              {building ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
              <span>
                {building
                  ? isZh
                    ? `正在构建空间${streamChars > 0 ? ` (${streamChars}字)` : '…'}`
                    : `Building${streamChars > 0 ? ` (${streamChars})` : '…'}`
                  : isZh
                    ? '立即生成并打开'
                    : 'Generate Space'}
              </span>
            </button>
          </div>
        </form>

        {/* Saved & Starter Spaces Grid */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-[var(--i2-text)]">
              {isZh ? `我的空间库 (${spaces.length})` : `Your Spaces (${spaces.length})`}
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {spaces.map((sp) => {
              const isApp = Boolean(sp.html);
              return (
                <div
                  key={sp.id}
                  className="group flex flex-col justify-between rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4 transition-all hover:border-[var(--i2-border-strong)]"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--i2-brand)]">
                        {isApp
                          ? isZh ? '交互式微应用 · Live App' : 'Live Mini-App'
                          : isZh ? '快捷工作流 · Routine' : 'Quick Routine'}
                      </span>
                      <div className="flex items-center gap-1">
                        {isApp && (
                          <button
                            type="button"
                            onClick={() => handleDownloadSpace(sp)}
                            title={isZh ? '下载 HTML' : 'Download HTML'}
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onTogglePinSpace(sp.id)}
                          title={sp.pinned ? (isZh ? '取消固定' : 'Unpin') : isZh ? '固定到侧栏' : 'Pin to sidebar'}
                          className={`flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--i2-fill-secondary)] cursor-pointer ${
                            sp.pinned ? 'text-[var(--i2-brand)]' : 'text-[var(--i2-text-tertiary)]'
                          }`}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        {!sp.builtIn && (
                          <button
                            type="button"
                            onClick={() => onDeleteSpace(sp.id)}
                            title={isZh ? '删除空间' : 'Delete space'}
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <h3 className="mt-1.5 text-[15px] font-semibold text-[var(--i2-text)]">{sp.title}</h3>
                    <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-[var(--i2-text-secondary)]">
                      {sp.subtitle}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (isApp) {
                          onSelectSpace(sp.id);
                        } else {
                          onLaunchRoutine(sp);
                        }
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-3.5 text-[12px] font-medium text-white hover:opacity-90 cursor-pointer"
                    >
                      <Play className="h-3 w-3" />
                      <span>{isApp ? (isZh ? '打开微应用' : 'Launch Space') : isZh ? '运行工作流' : 'Run Routine'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
