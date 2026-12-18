/**
 * ONE Sovereign AI — Expandable Right-Side Real-Time Workbench
 * Supports:
 *  - Live sandboxed HTML/CSS/JS preview (`sandbox="allow-scripts"`, strictly no `allow-same-origin`)
 *  - Interactive SVG preview
 *  - Interactive Study Quiz runner (`kind="quiz"`)
 *  - Editorial Markdown Research Brief with clickable `[1]` citations
 *  - Code & Mermaid viewer with version history (`v1/v2/v3`), Copy, Export, TTS Read Aloud & "Iterate on Artifact"
 *  - Proof-of-Work Execution Trace & Verified Source Cards
 */
import React, { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Maximize2,
  Minimize2,
  Sparkles,
  Terminal,
  Volume2,
  X,
} from 'lucide-react';
import type { CitationSource, ExecutionStep, SovereignArtifact } from './types.ts';

interface SovereignWorkbenchProps {
  isDark: boolean;
  open: boolean;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onClose: () => void;
  activeTab: 'canvas' | 'trace';
  onSelectTab: (tab: 'canvas' | 'trace') => void;
  artifacts: SovereignArtifact[];
  activeArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  onIterateArtifact: (artifact: SovereignArtifact) => void;
  onSpeakText: (text: string) => void;
  speakingBusy: boolean;
  steps: ExecutionStep[];
  sources: CitationSource[];
}

interface QuizQuestion {
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation?: string;
}

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function downloadArtifactFile(art: SovereignArtifact) {
  const extMap: Record<string, string> = {
    html: 'html',
    svg: 'svg',
    mermaid: 'mmd',
    markdown_report: 'md',
    quiz: 'json',
    code: art.language || 'txt',
  };
  const ext = extMap[art.kind] || 'txt';
  const safeName = (art.title || 'artifact').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60);
  const blob = new Blob([art.content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}_v${art.version}.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const QuizCanvasView: React.FC<{ content: string; isDark: boolean }> = ({ content, isDark }) => {
  const parsed = useMemo(() => {
    try {
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      const data = JSON.parse(jsonMatch ? jsonMatch[0] : content);
      const questions: QuizQuestion[] = Array.isArray(data?.questions) ? data.questions : [];
      return { topic: String(data?.topic || '互动自测卷'), questions };
    } catch {
      return null;
    }
  }, [content]);

  const [picks, setPicks] = useState<Record<number, number>>({});
  if (!parsed || parsed.questions.length === 0) {
    return (
      <pre className="p-4 text-[12.5px] font-mono whitespace-pre-wrap overflow-x-auto leading-relaxed">{content}</pre>
    );
  }

  const answeredCount = Object.keys(picks).length;
  const correctCount = parsed.questions.reduce((acc, q, idx) => acc + (picks[idx] === q.answerIndex ? 1 : 0), 0);

  return (
    <div className="p-5 space-y-5 max-w-[680px] mx-auto">
      <div className="flex items-baseline justify-between gap-3 border-b pb-3 border-current/10">
        <h3 className="text-[17px] font-semibold tracking-[-0.01em]">{parsed.topic}</h3>
        <span className="text-[12px] font-mono tabular-nums opacity-70">
          已完成 {answeredCount}/{parsed.questions.length} · 正确 {correctCount}
        </span>
      </div>

      {parsed.questions.map((q, qIdx) => {
        const picked = picks[qIdx];
        const hasPicked = picked !== undefined;
        return (
          <div
            key={qIdx}
            className={`p-4 rounded-xl border space-y-3 ${
              isDark ? 'border-white/[0.09] bg-[#14161B]' : 'border-[#E6E4DD] bg-[#FAF9F6]'
            }`}
          >
            <div className="text-[14px] font-medium leading-relaxed">
              <span className="font-mono text-[#E04A22] mr-2">{qIdx + 1}.</span>
              {q.prompt}
            </div>
            <div className="space-y-2">
              {(q.options || []).map((opt, optIdx) => {
                const isSelected = picked === optIdx;
                const isCorrect = optIdx === q.answerIndex;
                let cls = isDark
                  ? 'border-white/[0.09] hover:border-white/25 bg-[#0E0F12]'
                  : 'border-[#E4E2DA] hover:border-[#141413]/30 bg-white';
                if (hasPicked && isCorrect) {
                  cls = 'border-[#16A34A] bg-[#16A34A]/10 text-[#16A34A]';
                } else if (hasPicked && isSelected && !isCorrect) {
                  cls = 'border-[#DC2626] bg-[#DC2626]/10 text-[#DC2626]';
                }
                return (
                  <button
                    key={optIdx}
                    type="button"
                    onClick={() => setPicks((prev) => ({ ...prev, [qIdx]: optIdx }))}
                    className={`w-full text-left px-3 py-2 rounded-lg border text-[13.5px] transition-colors ${cls}`}
                  >
                    <span className="font-mono mr-2 opacity-65">{String.fromCharCode(65 + optIdx)}.</span>
                    {opt}
                  </button>
                );
              })}
            </div>
            {hasPicked && q.explanation ? (
              <div className="pt-2 text-[12.5px] leading-relaxed opacity-80 border-t border-current/10">
                解析：{q.explanation}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
};

const MarkdownReportView: React.FC<{ content: string; sources: CitationSource[]; isDark: boolean }> = ({
  content,
  sources,
  isDark,
}) => {
  const lines = content.split('\n');
  const sourceByIndex = useMemo(() => {
    const map = new Map<number, CitationSource>();
    for (const s of sources) map.set(s.index, s);
    return map;
  }, [sources]);

  const renderInline = (text: string) => {
    const parts = text.split(/(\[\d+\]|\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((part, idx) => {
      const citeMatch = part.match(/^\[(\d+)\]$/);
      if (citeMatch) {
        const num = Number(citeMatch[1]);
        const src = sourceByIndex.get(num);
        if (src && isSafeHttpUrl(src.url)) {
          return (
            <a
              key={idx}
              href={src.url}
              target="_blank"
              rel="noopener noreferrer"
              title={`${src.title} (${src.domain})`}
              className="inline-flex items-center justify-center px-1 mx-0.5 text-[11px] font-mono font-semibold text-[#E04A22] hover:underline align-super"
            >
              [{num}]
            </a>
          );
        }
        return (
          <span key={idx} className="text-[11px] font-mono text-[#E04A22] align-super mx-0.5">
            [{num}]
          </span>
        );
      }
      if (part.startsWith('**') && part.endsWith('**')) {
        return (
          <strong key={idx} className="font-semibold">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code
            key={idx}
            className={`px-1.5 py-0.5 rounded text-[12.5px] font-mono ${
              isDark ? 'bg-white/[0.08]' : 'bg-black/[0.05]'
            }`}
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  return (
    <article className="px-6 py-6 max-w-[70ch] mx-auto space-y-3 text-[14.5px] leading-[1.72]">
      {lines.map((rawLine, i) => {
        const line = rawLine.trimEnd();
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (line.startsWith('# ')) {
          return (
            <h1
              key={i}
              className="text-[22px] font-semibold tracking-[-0.02em] pt-1 pb-2 border-b border-current/10"
              style={{ fontFamily: "'Noto Serif SC', Georgia, serif" }}
            >
              {line.slice(2)}
            </h1>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h2
              key={i}
              className="text-[17px] font-semibold tracking-[-0.015em] pt-3"
              style={{ fontFamily: "'Noto Serif SC', Georgia, serif" }}
            >
              {line.slice(3)}
            </h2>
          );
        }
        if (line.startsWith('### ')) {
          return (
            <h3 key={i} className="text-[15px] font-semibold pt-2">
              {line.slice(4)}
            </h3>
          );
        }
        if (/^[-*]\s+/.test(line)) {
          return (
            <div key={i} className="flex items-start gap-2.5 pl-1">
              <span className="mt-2.5 w-1 h-1 rounded-full bg-[#E04A22] shrink-0" />
              <p className="flex-1">{renderInline(line.replace(/^[-*]\s+/, ''))}</p>
            </div>
          );
        }
        if (line.startsWith('|') && line.endsWith('|')) {
          if (/^\|[\s-:|]+\|$/.test(line)) return null;
          const cells = line
            .slice(1, -1)
            .split('|')
            .map((c) => c.trim());
          return (
            <div
              key={i}
              className={`grid gap-2 px-3 py-1.5 text-[13px] border-b ${
                isDark ? 'border-white/[0.08]' : 'border-[#E6E4DD]'
              }`}
              style={{ gridTemplateColumns: `repeat(${Math.max(1, cells.length)}, minmax(0, 1fr))` }}
            >
              {cells.map((c, ci) => (
                <div key={ci} className="min-w-0 break-words">
                  {renderInline(c)}
                </div>
              ))}
            </div>
          );
        }
        return <p key={i}>{renderInline(line)}</p>;
      })}
    </article>
  );
};

export const SovereignWorkbench: React.FC<SovereignWorkbenchProps> = ({
  isDark,
  open,
  fullscreen,
  onToggleFullscreen,
  onClose,
  activeTab,
  onSelectTab,
  artifacts,
  activeArtifactId,
  onSelectArtifact,
  onIterateArtifact,
  onSpeakText,
  speakingBusy,
  steps,
  sources,
}) => {
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview');
  const [copied, setCopied] = useState(false);

  const activeArtifact = useMemo(() => {
    if (artifacts.length === 0) return null;
    return artifacts.find((a) => a.id === activeArtifactId) || artifacts[0];
  }, [artifacts, activeArtifactId]);

  const siblingVersions = useMemo(() => {
    if (!activeArtifact) return [];
    return artifacts
      .filter((a) => a.groupId === activeArtifact.groupId)
      .sort((a, b) => b.version - a.version);
  }, [artifacts, activeArtifact]);

  if (!open) return null;

  const surfaceBg = isDark ? 'bg-[#13151A]' : 'bg-[#FBFBF9]';
  const headerBg = isDark ? 'bg-[#171920]' : 'bg-[#F5F4EF]';
  const borderCol = isDark ? 'border-white/[0.09]' : 'border-[#E6E4DD]';
  const textMain = isDark ? 'text-[#F3F2EC]' : 'text-[#141413]';
  const textMuted = isDark ? 'text-[#9A9991]' : 'text-[#66655F]';

  const canRenderPreview =
    activeArtifact && ['html', 'svg', 'markdown_report', 'quiz'].includes(activeArtifact.kind);

  const handleCopy = async () => {
    if (!activeArtifact) return;
    try {
      await navigator.clipboard.writeText(activeArtifact.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <section
      className={`${
        fullscreen
          ? 'fixed inset-0 z-50'
          : 'fixed inset-x-0 bottom-0 top-12 z-30 md:static md:w-[50%] lg:w-[52%] md:max-w-[780px]'
      } flex flex-col border-l ${surfaceBg} ${borderCol} ${textMain}`}
    >
      {/* Workbench Header */}
      <div className={`px-3.5 py-2.5 border-b ${borderCol} ${headerBg} flex items-center justify-between gap-2`}>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSelectTab('canvas')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12.5px] font-medium whitespace-nowrap transition-colors ${
              activeTab === 'canvas'
                ? isDark
                  ? 'bg-white/[0.1] text-[#F3F2EC]'
                  : 'bg-white text-[#141413] border border-[#E6E4DD]'
                : `${textMuted} hover:opacity-100`
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>画布工作台</span>
            {artifacts.length > 0 ? (
              <span className="font-mono text-[11px] opacity-65 tabular-nums">{artifacts.length}</span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('trace')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12.5px] font-medium whitespace-nowrap transition-colors ${
              activeTab === 'trace'
                ? isDark
                  ? 'bg-white/[0.1] text-[#F3F2EC]'
                  : 'bg-white text-[#141413] border border-[#E6E4DD]'
                : `${textMuted} hover:opacity-100`
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>轨迹与信源</span>
            {sources.length > 0 ? (
              <span className="font-mono text-[11px] opacity-65 tabular-nums">{sources.length}</span>
            ) : null}
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleFullscreen}
            className={`p-1.5 rounded-md ${textMuted} hover:opacity-100`}
            title={fullscreen ? '退出全屏' : '全屏预览'}
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-md ${textMuted} hover:opacity-100`}
            title="收起工作台"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Canvas Tab */}
      {activeTab === 'canvas' && (
        <div className="flex-1 flex flex-col min-h-0">
          {!activeArtifact ? (
            <div className={`flex-1 flex flex-col items-center justify-center p-8 text-center ${textMuted}`}>
              <FileText className="w-7 h-7 mb-2.5 opacity-45" />
              <div className="text-[14px] font-medium mb-1">画布就绪</div>
              <p className="text-[12.5px] max-w-[300px] leading-relaxed">
                当 ONE 生成交互网页原型、SVG 图示、代码模块、深度研报或互动练习卷时，将在此实时呈现并支持迭代导出。
              </p>
            </div>
          ) : (
            <>
              {/* Artifact Toolbar */}
              <div className={`px-3.5 py-2 border-b ${borderCol} flex flex-wrap items-center justify-between gap-2`}>
                <div className="flex items-center gap-2 min-w-0">
                  {artifacts.length > 1 ? (
                    <select
                      value={activeArtifact.id}
                      onChange={(e) => onSelectArtifact(e.target.value)}
                      className={`max-w-[220px] text-[12.5px] font-medium px-2 py-1 rounded border outline-none ${
                        isDark
                          ? 'bg-[#0E0F12] border-white/[0.12] text-[#F3F2EC]'
                          : 'bg-white border-[#E2E0D8] text-[#141413]'
                      }`}
                    >
                      {artifacts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.title} (v{a.version})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-[13px] font-medium truncate max-w-[220px]">{activeArtifact.title}</span>
                  )}

                  {siblingVersions.length > 1 ? (
                    <div className="flex items-center gap-1">
                      {siblingVersions.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => onSelectArtifact(v.id)}
                          className={`px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums ${
                            v.id === activeArtifact.id
                              ? 'bg-[#E04A22] text-white'
                              : `${textMuted} hover:underline`
                          }`}
                        >
                          v{v.version}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span className={`text-[11px] font-mono ${textMuted}`}>
                      v{activeArtifact.version} · {activeArtifact.kind}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {canRenderPreview ? (
                    <button
                      type="button"
                      onClick={() => setViewMode((m) => (m === 'preview' ? 'source' : 'preview'))}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[12px] border ${borderCol} whitespace-nowrap`}
                    >
                      {viewMode === 'preview' ? <Code2 className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{viewMode === 'preview' ? '源码' : '预览'}</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => onIterateArtifact(activeArtifact)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[12px] bg-[#E04A22] text-white font-medium whitespace-nowrap"
                    title="带回输入框继续迭代修改"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>继续迭代</span>
                  </button>

                  {activeArtifact.kind === 'markdown_report' ? (
                    <button
                      type="button"
                      disabled={speakingBusy}
                      onClick={() => onSpeakText(activeArtifact.content.slice(0, 1200))}
                      className={`p-1.5 rounded border ${borderCol} ${textMuted} hover:opacity-100 disabled:opacity-40`}
                      title="朗读研报摘要"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={handleCopy}
                    className={`p-1.5 rounded border ${borderCol} ${textMuted} hover:opacity-100`}
                    title="复制内容"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadArtifactFile(activeArtifact)}
                    className={`p-1.5 rounded border ${borderCol} ${textMuted} hover:opacity-100`}
                    title="导出文件"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Artifact Viewport */}
              <div className="flex-1 min-h-0 overflow-auto">
                {viewMode === 'preview' && activeArtifact.kind === 'html' ? (
                  <iframe
                    title={activeArtifact.title}
                    sandbox="allow-scripts"
                    referrerPolicy="no-referrer"
                    srcDoc={activeArtifact.content}
                    className="w-full h-full min-h-[420px] bg-white border-0"
                  />
                ) : viewMode === 'preview' && activeArtifact.kind === 'svg' ? (
                  <iframe
                    title={activeArtifact.title}
                    sandbox=""
                    referrerPolicy="no-referrer"
                    srcDoc={`<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:${
                      isDark ? '#111318' : '#ffffff'
                    };">${activeArtifact.content}</body></html>`}
                    className="w-full h-full min-h-[380px] border-0"
                  />
                ) : viewMode === 'preview' && activeArtifact.kind === 'markdown_report' ? (
                  <MarkdownReportView content={activeArtifact.content} sources={sources} isDark={isDark} />
                ) : viewMode === 'preview' && activeArtifact.kind === 'quiz' ? (
                  <QuizCanvasView content={activeArtifact.content} isDark={isDark} />
                ) : (
                  <pre
                    className={`p-4 text-[12.5px] font-mono leading-[1.65] overflow-x-auto whitespace-pre ${
                      isDark ? 'text-[#E7E6DF]' : 'text-[#1E1E1C]'
                    }`}
                  >
                    {activeArtifact.content}
                  </pre>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Trace & Sources Tab */}
      {activeTab === 'trace' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {/* Execution Steps */}
          <div className="space-y-2">
            <div className={`text-[11px] font-mono uppercase tracking-wider ${textMuted}`}>
              实时工作证明 · {steps.length} 步
            </div>
            {steps.length === 0 ? (
              <div className={`text-[12.5px] py-4 ${textMuted}`}>发送任务后，每一步推理、检索、沙盒代码与工具调用都会在此留痕。</div>
            ) : (
              <div className="space-y-2">
                {steps.map((s) => {
                  const elapsed =
                    s.endedAt && s.startedAt ? `${((s.endedAt - s.startedAt) / 1000).toFixed(1)}s` : s.status === 'running' ? '进行中' : '';
                  const statusColor =
                    s.status === 'done'
                      ? 'text-[#16A34A]'
                      : s.status === 'error'
                        ? 'text-[#DC2626]'
                        : s.status === 'waiting_approval'
                          ? 'text-[#D97706]'
                          : 'text-[#E04A22]';
                  return (
                    <div
                      key={s.id}
                      className={`p-3 rounded-lg border ${borderCol} ${isDark ? 'bg-[#171920]' : 'bg-white'} space-y-1.5`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium">{s.title}</span>
                        <span className={`text-[11px] font-mono tabular-nums ${statusColor}`}>
                          {s.status === 'done'
                            ? '已完成'
                            : s.status === 'error'
                              ? '异常'
                              : s.status === 'waiting_approval'
                                ? '待确认'
                                : '运行中'}
                          {elapsed ? ` · ${elapsed}` : ''}
                        </span>
                      </div>
                      {s.detail ? <div className={`text-[12px] leading-relaxed ${textMuted}`}>{s.detail}</div> : null}
                      {s.inputPreview ? (
                        <pre
                          className={`p-2 rounded text-[11.5px] font-mono overflow-x-auto whitespace-pre-wrap ${
                            isDark ? 'bg-[#0E0F12] text-[#D8D7CF]' : 'bg-[#F5F4EF] text-[#222220]'
                          }`}
                        >
                          {s.inputPreview}
                        </pre>
                      ) : null}
                      {s.outputPreview ? (
                        <pre
                          className={`p-2 rounded text-[11.5px] font-mono overflow-x-auto whitespace-pre-wrap ${
                            isDark ? 'bg-[#0E0F12] text-[#A8C89E]' : 'bg-[#F2F6F0] text-[#284222]'
                          }`}
                        >
                          {s.outputPreview}
                        </pre>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Verified Sources */}
          <div className="space-y-2">
            <div className={`text-[11px] font-mono uppercase tracking-wider ${textMuted}`}>
              已核验网络信源 · {sources.length}
            </div>
            {sources.length === 0 ? (
              <div className={`text-[12.5px] py-2 ${textMuted}`}>本轮对话尚未触发外部联网引用。</div>
            ) : (
              <div className="space-y-2">
                {sources.map((src) =>
                  isSafeHttpUrl(src.url) ? (
                    <a
                      key={src.index}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`block p-3 rounded-lg border ${borderCol} ${
                        isDark ? 'bg-[#171920] hover:bg-[#1E212A]' : 'bg-white hover:bg-[#FAF9F6]'
                      } transition-colors`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-[13px] font-medium leading-snug">
                          <span className="font-mono text-[#E04A22] mr-1.5">[{src.index}]</span>
                          {src.title}
                        </div>
                        <ExternalLink className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${textMuted}`} />
                      </div>
                      <div className={`mt-1 text-[11.5px] font-mono ${textMuted}`}>{src.domain}</div>
                      {src.snippet ? <p className={`mt-1 text-[12px] leading-relaxed ${textMuted}`}>{src.snippet}</p> : null}
                    </a>
                  ) : null,
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
