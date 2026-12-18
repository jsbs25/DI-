/**
 * ONE Sovereign AI — Editorial Message Item
 * Renders:
 *  - Collapsible Proof-of-Work & Reasoning trace (zero fake progress)
 *  - Safe React Markdown (headings, lists, code blocks with open-in-canvas, inline `[1]` citation links)
 *  - Collaborative Research Plan Card (editable angles + Approve & Launch)
 *  - Human-in-the-Loop (HITL) Approval Gate Card (Approve / Reject)
 *  - Embedded clickable Artifact cards & unboxed metadata footer
 */
import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  FileText,
  Globe,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import type {
  CitationSource,
  PendingApproval,
  ResearchPlan,
  SovereignArtifact,
  SovereignMessage,
} from './types.ts';

interface SovereignMessageItemProps {
  isDark: boolean;
  message: SovereignMessage;
  artifacts: SovereignArtifact[];
  onOpenArtifact: (artifact: SovereignArtifact) => void;
  onCreateLocalArtifactFromCode: (code: string, lang: string) => void;
  onOpenTrace: () => void;
  onResolveApproval: (approval: PendingApproval, approved: boolean) => Promise<void>;
  onLaunchResearchPlan: (messageId: string, plan: ResearchPlan) => Promise<void>;
  onSpeakText: (text: string) => void;
  onRegenerate?: () => void;
  speakingBusy: boolean;
}

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

interface MarkdownBlock {
  type: 'code' | 'text';
  content: string;
  language?: string;
}

function splitMarkdownBlocks(raw: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      blocks.push({ type: 'text', content: raw.slice(lastIndex, match.index) });
    }
    blocks.push({ type: 'code', language: match[1] || 'text', content: match[2].replace(/\n$/, '') });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < raw.length) {
    blocks.push({ type: 'text', content: raw.slice(lastIndex) });
  }
  return blocks;
}

const ResearchPlanCard: React.FC<{
  isDark: boolean;
  plan: ResearchPlan;
  messageId: string;
  onLaunch: (messageId: string, plan: ResearchPlan) => Promise<void>;
}> = ({ isDark, plan, messageId, onLaunch }) => {
  const [objective, setObjective] = useState(plan.objective);
  const [angles, setAngles] = useState<string[]>(plan.angles);
  const [launching, setLaunching] = useState(false);

  const borderCol = isDark ? 'border-white/[0.11]' : 'border-[#E2E0D8]';
  const surfaceBg = isDark ? 'bg-[#151820]' : 'bg-[#FAF9F6]';
  const inputBg = isDark ? 'bg-[#0E0F12] border-white/[0.1] text-[#F3F2EC]' : 'bg-white border-[#E2E0D8] text-[#141413]';

  return (
    <div className={`mt-3 p-4 rounded-xl border ${borderCol} ${surfaceBg} space-y-3`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <Globe className="w-4 h-4 text-[#E04A22]" />
          <span>深度研究协同规划</span>
        </div>
        <span className="text-[11px] font-mono opacity-65">
          {plan.executed ? '已批准执行' : '可编辑维度'}
        </span>
      </div>

      <div className="space-y-1">
        <label className="text-[11.5px] opacity-70">研究目标</label>
        <input
          type="text"
          disabled={plan.executed || launching}
          value={objective}
          onChange={(e) => setObjective(e.target.value)}
          className={`w-full px-2.5 py-1.5 rounded-lg border text-[13px] outline-none focus:border-[#E04A22] disabled:opacity-65 ${inputBg}`}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] opacity-70">调研维度</span>
          {!plan.executed ? (
            <button
              type="button"
              onClick={() => setAngles((prev) => [...prev, '补充核查维度'])}
              className="inline-flex items-center gap-1 text-[11.5px] text-[#E04A22] hover:underline"
            >
              <Plus className="w-3 h-3" />
              添加维度
            </button>
          ) : null}
        </div>
        {angles.map((a, idx) => (
          <div key={idx} className="flex items-center gap-1.5">
            <span className="text-[11px] font-mono opacity-55 w-4 shrink-0">{idx + 1}.</span>
            <input
              type="text"
              disabled={plan.executed || launching}
              value={a}
              onChange={(e) =>
                setAngles((prev) => prev.map((item, i) => (i === idx ? e.target.value : item)))
              }
              className={`flex-1 px-2.5 py-1.5 rounded-lg border text-[12.5px] outline-none focus:border-[#E04A22] disabled:opacity-65 ${inputBg}`}
            />
            {!plan.executed && angles.length > 1 ? (
              <button
                type="button"
                onClick={() => setAngles((prev) => prev.filter((_, i) => i !== idx))}
                className="p-1 opacity-55 hover:opacity-100 hover:text-[#DC2626]"
                aria-label="删除维度"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            ) : null}
          </div>
        ))}
      </div>

      {!plan.executed ? (
        <div className="pt-1 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={launching}
            onClick={async () => {
              setLaunching(true);
              try {
                await onLaunch(messageId, { ...plan, objective, angles: angles.filter((x) => x.trim()), approved: true });
              } finally {
                setLaunching(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E04A22] text-white text-[12.5px] font-medium whitespace-nowrap disabled:opacity-50"
          >
            {launching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>{launching ? '启动全网深度研究中...' : '批准并启动深度研究'}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
};

export const SovereignMessageItem: React.FC<SovereignMessageItemProps> = ({
  isDark,
  message,
  artifacts,
  onOpenArtifact,
  onCreateLocalArtifactFromCode,
  onOpenTrace,
  onResolveApproval,
  onLaunchResearchPlan,
  onSpeakText,
  onRegenerate,
  speakingBusy,
}) => {
  const [traceExpanded, setTraceExpanded] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | null>(null);
  const [resolvingApproval, setResolvingApproval] = useState(false);

  const linkedArtifacts = useMemo(
    () => artifacts.filter((a) => message.artifactIds.includes(a.id)),
    [artifacts, message.artifactIds],
  );

  const sourceMap = useMemo(() => {
    const map = new Map<number, CitationSource>();
    for (const s of message.sources) map.set(s.index, s);
    return map;
  }, [message.sources]);

  const blocks = useMemo(() => splitMarkdownBlocks(message.content || ''), [message.content]);

  const borderCol = isDark ? 'border-white/[0.09]' : 'border-[#E6E4DD]';
  const textMuted = isDark ? 'text-[#9A9991]' : 'text-[#66655F]';

  if (message.role === 'user') {
    return (
      <div className="flex justify-end py-3">
        <div
          className={`max-w-[82%] px-4 py-2.5 rounded-2xl text-[14.5px] leading-[1.6] whitespace-pre-wrap break-words ${
            isDark
              ? 'bg-[#1D2028] text-[#F3F2EC] border border-white/[0.08]'
              : 'bg-[#F2F0E9] text-[#141413] border border-[#E6E4DD]'
          }`}
        >
          {message.content}
        </div>
      </div>
    );
  }

  const renderInline = (line: string) => {
    const tokens = line.split(/(\[\d+\]|\*\*[^*]+\*\*|`[^`]+`)/g);
    return tokens.map((tok, i) => {
      const cite = tok.match(/^\[(\d+)\]$/);
      if (cite) {
        const idx = Number(cite[1]);
        const src = sourceMap.get(idx);
        if (src && isSafeHttpUrl(src.url)) {
          return (
            <a
              key={i}
              href={src.url}
              target="_blank"
              rel="noopener noreferrer"
              title={`${src.title} (${src.domain})`}
              className="text-[11px] font-mono font-semibold text-[#E04A22] hover:underline align-super mx-0.5"
            >
              [{idx}]
            </a>
          );
        }
        return (
          <span key={i} className="text-[11px] font-mono text-[#E04A22] align-super mx-0.5">
            [{idx}]
          </span>
        );
      }
      if (tok.startsWith('**') && tok.endsWith('**')) {
        return (
          <strong key={i} className="font-semibold">
            {tok.slice(2, -2)}
          </strong>
        );
      }
      if (tok.startsWith('`') && tok.endsWith('`')) {
        return (
          <code
            key={i}
            className={`px-1.5 py-0.5 rounded text-[12.5px] font-mono ${
              isDark ? 'bg-white/[0.08]' : 'bg-black/[0.05]'
            }`}
          >
            {tok.slice(1, -1)}
          </code>
        );
      }
      return <React.Fragment key={i}>{tok}</React.Fragment>;
    });
  };

  const runningStep = [...message.steps].reverse().find((s) => s.status === 'running');
  const hasTrace = message.steps.length > 0 || Boolean(message.thoughtSummary);

  return (
    <div className="py-4 space-y-2.5">
      {/* Compact Assistant Header + Collapsible Proof-of-Work */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-5 h-5 rounded-[4px] bg-[#E04A22] text-white flex items-center justify-center text-[10px] font-semibold shrink-0">
            一
          </div>
          <span className="text-[12.5px] font-semibold tracking-[-0.01em]">ONE</span>
          {message.isStreaming && runningStep ? (
            <span className={`inline-flex items-center gap-1.5 text-[12px] ${textMuted} truncate`}>
              <Loader2 className="w-3 h-3 animate-spin text-[#E04A22] shrink-0" />
              <span className="truncate">{runningStep.title}</span>
            </span>
          ) : null}
        </div>

        {hasTrace ? (
          <button
            type="button"
            onClick={() => setTraceExpanded((v) => !v)}
            className={`inline-flex items-center gap-1 text-[11.5px] font-mono ${textMuted} hover:opacity-100 whitespace-nowrap`}
          >
            {traceExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <span>
              过程 · {message.steps.length} 步{message.sources.length ? ` · ${message.sources.length} 信源` : ''}
            </span>
          </button>
        ) : null}
      </div>

      {/* Collapsible Reasoning & Tool Proof-of-Work */}
      {traceExpanded && hasTrace ? (
        <div
          className={`p-3 rounded-xl border ${borderCol} ${
            isDark ? 'bg-[#14161C]' : 'bg-[#F8F7F3]'
          } space-y-2 text-[12.5px]`}
        >
          {message.thoughtSummary ? (
            <div className={`leading-relaxed whitespace-pre-wrap ${textMuted}`}>
              <div className="text-[11px] font-mono uppercase tracking-wider mb-1 opacity-70">思维摘要</div>
              {message.thoughtSummary}
            </div>
          ) : null}
          {message.steps.length > 0 ? (
            <div className="space-y-1 pt-1 border-t border-current/10">
              {message.steps.map((s) => (
                <div key={s.id} className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-medium">{s.title}</span>
                    {s.detail ? <span className={`ml-2 ${textMuted}`}>{s.detail}</span> : null}
                  </div>
                  <span
                    className={`text-[11px] font-mono shrink-0 ${
                      s.status === 'done'
                        ? 'text-[#16A34A]'
                        : s.status === 'error'
                          ? 'text-[#DC2626]'
                          : s.status === 'waiting_approval'
                            ? 'text-[#D97706]'
                            : 'text-[#E04A22]'
                    }`}
                  >
                    {s.status === 'done'
                      ? '完成'
                      : s.status === 'error'
                        ? '异常'
                        : s.status === 'waiting_approval'
                          ? '待确认'
                          : '进行中'}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={onOpenTrace}
              className="text-[11.5px] text-[#E04A22] hover:underline whitespace-nowrap"
            >
              在右侧工作台查看完整轨迹与信源 →
            </button>
          </div>
        </div>
      ) : null}

      {/* Main Editorial Content */}
      {message.errorText ? (
        <div className="p-3.5 rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/8 text-[#DC2626] text-[13.5px] leading-relaxed">
          {message.errorText}
        </div>
      ) : null}

      {message.content ? (
        <div className="space-y-2.5 text-[15px] leading-[1.68] max-w-[72ch]">
          {blocks.map((block, bIdx) => {
            if (block.type === 'code') {
              return (
                <div
                  key={bIdx}
                  className={`rounded-xl border overflow-hidden ${borderCol} ${
                    isDark ? 'bg-[#121419]' : 'bg-[#F6F5F0]'
                  }`}
                >
                  <div
                    className={`px-3 py-1.5 border-b ${borderCol} flex items-center justify-between gap-2 text-[11.5px] font-mono ${textMuted}`}
                  >
                    <span>{block.language || 'code'}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onCreateLocalArtifactFromCode(block.content, block.language || 'text')}
                        className="inline-flex items-center gap-1 text-[#E04A22] hover:underline whitespace-nowrap"
                      >
                        <Code2 className="w-3 h-3" />
                        在画布打开
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(block.content);
                            setCopiedCodeIdx(bIdx);
                            setTimeout(() => setCopiedCodeIdx(null), 1500);
                          } catch {}
                        }}
                        className="inline-flex items-center gap-1 hover:opacity-100 whitespace-nowrap"
                      >
                        {copiedCodeIdx === bIdx ? <Check className="w-3 h-3 text-[#16A34A]" /> : <Copy className="w-3 h-3" />}
                        {copiedCodeIdx === bIdx ? '已复制' : '复制'}
                      </button>
                    </div>
                  </div>
                  <pre className="p-3.5 text-[12.5px] font-mono leading-[1.6] overflow-x-auto">{block.content}</pre>
                </div>
              );
            }

            return (
              <div key={bIdx} className="space-y-2">
                {block.content.split('\n').map((line, lIdx) => {
                  const trimmed = line.trim();
                  if (!trimmed) return null;
                  if (trimmed.startsWith('### ')) {
                    return (
                      <h3 key={lIdx} className="text-[15.5px] font-semibold pt-2">
                        {renderInline(trimmed.slice(4))}
                      </h3>
                    );
                  }
                  if (trimmed.startsWith('## ')) {
                    return (
                      <h2
                        key={lIdx}
                        className="text-[17px] font-semibold pt-2.5 tracking-[-0.01em]"
                        style={{ fontFamily: "'Noto Serif SC', Georgia, serif" }}
                      >
                        {renderInline(trimmed.slice(3))}
                      </h2>
                    );
                  }
                  if (trimmed.startsWith('# ')) {
                    return (
                      <h1
                        key={lIdx}
                        className="text-[19px] font-semibold pt-2 tracking-[-0.015em]"
                        style={{ fontFamily: "'Noto Serif SC', Georgia, serif" }}
                      >
                        {renderInline(trimmed.slice(2))}
                      </h1>
                    );
                  }
                  if (/^[-*]\s+/.test(trimmed)) {
                    return (
                      <div key={lIdx} className="flex items-start gap-2.5 pl-1">
                        <span className="mt-2.5 w-1 h-1 rounded-full bg-[#E04A22] shrink-0" />
                        <p className="flex-1">{renderInline(trimmed.replace(/^[-*]\s+/, ''))}</p>
                      </div>
                    );
                  }
                  if (/^\d+\.\s+/.test(trimmed)) {
                    const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
                    if (numMatch) {
                      return (
                        <div key={lIdx} className="flex items-start gap-2 pl-0.5">
                          <span className="font-mono text-[13px] opacity-65 shrink-0 mt-0.5">{numMatch[1]}</span>
                          <p className="flex-1">{renderInline(numMatch[2])}</p>
                        </div>
                      );
                    }
                  }
                  return <p key={lIdx}>{renderInline(line)}</p>;
                })}
              </div>
            );
          })}
        </div>
      ) : message.isStreaming ? (
        <div className={`flex items-center gap-2 text-[13.5px] ${textMuted}`}>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E04A22]" />
          <span>ONE 正在思考并编排响应...</span>
        </div>
      ) : null}

      {/* Collaborative Research Plan Card */}
      {message.researchPlan ? (
        <ResearchPlanCard
          isDark={isDark}
          plan={message.researchPlan}
          messageId={message.id}
          onLaunch={onLaunchResearchPlan}
        />
      ) : null}

      {/* Human-in-the-Loop Sovereignty Approval Gate Card */}
      {message.pendingApproval ? (
        <div
          className={`mt-2 p-4 rounded-xl border space-y-2.5 ${
            message.pendingApproval.status === 'pending'
              ? 'border-[#D97706]/50 bg-[#D97706]/[0.06]'
              : `${borderCol} ${isDark ? 'bg-[#151820]' : 'bg-[#FAF9F6]'}`
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-semibold">
              <ShieldAlert className="w-4 h-4 text-[#D97706]" />
              <span>人机确认闸门 · {message.pendingApproval.toolName}</span>
            </div>
            <span className="text-[11px] font-mono">
              {message.pendingApproval.status === 'pending'
                ? '等待确认'
                : message.pendingApproval.status === 'approved'
                  ? '已批准执行'
                  : '已拒绝'}
            </span>
          </div>
          <p className={`text-[13px] leading-relaxed ${textMuted}`}>{message.pendingApproval.reason}</p>
          <pre
            className={`p-2.5 rounded-lg text-[11.5px] font-mono overflow-x-auto max-h-[160px] ${
              isDark ? 'bg-[#0E0F12] text-[#D8D7CF]' : 'bg-white text-[#222220] border border-[#E6E4DD]'
            }`}
          >
            {JSON.stringify(message.pendingApproval.args, null, 2)}
          </pre>
          {message.pendingApproval.status === 'pending' ? (
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={resolvingApproval}
                onClick={async () => {
                  setResolvingApproval(true);
                  try {
                    await onResolveApproval(message.pendingApproval!, true);
                  } finally {
                    setResolvingApproval(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#E04A22] text-white text-[12.5px] font-medium whitespace-nowrap disabled:opacity-50"
              >
                {resolvingApproval ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>批准并继续</span>
              </button>
              <button
                type="button"
                disabled={resolvingApproval}
                onClick={async () => {
                  setResolvingApproval(true);
                  try {
                    await onResolveApproval(message.pendingApproval!, false);
                  } finally {
                    setResolvingApproval(false);
                  }
                }}
                className={`px-3 py-1.5 rounded-lg border ${borderCol} text-[12.5px] font-medium whitespace-nowrap disabled:opacity-50`}
              >
                拒绝
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Embedded Artifact Launch Cards */}
      {linkedArtifacts.length > 0 ? (
        <div className="flex flex-wrap gap-2 pt-1">
          {linkedArtifacts.map((art) => (
            <button
              key={art.id}
              type="button"
              onClick={() => onOpenArtifact(art)}
              className={`inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border ${borderCol} ${
                isDark ? 'bg-[#161921] hover:bg-[#1D212B]' : 'bg-[#F8F7F3] hover:bg-[#EFECE4]'
              } text-left transition-colors`}
            >
              <FileText className="w-4 h-4 text-[#E04A22] shrink-0" />
              <div className="min-w-0">
                <div className="text-[13px] font-medium truncate max-w-[240px]">{art.title}</div>
                <div className={`text-[11px] font-mono ${textMuted}`}>
                  在右侧画布查看 · {art.kind} · v{art.version}
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : null}

      {/* Unboxed Footer Actions & Metadata */}
      {!message.isStreaming && message.content ? (
        <div className={`pt-1 flex flex-wrap items-center justify-between gap-2 text-[11.5px] ${textMuted}`}>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(message.content);
                  setCopiedMsg(true);
                  setTimeout(() => setCopiedMsg(false), 1500);
                } catch {}
              }}
              className="inline-flex items-center gap-1 hover:opacity-100 whitespace-nowrap"
            >
              {copiedMsg ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedMsg ? '已复制' : '复制'}</span>
            </button>

            <button
              type="button"
              disabled={speakingBusy}
              onClick={() => onSpeakText(message.content.slice(0, 1200))}
              className="inline-flex items-center gap-1 hover:opacity-100 disabled:opacity-40 whitespace-nowrap"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>朗读</span>
            </button>

            {onRegenerate ? (
              <button
                type="button"
                onClick={onRegenerate}
                className="inline-flex items-center gap-1 hover:opacity-100 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>重写</span>
              </button>
            ) : null}

            {message.sources.length > 0 ? (
              <button
                type="button"
                onClick={onOpenTrace}
                className="inline-flex items-center gap-1 text-[#E04A22] hover:underline whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{message.sources.length} 处来源</span>
              </button>
            ) : null}
          </div>

          {message.routeMeta ? (
            <div className="font-mono text-[11px] tabular-nums opacity-75">
              {[
                message.routeMeta.thinkingLevel ? `思考:${message.routeMeta.thinkingLevel}` : null,
                message.routeMeta.durationMs ? `${(message.routeMeta.durationMs / 1000).toFixed(1)}s` : null,
                message.routeMeta.recalledMemoriesCount ? `记忆:${message.routeMeta.recalledMemoriesCount}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
