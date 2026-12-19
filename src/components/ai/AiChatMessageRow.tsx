import React, { memo, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Cpu,
  FileCode2,
  FileText,
  Globe,
  Pencil,
  RefreshCw,
  Star,
  Volume2,
  X,
} from 'lucide-react';
import type { AIRecalledMemorySummary, AIResearchSource } from '../../utils/aiStream.ts';
import type { MovieCardItem } from '../../types/index.ts';
import type { MuseSubtaskInfo } from '../../utils/museThreads.ts';
import { TaskTimelineCollapsible, type TimelinePlanItem, type TimelineStep } from './TaskTimeline.tsx';
import { WorkingDots } from './WorkingDots.tsx';
import { AiMessageRenderer } from './AiMessageRenderer.tsx';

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
  timeline?: TimelineStep[];
  timelinePlan?: TimelinePlanItem[];
  orchestratorSubtasks?: MuseSubtaskInfo[];
  versions?: AiMessageVersion[];
  activeVersionIndex?: number;
  thinkingMs?: number;
  followUps?: string[];
}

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

export function generateContextualFollowUps(
  userPrompt: string,
  assistantReply: string,
  sources: AIResearchSource[] | undefined,
  mode: string | undefined,
  isZh: boolean
): string[] {
  const { answer } = parseThoughtAndAnswerRich(assistantReply);
  if (!answer || answer.length < (isZh ? 18 : 32)) return [];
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
          '补齐边界条件处理与单元测试',
          '优化这段实现的性能与结构清晰度',
          '逐步拆解核心执行逻辑',
        ]
      : [
          'Add edge-case handling and unit tests',
          'Optimize performance and clarity',
          'Walk through the core implementation logic',
        ];
  }

  if (hasSources || mode === 'research') {
    return isZh
      ? [
          '将各来源核心观点整理为结构化对比表',
          '列出潜在风险与反方依据',
          '提炼三条可直接执行的结论',
        ]
      : [
          'Compare key findings in a structured table',
          'Highlight counterarguments and blind spots',
          'Distill three concrete next actions',
        ];
  }

  if (hasMath) {
    return isZh
      ? [
          '用直觉示例重新阐释核心原理',
          '带入具体数值演示完整推演',
          '列出最常见的理解误区',
        ]
      : [
          'Explain with an intuitive concrete example',
          'Walk through a full numerical derivation',
          'List the most common pitfalls',
        ];
  }

  if (hasTable || /对比|比较|区别|选型|versus|\bvs\b/i.test(promptLower)) {
    return isZh
      ? [
          '结合落地成本直接给出最终建议',
          '时间与资源受限时的最优折中方案',
          '生成分阶段执行清单',
        ]
      : [
          'Give a direct recommendation with trade-offs',
          'Best pragmatic option on a tight timeline',
          'Turn this into a phased checklist',
        ];
  }

  if (mode === 'translate' || /翻译|润色|改写|translate|polish/i.test(promptLower)) {
    return isZh
      ? [
          '提供正式商务与自然口语两个版本',
          '说明关键措辞的细微语气差异',
          '再压缩 30% 提升表达力度',
        ]
      : [
          'Provide both executive and casual versions',
          'Explain subtle phrasing nuances',
          'Tighten by 30% for greater precision',
        ];
  }

  return isZh
    ? [
        '一句话提炼最核心结论',
        '整理为可直接落地的分步清单',
        '指出可能被忽略的关键细节或风险',
      ]
    : [
        'Summarize the core takeaway in one line',
        'Convert into an actionable step-by-step plan',
        'Identify overlooked risks or nuances',
      ];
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
  turnIndex?: number;
  companionName?: string;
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
}

export const AiChatMessageRow: React.FC<AiChatMessageRowProps> = memo(({
  msg,
  turnIndex,
  companionName,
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
}) => {
  const [thoughtExpanded, setThoughtExpanded] = useState(false);
  const [orchExpanded, setOrchExpanded] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(msg.content);
  const editRef = useRef<HTMLTextAreaElement>(null);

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

  const idxLabel = typeof turnIndex === 'number' ? String(turnIndex).padStart(2, '0') : null;

  /* ── USER ENTRY (Zero-Bubble Swiss Editorial Query Row) ── */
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
      <article className="group py-3">
        {isEditing ? (
          <div className="ml-auto max-w-[85%] rounded-[22px] border border-[var(--obs-border-strong)] bg-[var(--obs-surface)] p-4 backdrop-blur-md">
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
              className="w-full resize-none bg-transparent text-[15px] leading-[1.65] text-[var(--obs-text)] outline-none"
              placeholder={isZh ? '修改问题并重新生成回复…' : 'Edit prompt and regenerate…'}
            />
            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--obs-border)] pt-2">
              <span className="font-mono text-[10.5px] text-[var(--obs-text-muted)]">
                {isZh ? '⌘/Ctrl + Enter 发送' : '⌘/Ctrl + Enter to send'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--obs-border)] px-3 py-1 text-[12px] text-[var(--obs-text-secondary)] transition-colors hover:border-[var(--obs-border-strong)] hover:text-[var(--obs-text)] cursor-pointer"
                >
                  <X className="h-3 w-3" />
                  <span>{isZh ? '取消' : 'Cancel'}</span>
                </button>
                <button
                  type="button"
                  disabled={!editDraft.trim() || isLoading}
                  onClick={submitEdit}
                  className="inline-flex items-center gap-1 rounded-full px-3.5 py-1 text-[12px] font-medium transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--obs-cta-bg)',
                    color: 'var(--obs-cta-text)',
                  }}
                >
                  <Check className="h-3 w-3" />
                  <span>{isZh ? '保存并重发' : 'Save & Send'}</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-end">
            <div
              className="max-w-[84%] rounded-[22px] border px-5 py-3.5 text-[15.5px] leading-[1.68] text-[var(--obs-text)] backdrop-blur-md sm:max-w-[76%]"
              style={{
                backgroundColor: 'var(--obs-user-bubble-bg)',
                borderColor: 'var(--obs-user-bubble-border)',
              }}
            >
              {Array.isArray(msg.images) && msg.images.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-2">
                  {msg.images.map((src, i) => (
                    <img
                      key={i}
                      src={src}
                      alt="attachment"
                      className="max-h-44 rounded-xl border border-[var(--obs-border)] object-cover"
                    />
                  ))}
                </div>
              )}
              {Array.isArray(msg.files) && msg.files.length > 0 && (
                <div className="mb-2.5 flex flex-wrap gap-2">
                  {msg.files.map((f, i) => (
                    <div
                      key={i}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--obs-border)] bg-[var(--obs-surface-inset)] px-2.5 py-1 text-[12px] text-[var(--obs-text)]"
                    >
                      <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--obs-text-muted)]" />
                      <span className="truncate font-mono">{f.name}</span>
                      <span className="shrink-0 font-mono text-[10.5px] text-[var(--obs-text-muted)] tabular-nums">
                        {Math.max(1, Math.round(f.size / 1024))}KB
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="whitespace-pre-wrap break-words">{msg.content}</div>
            </div>

            <div className="mt-1.5 flex items-center gap-3 px-1 text-[11.5px] text-[var(--obs-text-muted)] opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100">
              {idxLabel && <span className="font-mono tabular-nums">{idxLabel}</span>}
              {msg.timestamp && <span className="font-mono tabular-nums">{msg.timestamp}</span>}
              <button
                type="button"
                onClick={() => onCopy(msg.id, msg.content)}
                className="inline-flex items-center gap-1 transition-colors hover:text-[var(--obs-text)] cursor-pointer"
              >
                {copiedId === msg.id ? (
                  <Check className="h-3 w-3 text-[var(--obs-accent)]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedId === msg.id ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
              </button>
              {!isLoading && (
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="inline-flex items-center gap-1 transition-colors hover:text-[var(--obs-text)] cursor-pointer"
                >
                  <Pencil className="h-3 w-3" />
                  <span>{isZh ? '编辑' : 'Edit'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </article>
    );
  }

  /* ── ASSISTANT ENTRY (Zero-Bubble Swiss Editorial Response Flow) ── */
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
  const activeTimeline = activeVersion ? activeVersion.timeline : msg.timeline;
  const activeTimelinePlan = activeVersion ? activeVersion.timelinePlan : msg.timelinePlan;
  const activeOrchestrator = activeVersion ? activeVersion.orchestratorSubtasks : msg.orchestratorSubtasks;
  const activeThinkingMs = activeVersion ? activeVersion.thinkingMs : msg.thinkingMs;
  const activeFollowUps = activeVersion ? activeVersion.followUps : msg.followUps;

  const { thought, isThinkingOpen, answer } = parseThoughtAndAnswerRich(activeContent);
  const hasAnswer = Boolean(answer.trim());
  const hasAssistantBody =
    Boolean(thought) ||
    hasAnswer ||
    (Array.isArray(activeImages) && activeImages.length > 0) ||
    Boolean(activeCreatedFile) ||
    (Array.isArray(activeMovies) && activeMovies.length > 0) ||
    (Array.isArray(activeSources) && activeSources.length > 0);

  if (!hasAssistantBody) {
    if (isStreaming) {
      return (
        <div className="flex items-start gap-3.5 py-4">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--obs-border-strong)] bg-[var(--obs-surface)]">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--obs-accent)' }} />
          </div>
          <div className="inline-flex items-center gap-2.5 rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface)] px-3.5 py-1.5 text-[12.5px] text-[var(--obs-text-secondary)]">
            <WorkingDots className="text-[var(--obs-accent)]" />
            <span>{liveActionText || (isZh ? '正在推演' : 'Reasoning')}</span>
            {streamingThinkingSec >= 0.4 && (
              <span className="font-mono text-[11px] text-[var(--obs-text-muted)] tabular-nums">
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
      ? `${isZh ? '推演中' : 'Reasoning'}${streamingThinkingSec >= 0.3 ? ` · ${streamingThinkingSec.toFixed(1)}s` : '…'}`
      : typeof activeThinkingMs === 'number' && activeThinkingMs >= 400
        ? isZh
          ? `推演用时 ${formatDurationSec(activeThinkingMs)}s`
          : `Reasoned ${formatDurationSec(activeThinkingMs)}s`
        : isZh
          ? '推理过程'
          : 'Reasoning trace';

  const canExpandThought = Boolean(thought);

  return (
    <article className="group flex items-start gap-3.5 py-4">
      {/* Minimalist Concentric Emblem (matches reference ◎) */}
      <div
        aria-hidden="true"
        className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--obs-border-strong)] bg-[var(--obs-surface)]"
      >
        <span
          className="h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: 'var(--obs-accent)' }}
        />
      </div>

      <div className="min-w-0 flex-1">
        {/* 1. Collapsible Reasoning Trace Hairline Strip */}
        {showThinkingBar && (
          <div className="mb-3 overflow-hidden rounded-2xl border border-[var(--obs-border)] bg-[var(--obs-surface)]">
            <button
              type="button"
              disabled={!canExpandThought}
              onClick={() => canExpandThought && setThoughtExpanded((v) => !v)}
              className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[12px] text-[var(--obs-text-secondary)] ${
                canExpandThought ? 'hover:text-[var(--obs-text)] cursor-pointer' : 'cursor-default'
              }`}
            >
              <span className="inline-flex items-center gap-2 font-mono text-[11.5px] tabular-nums">
                {isStreaming && (isThinkingOpen || !hasAnswer) && (
                  <WorkingDots className="text-[var(--obs-accent)]" />
                )}
                <span>{thinkingLabel}</span>
              </span>
              {canExpandThought &&
                (thoughtExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                ))}
            </button>
            {canExpandThought && thoughtExpanded && (
              <div className="max-h-60 overflow-y-auto border-t border-[var(--obs-border)] bg-[var(--obs-bg)]/60 px-3.5 py-2.5 font-mono text-[12px] leading-[1.65] text-[var(--obs-text-secondary)] whitespace-pre-wrap">
                {thought}
              </div>
            )}
          </div>
        )}

        {/* 2. Multi-Agent Orchestrator Subtasks */}
        {Array.isArray(activeOrchestrator) && activeOrchestrator.length > 0 && (() => {
          const doneCount = activeOrchestrator.filter(
            (s) => s.status === 'completed' || s.status === 'done'
          ).length;
          return (
            <div className="mb-4 overflow-hidden rounded-2xl border border-[var(--obs-border)] bg-[var(--obs-surface)]">
              <button
                type="button"
                onClick={() => setOrchExpanded((v) => !v)}
                className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-[12px] text-[var(--obs-text)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 font-medium tabular-nums">
                  <Cpu className="h-3.5 w-3.5 text-[var(--obs-accent)]" />
                  <span>
                    {isZh
                      ? `多智能体并行协作 · ${doneCount}/${activeOrchestrator.length}`
                      : `Multi-Agent Orchestration · ${doneCount}/${activeOrchestrator.length}`}
                  </span>
                </span>
                {orchExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--obs-text-muted)]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--obs-text-muted)]" />
                )}
              </button>
              {orchExpanded && (
                <div className="divide-y divide-[var(--obs-border)] border-t border-[var(--obs-border)] bg-[var(--obs-bg)]/45">
                  {activeOrchestrator.map((st) => (
                    <div key={st.id} className="px-3.5 py-2 text-[12px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--obs-text)]">
                          <span className="mr-2 font-mono text-[10.5px] text-[var(--obs-accent)]">
                            {st.role}
                          </span>
                          {st.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10.5px] text-[var(--obs-text-muted)]">
                          {st.status}
                        </span>
                      </div>
                      {(st.summary || st.error) && (
                        <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--obs-text-secondary)]">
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

        {/* 3. Unboxed Obsidian Editorial Prose */}
        <div className="w-full text-[15.5px] leading-[1.78] text-[var(--obs-text)]">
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

          {isStreaming && hasAnswer && (
            <span
              aria-hidden="true"
              className="ml-0.5 inline-block h-[15px] w-[2px] translate-y-[2px] animate-pulse"
              style={{ backgroundColor: 'var(--obs-accent)' }}
            />
          )}

        {/* Generated Images */}
        {Array.isArray(activeImages) && activeImages.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-3">
            {activeImages.map((src, i) => (
              <img
                key={i}
                src={resolveAssetUrl(src)}
                alt={isZh ? '生成的图片' : 'Generated image'}
                className="max-h-72 w-auto max-w-full rounded-2xl border border-[var(--obs-border)] object-contain"
                loading="lazy"
              />
            ))}
          </div>
        )}

        {/* Created File Row */}
        {activeCreatedFile && (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-[var(--obs-border)] bg-[var(--obs-surface)] px-4 py-3 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <FileCode2 className="h-4 w-4 shrink-0 text-[var(--obs-accent)]" />
              <span className="truncate font-mono font-medium text-[var(--obs-text)]">
                {activeCreatedFile.name}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenCreatedFile(activeCreatedFile.name)}
              className="shrink-0 rounded-full px-3.5 py-1.5 text-[11.5px] font-medium transition-opacity hover:opacity-90 cursor-pointer"
              style={{
                backgroundColor: 'var(--obs-cta-bg)',
                color: 'var(--obs-cta-text)',
              }}
            >
              {isZh ? '小电脑打开' : 'Open'}
            </button>
          </div>
        )}

        {/* Movie Cards */}
        {Array.isArray(activeMovies) && activeMovies.length > 0 && (
          <div className="mt-4 flex gap-3 overflow-x-auto pb-1">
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
                className="w-24 shrink-0 overflow-hidden rounded-xl border border-[var(--obs-border)] bg-[var(--obs-surface)] text-left transition-colors hover:border-[var(--obs-border-strong)] cursor-pointer"
              >
                {m.posterUrl ? (
                  <img
                    src={m.posterUrl}
                    alt={m.title}
                    loading="lazy"
                    className="aspect-[2/3] w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-[2/3] w-full items-center justify-center bg-[var(--obs-surface-inset)] font-mono text-[10px] text-[var(--obs-text-muted)]">
                    {m.mediaType === 'tv' ? 'TV' : 'FILM'}
                  </div>
                )}
                <div className="p-2">
                  <p className="line-clamp-1 text-[11px] font-medium text-[var(--obs-text)]">
                    {m.title}
                  </p>
                  <p className="font-mono text-[10px] text-[var(--obs-text-muted)] tabular-nums">
                    {m.year || '—'}
                    {m.rating > 0 ? (
                      <>
                        {' · '}
                        <Star className="inline h-2.5 w-2.5 -mt-0.5" aria-hidden="true" />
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

        {/* Grounding Sources Strip */}
        {Array.isArray(activeSources) && activeSources.length > 0 && (
          <div className="mt-4 border-t border-[var(--obs-border)] pt-3">
            <div className="mb-2 flex items-center gap-2 font-mono text-[11px] text-[var(--obs-text-muted)] tabular-nums">
              <Globe className="h-3 w-3 text-[var(--obs-accent)]" />
              <span>
                {isZh
                  ? `参考来源 · ${String(activeSources.length).padStart(2, '0')}`
                  : `Sources · ${String(activeSources.length).padStart(2, '0')}`}
              </span>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {activeSources.map((src, idx) => (
                <button
                  key={`${src.url}_${idx}`}
                  type="button"
                  onClick={() => onOpenUrl(src.url)}
                  title={src.title || src.url}
                  className="group/src flex w-[196px] shrink-0 flex-col justify-between gap-1.5 rounded-2xl border border-[var(--obs-border)] bg-[var(--obs-surface)] px-3 py-2.5 text-left transition-colors hover:border-[var(--obs-border-strong)] cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 truncate font-mono text-[10.5px] text-[var(--obs-text-muted)] tabular-nums">
                      <span className="font-semibold text-[var(--obs-accent)]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="truncate">{getSourceHost(src.url)}</span>
                    </span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 text-[var(--obs-text-muted)] transition-colors group-hover/src:text-[var(--obs-accent)]" />
                  </div>
                  <span className="line-clamp-2 text-[12px] font-medium leading-snug text-[var(--obs-text)]">
                    {src.title || src.url}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Execution Timeline */}
        {Array.isArray(activeTimeline) && activeTimeline.length > 0 && (
          <div className="mt-3">
            <TaskTimelineCollapsible
              steps={activeTimeline}
              plan={activeTimelinePlan}
              isZh={isZh}
              onInspectTrace={onInspectTrace}
            />
          </div>
        )}
      </div>

      {/* 4. Quiet Editorial Action Row */}
      {!isStreaming && (
        <div className="mt-3 flex flex-wrap items-center gap-4 text-[11.5px] text-[var(--obs-text-muted)]">
          {versions && versions.length > 1 && (
            <div className="inline-flex items-center gap-1 rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface)] px-2 py-0.5 text-[11px] text-[var(--obs-text)]">
              <button
                type="button"
                disabled={activeVersionIdx <= 0}
                onClick={() => onSwitchVersion(msg.id, activeVersionIdx - 1)}
                aria-label={isZh ? '上一个版本' : 'Previous version'}
                className="p-0.5 hover:text-[var(--obs-accent)] disabled:opacity-30 cursor-pointer"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <span className="px-1 font-mono tabular-nums">
                {activeVersionIdx + 1}/{versions.length}
              </span>
              <button
                type="button"
                disabled={activeVersionIdx >= versions.length - 1}
                onClick={() => onSwitchVersion(msg.id, activeVersionIdx + 1)}
                aria-label={isZh ? '下一个版本' : 'Next version'}
                className="p-0.5 hover:text-[var(--obs-accent)] disabled:opacity-30 cursor-pointer"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => onCopy(msg.id, answer)}
            className="inline-flex items-center gap-1 transition-colors hover:text-[var(--obs-text)] cursor-pointer"
          >
            {copiedId === msg.id ? (
              <Check className="h-3 w-3 text-[var(--obs-accent)]" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>{copiedId === msg.id ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
          </button>

          <button
            type="button"
            onClick={() => onSpeak(answer)}
            className="inline-flex items-center gap-1 transition-colors hover:text-[var(--obs-text)] cursor-pointer"
          >
            <Volume2 className="h-3 w-3" />
            <span>{isZh ? '朗读' : 'Speak'}</span>
          </button>

          {!isLoading && (
            <button
              type="button"
              onClick={() => onRetry(msg.id)}
              className="inline-flex items-center gap-1 transition-colors hover:text-[var(--obs-text)] cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              <span>{isZh ? '重新生成' : 'Regenerate'}</span>
            </button>
          )}

          {Array.isArray(activeTimeline) && activeTimeline.length > 0 && (
            <button
              type="button"
              onClick={onInspectTrace}
              className="inline-flex items-center gap-1 transition-colors hover:text-[var(--obs-text)] cursor-pointer"
            >
              <Cpu className="h-3 w-3" />
              <span>{isZh ? '执行追踪' : 'Trace'}</span>
            </button>
          )}

          {msg.timestamp && (
            <span className="ml-auto font-mono text-[10.5px] opacity-70 tabular-nums">
              {msg.timestamp}
            </span>
          )}
        </div>
      )}

      {/* 5. Quiet Editorial Follow-Up Prompts */}
      {isLatestAssistant &&
        !isLoading &&
        !isStreaming &&
        Array.isArray(activeFollowUps) &&
        activeFollowUps.length > 0 && (
          <div className="mt-4 divide-y divide-[var(--obs-border)] border-y border-[var(--obs-border)]">
            {activeFollowUps.slice(0, 3).map((promptText, idx) => (
              <button
                key={`${msg.id}_fu_${idx}`}
                type="button"
                onClick={() => onSelectFollowUp(promptText)}
                className="group/fu flex w-full items-center justify-between gap-3 py-2.5 text-left text-[13px] text-[var(--obs-text-secondary)] transition-colors hover:text-[var(--obs-text)] cursor-pointer"
              >
                <span className="flex min-w-0 items-baseline gap-2.5">
                  <span className="font-mono text-[10.5px] text-[var(--obs-text-muted)] tabular-nums group-hover/fu:text-[var(--obs-accent)]">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span className="truncate">{promptText}</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--obs-text-muted)] transition-transform group-hover/fu:translate-x-0.5 group-hover/fu:text-[var(--obs-accent)]" />
              </button>
            ))}
          </div>
        )}
      </div>
    </article>
  );
});

AiChatMessageRow.displayName = 'AiChatMessageRow';
