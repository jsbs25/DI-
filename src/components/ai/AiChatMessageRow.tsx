import React, { memo, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Brain,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  FileCode2,
  FileText,
  Globe,
  Image as ImageIcon,
  Maximize2,
  Pencil,
  RefreshCw,
  Sparkles,
  Star,
  Volume2,
  BookmarkPlus,
  GraduationCap,
  X,
} from 'lucide-react';
import type { AIInlineMediaPlayer, AIRecalledMemorySummary, AIResearchSource } from '../../utils/aiStream.ts';
import type { MovieCardItem } from '../../types/index.ts';
import type { MuseSubtaskInfo } from '../../utils/museThreads.ts';
import { TaskTimelineCollapsible, type TimelinePlanItem, type TimelineStep } from './TaskTimeline.tsx';
import { WorkingDots } from './WorkingDots.tsx';
import { AiMessageRenderer } from './AiMessageRenderer.tsx';
import { LiveEmbeddedBrowser } from './LiveEmbeddedBrowser.tsx';
import { ArtifactCanvas, type ArtifactItem } from './ArtifactCanvas.tsx';
import { InlineLiveMediaPlayer } from './InlineLiveMediaPlayer.tsx';
import { Code2, ExternalLink } from 'lucide-react';

export type AiRowCapabilityMode = 'general' | 'deep' | 'research' | 'code' | 'translate' | 'browser';

export interface AiMessageVersion {
  content: string;
  model?: string;
  timestamp: string;
  tokens?: number;
  recalledMemories?: AIRecalledMemorySummary[];
  sources?: AIResearchSource[];
  createdFile?: { name: string; downloadUrl: string; size?: number };
  savedCount?: number;
  movies?: MovieCardItem[];
  mediaPlayer?: AIInlineMediaPlayer;
  images?: string[];
  timeline?: TimelineStep[];
  timelinePlan?: TimelinePlanItem[];
  orchestratorSubtasks?: MuseSubtaskInfo[];
  thinkingMs?: number;
  followUps?: string[];
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  videos?: Array<{ name: string; size?: number; previewUrl?: string }>;
  files?: Array<{ name: string; size: number }>;
  model?: string;
  mode?: AiRowCapabilityMode;
  timestamp: string;
  tokens?: number;
  recalledMemories?: AIRecalledMemorySummary[];
  sources?: AIResearchSource[];
  createdFile?: { name: string; downloadUrl: string; size?: number };
  savedCount?: number;
  movies?: MovieCardItem[];
  mediaPlayer?: AIInlineMediaPlayer;
  timeline?: TimelineStep[];
  timelinePlan?: TimelinePlanItem[];
  orchestratorSubtasks?: MuseSubtaskInfo[];
  /** Multi-version regeneration history (< 1 / N > switcher) */
  versions?: AiMessageVersion[];
  activeVersionIndex?: number;
  /** Measured thinking duration in milliseconds before answer started streaming */
  thinkingMs?: number;
  /** Contextual follow-up prompt chips shown below the latest completed answer */
  followUps?: string[];
}

/**
 * Rich-chat sanitizer for ONE AI Hub editorial rendering.
 * Strips ONLY internal protocol markers ([[BROWSER_ACTION:...]], [[CREATE_FILE:...]], voice tags)
 * while preserving <think> traces, Markdown headings, bold/italic, tables, lists, LaTeX math,
 * fenced code blocks (including streaming unclosed fences), and [1] grounding citations.
 */
export function sanitizeAiRichReply(raw: string): string {
  if (!raw) return '';
  return String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\[\[(?:EMO|EMOTION):[^\]]*\]\]\s*/gi, '')
    .replace(/\[\[ACTION:[\s\S]*?\]\]\s*/gi, '')
    .replace(/\[\[CREATE_FILE:[^\]]*\]\][\s\S]*?\[\[\/CREATE_FILE\]\]\s*/gi, '')
    .replace(/\[\[CREATE_FILE:[\s\S]*$/i, '')
    .replace(/\[\[(?:EMO|EMOTION)(?::[a-z_-]*)?\]?\]?$/i, '')
    .replace(/\[\[ACTION:[\s\S]*$/i, '')
    .replace(/\[\[[A-Z][A-Z0-9_]*\s*(?::[\s\S]*?)?\]\]\s*/g, '')
    .replace(/\b(?:BROWSER_ACTION|CREATE_FILE|TOOL_CALL)\b\s*[:：]?/g, '')
    .replace(/\[\[[A-Z][\s\S]*$/g, '')
    .replace(/\[\[$/, '')
    .replace(/<\/?\s*(?:no[\s_-]?speech|speech|pause|silence|break|speak|prosody|emphasis|voice|audio|emotion|system|tool|function|end[\s_-]?of[\s_-]?turn|turn)[^>]*>/gi, '')
    .replace(/\{\s*(?:pause|silence|break|no[\s_-]?speech|speech|breath|laugh|sigh)[^}]*\}/gi, '')
    .replace(/\[\s*(?:pause|silence|break|no[\s_-]?speech|speech|breath|laugh|sigh)\s*\]/gi, '')
    .replace(/^\s*(?:no[\s_-]?speech|speech|pause|silence)\s*>\s*/i, '')
    .replace(/\n{4,}/g, '\n\n\n');
}

/**
 * Parses both completed <think>...</think> / <thought>...</thought> blocks and
 * actively streaming unclosed <think>... blocks cleanly.
 */
export function parseThoughtAndAnswerRich(raw: string): {
  thought: string | null;
  isThinkingOpen: boolean;
  answer: string;
} {
  const cleaned = sanitizeAiRichReply(raw);
  const closedMatch = cleaned.match(/<(?:think|thought)>([\s\S]*?)<\/(?:think|thought)>/i);
  if (closedMatch) {
    const thought = closedMatch[1].trim() || null;
    const answer = cleaned.replace(/<(?:think|thought)>[\s\S]*?<\/(?:think|thought)>/gi, '').trim();
    return { thought, isThinkingOpen: false, answer };
  }
  const openMatch = cleaned.match(/<(?:think|thought)>([\s\S]*)$/i);
  if (openMatch) {
    const thought = openMatch[1].trim() || null;
    const answer = cleaned.slice(0, openMatch.index ?? 0).trim();
    return { thought, isThinkingOpen: true, answer };
  }
  return { thought: null, isThinkingOpen: false, answer: cleaned.trim() };
}

/**
 * Generates 2-3 sharp, contextual follow-up prompt suggestions tailored to the
 * actual response content (code, research sources, math, comparison/table, or general).
 */
export function generateContextualFollowUps(
  userPrompt: string,
  assistantReply: string,
  sources: AIResearchSource[] | undefined,
  mode: string | undefined,
  isZh: boolean
): string[] {
  const { answer } = parseThoughtAndAnswerRich(assistantReply);
  if (!answer || answer.length < (isZh ? 18 : 32)) return [];
  // Skip fallback error replies
  if (/(?:没收到回复|没发成功|再试一次|Failed to send|No reply came through)/i.test(answer)) {
    return [];
  }

  const hasCode = /```[\s\S]+?```/.test(answer);
  const hasMath = /\$\$[\s\S]+?\$\$|\\frac\{|\\sqrt\{/.test(answer);
  const hasTable = /\n\|[^\n]+\|\n\|[\s:|-]+\|/.test(answer);
  const hasSources = Array.isArray(sources) && sources.length > 0;
  const promptLower = `${userPrompt} ${answer}`.toLowerCase();

  if (hasCode || mode === 'code') {
    return isZh
      ? [
          '帮我补齐边界条件处理和单元测试',
          '优化这段代码的性能与可读性',
          '逐步拆解这段实现的核心逻辑',
        ]
      : [
          'Add edge-case handling and unit tests',
          'Optimize this code for performance & clarity',
          'Walk through how this implementation works',
        ];
  }

  if (hasSources || mode === 'research') {
    return isZh
      ? [
          '把这些来源的核心观点整理成对比表',
          '这里面有哪些潜在风险或反方观点？',
          '提炼 3 条最值得立刻执行的结论',
        ]
      : [
          'Compare the key findings in a clean table',
          'What are the counterarguments or blind spots?',
          'Distill 3 concrete next actions from this',
        ];
  }

  if (hasMath) {
    return isZh
      ? [
          '用更直观的通俗例子再解释一遍',
          '带入一组具体数值演示完整计算步骤',
          '列出最容易踩坑的常见误区',
        ]
      : [
          'Explain this with an intuitive real-world example',
          'Walk through a concrete numerical example',
          'What are the most common mistakes here?',
        ];
  }

  if (hasTable || /对比|比较|区别|选型|versus|\bvs\b/i.test(promptLower)) {
    return isZh
      ? [
          '结合实际落地成本，直接给我最终推荐',
          '如果预算或时间有限，最优折中方案是什么？',
          '给我一份分阶段执行清单',
        ]
      : [
          'Give me a direct final recommendation with trade-offs',
          'What is the best pragmatic option on a tight timeline?',
          'Turn this into a step-by-step action checklist',
        ];
  }

  if (mode === 'translate' || /翻译|润色|改写|translate|polish/i.test(promptLower)) {
    return isZh
      ? [
          '提供更正式商务与更自然口语两个版本',
          '解释其中关键用词的细微语气差别',
          '再精简压缩 30%，更有冲击力',
        ]
      : [
          'Provide both an executive and a casual version',
          'Explain the subtle tone choices in key phrases',
          'Make it 30% tighter and punchier',
        ];
  }

  return isZh
    ? [
        '用一句话总结最核心的结论',
        '给我一套可以直接落地的具体步骤',
        '有哪些我可能忽略的关键细节或风险？',
      ]
    : [
        'Summarize the core takeaway in one sentence',
        'Give me a concrete step-by-step action plan',
        'What key nuances or risks might I be overlooking?',
      ];
}

function extractInlineArtifacts(text: string): ArtifactItem[] {
  const out: ArtifactItem[] = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = fenceRe.exec(text)) !== null) {
    const langTag = (m[1] || 'text').toLowerCase();
    const content = (m[2] || '').trim();
    if (content.length < 40) continue;
    idx += 1;
    const kind: ArtifactItem['kind'] =
      langTag === 'html' || langTag === 'htm'
        ? 'html'
        : langTag === 'svg'
          ? 'svg'
          : langTag === 'md' || langTag === 'markdown'
            ? 'markdown'
            : 'code';
    out.push({
      id: `inline-art-${idx}`,
      title: kind === 'html' ? 'Interactive HTML' : kind === 'svg' ? 'SVG Visual' : `${langTag.toUpperCase()} Snippet #${idx}`,
      kind,
      language: langTag || 'text',
      content,
    });
  }
  return out;
}

function getSourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url.slice(0, 28);
  }
}

function formatDurationSec(ms: number): string {
  const sec = Math.max(0.1, ms / 1000);
  return sec < 10 ? sec.toFixed(1) : String(Math.round(sec));
}

export interface AiChatMessageRowProps {
  msg: AiChatMessage;
  isZh: boolean;
  isStreaming: boolean;
  isLoading: boolean;
  isLatestAssistant: boolean;
  copiedId: string | null;
  liveActionText: string;
  streamingThinkingSec: number;
  resolveAssetUrl: (src: string) => string;
  onCopy: (id: string, text: string) => void;
  onSpeak: (text: string) => void;
  onRetry: (assistantMsgId: string) => void;
  onSwitchVersion: (assistantMsgId: string, nextIndex: number) => void;
  onEditUserMessage: (userMsgId: string, nextText: string) => void;
  onSelectFollowUp: (prompt: string) => void;
  onSaveCodeToComputer: (code: string, codeLang: string) => void;
  onPinAsSpace: (code: string, codeLang: string) => void;
  onOpenUrl: (url: string) => void;
  onOpenCreatedFile: (fileName: string) => void;
  onInspectTrace: () => void;
  onSaveToFlashcard?: (id: string, text: string) => void;
  savedFlashcardId?: string | null;
  onOpenLanguageCenter?: () => void;
}

export const AiChatMessageRow: React.FC<AiChatMessageRowProps> = memo(({
  msg,
  isZh,
  isStreaming,
  isLoading,
  isLatestAssistant,
  copiedId,
  liveActionText,
  streamingThinkingSec,
  resolveAssetUrl,
  onCopy,
  onSpeak,
  onRetry,
  onSwitchVersion,
  onEditUserMessage,
  onSelectFollowUp,
  onSaveCodeToComputer,
  onPinAsSpace,
  onOpenUrl,
  onOpenCreatedFile,
  onInspectTrace,
  onSaveToFlashcard,
  savedFlashcardId,
  onOpenLanguageCenter,
}) => {
  const [thoughtExpanded, setThoughtExpanded] = useState(false);
  const [orchExpanded, setOrchExpanded] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [inlineBrowserExpanded, setInlineBrowserExpanded] = useState(isLatestAssistant);
  const [inlineBrowserUrl, setInlineBrowserUrl] = useState('');
  const [artifactDrawerOpen, setArtifactDrawerOpen] = useState(false);
  const [activeArtifactId, setActiveArtifactId] = useState('');
  const [savedCanvasArtifacts, setSavedCanvasArtifacts] = useState<ArtifactItem[]>([]);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});
  const [editDraft, setEditDraft] = useState(msg.content);
  const editRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!lightboxSrc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxSrc(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxSrc]);

  useEffect(() => {
    if (isEditing) {
      setEditDraft(msg.content);
      window.requestAnimationFrame(() => {
        const el = editRef.current;
        if (el) {
          el.focus();
          el.style.height = 'auto';
          el.style.height = `${Math.min(260, Math.max(52, el.scrollHeight))}px`;
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    }
  }, [isEditing, msg.content]);

  /* ── USER MESSAGE ROW (Clean Right-Aligned Capsule + Inline Edit & Resend) ── */
  if (msg.role === 'user') {
    const submitEdit = () => {
      const trimmed = editDraft.trim();
      if (!trimmed || isLoading) return;
      setIsEditing(false);
      if (trimmed !== msg.content.trim()) {
        onEditUserMessage(msg.id, trimmed);
      }
    };

    return (
      <div className="one-ai-message-user group flex flex-col items-end">
        {isEditing ? (
          <div className="w-full max-w-[92%] rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface)] p-3 shadow-[var(--i2-shadow-sm)]">
            <textarea
              ref={editRef}
              value={editDraft}
              onChange={(e) => {
                setEditDraft(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(260, Math.max(52, e.target.scrollHeight))}px`;
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  submitEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setIsEditing(false);
                }
              }}
              className="w-full resize-none bg-transparent text-[15px] leading-[1.65] text-[var(--i2-text)] outline-none"
              placeholder={isZh ? '修改问题并重新生成回复…' : 'Edit message and regenerate…'}
            />
            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--i2-border)]/70 pt-2">
              <span className="text-[11px] text-[var(--i2-text-tertiary)]">
                {isZh ? '⌘/Ctrl + Enter 发送' : '⌘/Ctrl + Enter to send'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                >
                  <X className="h-3 w-3" />
                  <span>{isZh ? '取消' : 'Cancel'}</span>
                </button>
                <button
                  type="button"
                  disabled={!editDraft.trim() || isLoading}
                  onClick={submitEdit}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--i2-gray-900)] px-3 py-1 text-[12px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  <Check className="h-3 w-3" />
                  <span>{isZh ? '保存并重发' : 'Save & Send'}</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="one-ai-user-bubble max-w-[82%] rounded-[22px] rounded-br-[6px] border border-[#E9E9E9] bg-[#F2F2F2] px-4 py-2.5 text-[15px] leading-[1.65] text-[#181818]">
              {Array.isArray(msg.images) && msg.images.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {msg.images.map((src, i) => (
                    <img
                      key={i}
                      src={src}
                      alt="attachment"
                      className="max-h-40 rounded-xl object-cover"
                    />
                  ))}
                </div>
              )}
              {Array.isArray(msg.videos) && msg.videos.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {msg.videos.map((v, i) =>
                    v.previewUrl ? (
                      <video
                        key={i}
                        src={v.previewUrl}
                        controls
                        className="max-h-44 max-w-[260px] rounded-xl bg-black"
                      />
                    ) : (
                      <div key={i} className="inline-flex items-center gap-1.5 rounded-lg bg-black/5 px-2.5 py-1 text-[12px] text-[#374151]">
                        <span className="truncate font-mono">{v.name}</span>
                      </div>
                    )
                  )}
                </div>
              )}
              {Array.isArray(msg.files) && msg.files.length > 0 && (
                <div className="mb-2 space-y-1">
                  {msg.files.map((f, i) => (
                    <div key={i} className="flex items-center gap-1.5 text-[12px] text-[#626262]">
                      <FileText className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      <span className="truncate font-mono">{f.name}</span>
                      <span className="shrink-0 font-mono text-[11px] opacity-60 tabular-nums">
                        {Math.max(1, Math.round(f.size / 1024))}KB
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="whitespace-pre-wrap break-words">{msg.content}</div>
            </div>

            {/* Subtle hover actions for user message: Copy & Inline Edit */}
            <div className="one-ai-message-actions mt-1 flex items-center gap-2.5 pr-1 text-[11px] text-[var(--i2-text-tertiary)] opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                onClick={() => onCopy(msg.id, msg.content)}
                className="inline-flex items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer"
              >
                {copiedId === msg.id ? (
                  <Check className="h-3 w-3 text-[var(--i2-brand)]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedId === msg.id ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
              </button>
              {!isLoading && (
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="inline-flex items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer"
                >
                  <Pencil className="h-3 w-3" />
                  <span>{isZh ? '编辑' : 'Edit'}</span>
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  /* ── ASSISTANT MESSAGE ROW (ChatGPT / Claude / Gemini Editorial Layout) ── */
  const versions = Array.isArray(msg.versions) && msg.versions.length > 0 ? msg.versions : null;
  const activeVersionIdx = versions
    ? Math.min(Math.max(0, msg.activeVersionIndex ?? versions.length - 1), versions.length - 1)
    : 0;
  const activeVersion = versions ? versions[activeVersionIdx] : null;

  const activeContent = activeVersion ? activeVersion.content : msg.content;
  const activeSources = activeVersion ? activeVersion.sources : msg.sources;
  const activeImages = activeVersion ? activeVersion.images : msg.images;
  const activeCreatedFile = activeVersion ? activeVersion.createdFile : msg.createdFile;
  const activeMovies = activeVersion ? activeVersion.movies : msg.movies;
  const activeMediaPlayer = activeVersion ? activeVersion.mediaPlayer : msg.mediaPlayer;
  const activeTimeline = activeVersion ? activeVersion.timeline : msg.timeline;
  const activeTimelinePlan = activeVersion ? activeVersion.timelinePlan : msg.timelinePlan;
  const activeOrchestrator = activeVersion ? activeVersion.orchestratorSubtasks : msg.orchestratorSubtasks;
  const activeThinkingMs = activeVersion ? activeVersion.thinkingMs : msg.thinkingMs;
  const activeFollowUps = activeVersion ? activeVersion.followUps : msg.followUps;

  const { thought, isThinkingOpen, answer } = parseThoughtAndAnswerRich(activeContent);
  const hasAnswer = Boolean(answer.trim());
  const inlineArtifacts = extractInlineArtifacts(answer);
  const hasAssistantBody =
    Boolean(thought) ||
    hasAnswer ||
    (Array.isArray(activeImages) && activeImages.length > 0) ||
    Boolean(activeCreatedFile) ||
    (Array.isArray(activeMovies) && activeMovies.length > 0) ||
    Boolean(activeMediaPlayer) ||
    (Array.isArray(activeSources) && activeSources.length > 0);

  // Actively waiting for first token (show live thinking duration bar)
  if (!hasAssistantBody) {
    if (isStreaming) {
      return (
        <div className="flex flex-col items-start py-1">
          <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]/92 px-3.5 py-2 text-[13px] text-[var(--i2-text-secondary)]">
            <WorkingDots className="text-[var(--i2-brand)]" />
            <span>{liveActionText || (isZh ? '正在深度思考' : 'Thinking')}</span>
            {streamingThinkingSec >= 0.4 && (
              <span className="font-mono text-[11.5px] text-[var(--i2-text-tertiary)] tabular-nums">
                · {streamingThinkingSec.toFixed(1)}s
              </span>
            )}
          </div>
        </div>
      );
    }
    return null;
  }

  const showThinkingBar =
    Boolean(thought) ||
    (isStreaming && isThinkingOpen) ||
    (typeof activeThinkingMs === 'number' && activeThinkingMs >= 900);

  const thinkingLabel =
    isStreaming && (isThinkingOpen || !hasAnswer)
      ? `${isZh ? '正在深度思考' : 'Thinking'}${streamingThinkingSec >= 0.3 ? ` · ${streamingThinkingSec.toFixed(1)}s` : '…'}`
      : typeof activeThinkingMs === 'number' && activeThinkingMs >= 400
        ? isZh
          ? `已深度思考 ${formatDurationSec(activeThinkingMs)} 秒`
          : `Thought for ${formatDurationSec(activeThinkingMs)}s`
        : isZh
          ? '思考过程'
          : 'Reasoning trace';

  const canExpandThought = Boolean(thought);
  const firstSourceUrl = Array.isArray(activeSources) && activeSources.length > 0 ? activeSources[0].url : '';
  const effectiveInlineUrl = inlineBrowserUrl || firstSourceUrl;

  return (
    <div className="one-ai-message-assistant group flex w-full flex-col items-start">
      {/* 1. Collapsible Thinking Duration Bar (ChatGPT / Gemini 2.5 Pro style) */}
      {showThinkingBar && (
        <div className="mb-2.5 w-full overflow-hidden rounded-xl border border-[var(--i2-border)]/80 bg-[var(--i2-surface)]/85">
          <button
            type="button"
            disabled={!canExpandThought}
            onClick={() => canExpandThought && setThoughtExpanded((v) => !v)}
            className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[12.5px] text-[var(--i2-text-secondary)] ${
              canExpandThought ? 'hover:text-[var(--i2-text)] cursor-pointer' : 'cursor-default'
            }`}
          >
            <span className="inline-flex items-center gap-2 font-medium">
              {isStreaming && (isThinkingOpen || !hasAnswer) ? (
                <WorkingDots className="text-[var(--i2-brand)]" />
              ) : (
                <Brain className="h-3.5 w-3.5 text-[var(--i2-brand)]/85" />
              )}
              <span className="tabular-nums">{thinkingLabel}</span>
            </span>
            {canExpandThought && (
              thoughtExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
              )
            )}
          </button>
          {canExpandThought && thoughtExpanded && (
            <div className="max-h-60 overflow-y-auto border-t border-[var(--i2-border)]/70 bg-[var(--i2-bg)]/55 px-3.5 py-2.5 font-mono text-[12px] leading-[1.65] text-[var(--i2-text-secondary)] whitespace-pre-wrap">
              {thought}
            </div>
          )}
        </div>
      )}

      {/* 2. Clean High-Contrast Editorial Reading Surface */}
      <div className="w-full rounded-2xl border border-[var(--i2-border)]/65 bg-[var(--i2-surface)]/92 px-5 py-4 text-[var(--i2-text)] shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        {/* Multi-Agent Orchestrator Subtasks */}
        {Array.isArray(activeOrchestrator) && activeOrchestrator.length > 0 && (() => {
          const doneCount = activeOrchestrator.filter(
            (s) => s.status === 'completed' || s.status === 'done'
          ).length;
          return (
            <div className="mb-3.5 overflow-hidden rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/85">
              <button
                type="button"
                onClick={() => setOrchExpanded((v) => !v)}
                className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[12px] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--i2-text)]">
                  <Cpu className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                  <span>
                    {isZh
                      ? `多智能体并行协作 · ${doneCount}/${activeOrchestrator.length} 项子任务完成`
                      : `Multi-Agent Contemplating · ${doneCount}/${activeOrchestrator.length} subtasks done`}
                  </span>
                </span>
                {orchExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                )}
              </button>
              {orchExpanded && (
                <div className="space-y-1.5 border-t border-[var(--i2-border)] px-3.5 py-2.5">
                  {activeOrchestrator.map((st) => (
                    <div
                      key={st.id}
                      className="rounded-xl bg-[var(--i2-bg)]/80 px-2.5 py-2 text-[12px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--i2-text)]">
                          <span className="mr-1.5 font-mono text-[10.5px] uppercase text-[var(--i2-brand)]">
                            [{st.role}]
                          </span>
                          {st.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10.5px] text-[var(--i2-text-tertiary)]">
                          {st.status}
                        </span>
                      </div>
                      {(st.summary || st.error) && (
                        <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--i2-text-secondary)]">
                          {st.error || st.summary}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* Rich Editorial Markdown, Syntax Highlighted Code, LaTeX Math & Inline Citations */}
        {hasAnswer && (
          <AiMessageRenderer
            text={answer}
            isZh={isZh}
            sources={activeSources}
            isStreaming={isStreaming}
            onSaveCodeToComputer={onSaveCodeToComputer}
            onPinAsSpace={onPinAsSpace}
            onOpenUrl={onOpenUrl}
          />
        )}

        {/* Streaming Cursor */}
        {isStreaming && hasAnswer && (
          <span
            aria-hidden="true"
            className="ml-0.5 inline-block h-[15px] w-[2px] translate-y-[2px] animate-pulse rounded-full bg-[var(--i2-brand)]"
          />
        )}

        {/* Generated Images */}
        {Array.isArray(activeImages) && activeImages.length > 0 && (
          <div className="mt-3.5 flex flex-wrap gap-3">
            {activeImages.map((src, i) => {
              const resolvedSrc = resolveAssetUrl(src);
              const failed = Boolean(failedImages[i]);
              return (
                <div
                  key={i}
                  className="group/img relative w-full max-w-[460px] overflow-hidden rounded-[20px] border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]"
                >
                  {failed ? (
                    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 px-4 text-center text-xs text-[var(--i2-text-tertiary)]">
                      <ImageIcon className="h-6 w-6 opacity-70" />
                      <span>{isZh ? '图片加载失败，请重试生成。' : 'Image unavailable. Please regenerate.'}</span>
                    </div>
                  ) : (
                    <>
                      <img
                        src={resolvedSrc}
                        alt={isZh ? '生成的图片' : 'Generated image'}
                        referrerPolicy="no-referrer"
                        onClick={() => setLightboxSrc(resolvedSrc)}
                        onError={() => setFailedImages((prev) => ({ ...prev, [i]: true }))}
                        className="block max-h-[460px] w-full cursor-zoom-in object-cover"
                        loading="lazy"
                      />
                      <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/img:opacity-100">
                        <button
                          type="button"
                          onClick={() => setLightboxSrc(resolvedSrc)}
                          aria-label={isZh ? '放大查看' : 'Zoom image'}
                          title={isZh ? '放大查看' : 'Zoom image'}
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-xs transition hover:bg-black/80 cursor-pointer"
                        >
                          <Maximize2 className="h-3.5 w-3.5" />
                        </button>
                        <a
                          href={resolvedSrc}
                          download={`one-ai-${msg.id}-${i + 1}.png`}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={isZh ? '下载图片' : 'Download image'}
                          title={isZh ? '下载图片' : 'Download image'}
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-xs transition hover:bg-black/80"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {lightboxSrc && (
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setLightboxSrc(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs sm:p-8"
          >
            <div onClick={(e) => e.stopPropagation()} className="flex max-h-full max-w-full flex-col items-center gap-3">
              <div className="flex w-full items-center justify-end gap-2">
                <a
                  href={lightboxSrc}
                  download={`one-ai-${msg.id}.png`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-xs font-medium text-white transition hover:bg-white/25"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isZh ? '下载原图' : 'Download'}</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxSrc(null)}
                  aria-label={isZh ? '关闭预览' : 'Close preview'}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <img
                src={lightboxSrc}
                alt={isZh ? '生成的图片预览' : 'Generated image preview'}
                referrerPolicy="no-referrer"
                className="max-h-[82dvh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
              />
            </div>
          </div>
        )}

        {/* Created File Card -> Open in Mini Computer */}
        {activeCreatedFile && (
          <div className="mt-3.5 flex items-center justify-between gap-2 rounded-xl bg-[var(--i2-surface-elevated)] px-3.5 py-2.5 text-xs ring-1 ring-[var(--i2-border)]">
            <div className="flex min-w-0 items-center gap-2">
              <FileCode2 className="h-4 w-4 shrink-0 text-[var(--i2-brand)]" />
              <span className="truncate font-mono font-medium text-[var(--i2-text)]">
                {activeCreatedFile.name}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenCreatedFile(activeCreatedFile.name)}
              className="shrink-0 rounded-lg bg-[var(--i2-gray-900)] px-3 py-1 text-[11px] font-medium text-white hover:bg-[var(--i2-gray-800)] cursor-pointer"
            >
              {isZh ? '小电脑打开' : 'Open'}
            </button>
          </div>
        )}

        {/* Movie Search Cards */}
        {Array.isArray(activeMovies) && activeMovies.length > 0 && (
          <div className="mt-3.5 flex gap-2.5 overflow-x-auto pb-1">
            {activeMovies.map((m) => (
              <button
                key={`${m.mediaType}-${m.id}`}
                type="button"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent('one-open-movie-detail', {
                      detail: { mediaType: m.mediaType, id: m.id, title: m.title },
                    })
                  )
                }
                className="w-24 shrink-0 overflow-hidden rounded-xl bg-[var(--i2-surface-elevated)] text-left ring-1 ring-[var(--i2-border)] hover:ring-[var(--i2-border-strong)] cursor-pointer"
              >
                {m.posterUrl ? (
                  <img
                    src={m.posterUrl}
                    alt={m.title}
                    loading="lazy"
                    className="aspect-[2/3] w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-[2/3] w-full items-center justify-center bg-[var(--i2-gray-800)] text-[10px] text-[var(--i2-gray-400)]">
                    {m.mediaType === 'tv' ? 'TV' : 'FILM'}
                  </div>
                )}
                <div className="p-2">
                  <p className="line-clamp-1 text-[11px] font-semibold text-[var(--i2-text)]">
                    {m.title}
                  </p>
                  <p className="text-[10px] text-[var(--i2-text-secondary)]">
                    {m.year || '—'}
                    {m.rating > 0 ? (
                      <>
                        {' · '}
                        <Star className="inline h-3 w-3 -mt-0.5" aria-hidden="true" />
                        {m.rating.toFixed(1)}
                      </>
                    ) : (
                      ''
                    )}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}

        {activeMediaPlayer && <InlineLiveMediaPlayer media={activeMediaPlayer} isZh={isZh} />}

        {/* Compact Horizontal Grounding Source Strip (Perplexity / Gemini style) */}
        {Array.isArray(activeSources) && activeSources.length > 0 && (
          <div className="mt-4 border-t border-[var(--i2-border)]/70 pt-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
              <Globe className="h-3 w-3 text-[var(--i2-brand)]" />
              <span>
                {isZh
                  ? `参考来源（${activeSources.length}）`
                  : `Sources (${activeSources.length})`}
              </span>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {activeSources.map((src, idx) => (
                <button
                  key={`${src.url}_${idx}`}
                  type="button"
                  onClick={() => onOpenUrl(src.url)}
                  title={src.title || src.url}
                  className="group/src flex w-[188px] shrink-0 flex-col justify-between gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/85 px-3 py-2 text-left transition-colors hover:border-[var(--i2-border-strong)] hover:bg-[var(--i2-surface-elevated)] cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[var(--i2-text-tertiary)] truncate">
                      <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded bg-[var(--i2-brand)]/12 px-1 font-semibold text-[var(--i2-brand)] tabular-nums">
                        {idx + 1}
                      </span>
                      <span className="truncate">{getSourceHost(src.url)}</span>
                    </span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 text-[var(--i2-text-tertiary)] opacity-60 transition-transform group-hover/src:translate-x-0.5 group-hover/src:-translate-y-0.5 group-hover/src:opacity-100" />
                  </div>
                  <span className="line-clamp-2 text-[12px] font-medium leading-snug text-[var(--i2-text)]">
                    {src.title || src.url}
                  </span>
                </button>
              ))}
            </div>

            {/* Inline Collapsible Live Webpage Frame (Single-Column Focus + Sync to Right Browser) */}
            {effectiveInlineUrl && !isStreaming && (
              <div className="mt-3 overflow-hidden rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/60">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--i2-border)] px-3 py-2 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => setInlineBrowserExpanded((v) => !v)}
                    className="inline-flex items-center gap-1.5 font-medium text-[var(--i2-text)] hover:text-[var(--i2-brand)] cursor-pointer"
                  >
                    <Globe className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                    <span>
                      {isZh ? '对话内实时网页框' : 'Inline Live Webpage'}
                    </span>
                    <span className="font-mono text-[10.5px] text-[var(--i2-text-tertiary)]">
                      · {getSourceHost(effectiveInlineUrl)}
                    </span>
                    {inlineBrowserExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 opacity-70" />
                    )}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenUrl(effectiveInlineUrl)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>{isZh ? '右侧滑出实时查看' : 'Open Right Browser'}</span>
                    </button>
                  </div>
                </div>
                {inlineBrowserExpanded && (
                  <LiveEmbeddedBrowser
                    lang={isZh ? 'zh' : 'en'}
                    tabs={(activeSources || []).slice(0, 6).map((s) => ({
                      title: s.title || getSourceHost(s.url),
                      url: s.url,
                      domain: getSourceHost(s.url),
                    }))}
                    activeUrl={effectiveInlineUrl}
                    onSelectUrl={(nextUrl) => setInlineBrowserUrl(nextUrl)}
                    onSaveToCanvas={({ title, url, content }) => {
                      const item: ArtifactItem = {
                        id: `web_${Date.now().toString(36)}`,
                        title: title.slice(0, 48) || (isZh ? '网页提纯笔记' : 'Web Article'),
                        kind: 'markdown',
                        language: 'markdown',
                        content: `# ${title}

> 来源：${url}

${content}`,
                      };
                      setSavedCanvasArtifacts((prev) => [...prev.filter((a) => a.title !== item.title), item]);
                      setActiveArtifactId(item.id);
                      setArtifactDrawerOpen(true);
                    }}
                    compact
                    onToggleFullscreen={() => onOpenUrl(effectiveInlineUrl)}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {/* Right-Side Artifacts Live Preview Trigger */}
        {inlineArtifacts.length > 0 && !isStreaming && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/85 px-3 py-2 text-[12px]">
            <div className="flex items-center gap-2">
              <Code2 className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span className="font-medium text-[var(--i2-text)]">
                {isZh
                  ? `Artifacts 实时画布 · ${inlineArtifacts.length} 个可预览代码/图文块`
                  : `Artifacts Canvas · ${inlineArtifacts.length} previewable item(s)`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveArtifactId(inlineArtifacts[0].id);
                setArtifactDrawerOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--i2-border-strong)] bg-[var(--i2-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--i2-text)] hover:text-[var(--i2-brand)] cursor-pointer"
            >
              <span>{isZh ? '打开右侧画布' : 'Open Canvas'}</span>
            </button>
          </div>
        )}

        {artifactDrawerOpen && (inlineArtifacts.length > 0 || savedCanvasArtifacts.length > 0) && (() => {
          const allArtifacts = [...inlineArtifacts, ...savedCanvasArtifacts];
          return (
            <div className="fixed inset-y-0 right-0 z-[70] w-full border-l border-[#E6E4DF] bg-[#FFFFFF] shadow-2xl md:w-[50vw]">
              <ArtifactCanvas
                lang={isZh ? 'zh' : 'en'}
                artifacts={allArtifacts}
                activeId={activeArtifactId || allArtifacts[0].id}
                onSelectArtifact={setActiveArtifactId}
                onClose={() => setArtifactDrawerOpen(false)}
              />
            </div>
          );
        })()}

        {/* Muse Three-Layer Execution Timeline */}
        {Array.isArray(activeTimeline) && activeTimeline.length > 0 && (
          <TaskTimelineCollapsible
            steps={activeTimeline}
            plan={activeTimelinePlan}
            isZh={isZh}
            onInspectTrace={onInspectTrace}
          />
        )}
      </div>

      {/* 3. Subtle Bottom Micro-Action Bar + Multi-Version Branch Switcher (< 1 / N >) */}
      {!isStreaming && (
        <div className="mt-1.5 flex flex-wrap items-center gap-3 pl-1 text-[11.5px] text-[var(--i2-text-tertiary)] opacity-85 transition-opacity group-hover:opacity-100">
          {versions && versions.length > 1 && (
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-1 py-0.5 text-[11px] font-medium text-[var(--i2-text-secondary)]">
              <button
                type="button"
                disabled={activeVersionIdx <= 0}
                onClick={() => onSwitchVersion(msg.id, activeVersionIdx - 1)}
                aria-label={isZh ? '上一个版本' : 'Previous version'}
                className="rounded p-0.5 hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] disabled:opacity-30 cursor-pointer"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <span className="px-1 font-mono tabular-nums">
                {activeVersionIdx + 1} / {versions.length}
              </span>
              <button
                type="button"
                disabled={activeVersionIdx >= versions.length - 1}
                onClick={() => onSwitchVersion(msg.id, activeVersionIdx + 1)}
                aria-label={isZh ? '下一个版本' : 'Next version'}
                className="rounded p-0.5 hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] disabled:opacity-30 cursor-pointer"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => onCopy(msg.id, answer)}
            className="inline-flex items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer"
          >
            {copiedId === msg.id ? (
              <Check className="h-3 w-3 text-[var(--i2-brand)]" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>{copiedId === msg.id ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
          </button>

          <button
            type="button"
            onClick={() => onSpeak(answer)}
            className="inline-flex items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer"
          >
            <Volume2 className="h-3 w-3" />
            <span>{isZh ? '朗读' : 'Speak'}</span>
          </button>

          {!isLoading && (
            <button
              type="button"
              onClick={() => onRetry(msg.id)}
              className="inline-flex items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              <span>{isZh ? '重新生成' : 'Regenerate'}</span>
            </button>
          )}

          {Array.isArray(activeTimeline) && activeTimeline.length > 0 && (
            <button
              type="button"
              onClick={onInspectTrace}
              className="inline-flex items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer"
            >
              <Cpu className="h-3 w-3" />
              <span>{isZh ? '追踪' : 'Trace'}</span>
            </button>
          )}
          {onSaveToFlashcard && answer.trim().length > 0 && (
            <button
              type="button"
              onClick={() => onSaveToFlashcard(msg.id, answer)}
              className="inline-flex items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer"
            >
              {savedFlashcardId === msg.id ? (
                <Check className="h-3 w-3 text-[#2563EB]" />
              ) : (
                <BookmarkPlus className="h-3 w-3" />
              )}
              <span>
                {savedFlashcardId === msg.id
                  ? isZh ? '已存词卡' : 'Saved'
                  : isZh ? '存词卡' : 'Save card'}
              </span>
            </button>
          )}
          {onOpenLanguageCenter && (
            <button
              type="button"
              onClick={onOpenLanguageCenter}
              className="inline-flex items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer"
            >
              <GraduationCap className="h-3 w-3" />
              <span>{isZh ? '语言中心' : 'Language'}</span>
            </button>
          )}
        </div>
      )}

      {/* 4. Smart Contextual Follow-Up Chips (Latest finished answer only) */}
      {isLatestAssistant &&
        !isLoading &&
        !isStreaming &&
        Array.isArray(activeFollowUps) &&
        activeFollowUps.length > 0 && (
          <div className="mt-3 flex w-full flex-wrap gap-2">
            {activeFollowUps.slice(0, 3).map((promptText, idx) => (
              <button
                key={`${msg.id}_fu_${idx}`}
                type="button"
                onClick={() => onSelectFollowUp(promptText)}
                className="group/fu inline-flex max-w-full items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]/85 px-3 py-1.5 text-left text-[12.5px] text-[var(--i2-text-secondary)] transition-colors hover:border-[var(--i2-border-strong)] hover:bg-[var(--i2-surface-elevated)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                <Sparkles className="h-3 w-3 shrink-0 text-[var(--i2-brand)]/80" />
                <span className="truncate">{promptText}</span>
              </button>
            ))}
          </div>
        )}
    </div>
  );
});

AiChatMessageRow.displayName = 'AiChatMessageRow';
