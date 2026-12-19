import React, { useCallback, useRef, useState } from 'react';
import {
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronRight,
  EyeOff,
  FilePlus2,
  LogIn,
  ShieldCheck,
  Square,
  Wrench,
} from 'lucide-react';
import { authFetch, signInWithGoogle } from '../../lib/firebase.ts';

export interface StreamToolCallItem {
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
  status: 'running' | 'ok' | 'error';
  output?: Record<string, unknown> | null;
  error?: string | null;
  durationMs?: number;
}

export interface StreamCitationItem {
  id: string;
  index: number;
  docId: string;
  title: string;
  sourceUrl: string;
  snippet: string;
  score: number;
  permissionScope: string;
}

export interface ChatStreamMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: StreamToolCallItem[];
  citations?: StreamCitationItem[];
  model?: string;
  latencyMs?: number;
  tokensOut?: number;
  isTemporary?: boolean;
  error?: string;
}

interface ChatStreamProps {
  isZh?: boolean;
  isTemporary: boolean;
  onToggleTemporary: (next: boolean) => void;
  conversationId: string | null;
  onConversationIdChange: (id: string) => void;
}

export const ChatStream: React.FC<ChatStreamProps> = ({
  isZh = true,
  isTemporary,
  onToggleTemporary,
  conversationId,
  onConversationIdChange,
}) => {
  const [messages, setMessages] = useState<ChatStreamMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [activeCitation, setActiveCitation] = useState<StreamCitationItem | null>(null);
  const [ragOpen, setRagOpen] = useState(false);
  const [ragTitle, setRagTitle] = useState('');
  const [ragContent, setRagContent] = useState('');
  const [ragNotice, setRagNotice] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
      setNeedsAuth(false);
    } catch {
      setRagNotice(isZh ? '登录未完成，请重试。' : 'Sign-in cancelled.');
    }
  };

  const handleIngestRag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ragTitle.trim() || !ragContent.trim()) return;
    setRagNotice(isZh ? '正在分片写入向量知识库…' : 'Ingesting document…');
    try {
      const res = await authFetch('/api/ai/rag/ingest', {
        method: 'POST',
        body: JSON.stringify({
          title: ragTitle.trim(),
          content: ragContent.trim(),
          permissionScope: 'private',
        }),
      });
      if (res.status === 401) {
        setNeedsAuth(true);
        setRagNotice('');
        return;
      }
      const data = await res.json();
      if (data?.ok) {
        setRagTitle('');
        setRagContent('');
        setRagNotice(isZh ? `已入库 ${data.chunkCount} 个检索分片（仅本人可见）` : `Indexed ${data.chunkCount} private chunks.`);
        setTimeout(() => setRagNotice(''), 3000);
      } else {
        setRagNotice(data?.error || 'Ingest failed');
      }
    } catch {
      setRagNotice(isZh ? '网络异常，请重试。' : 'Network error');
    }
  };

  const stopStream = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  }, []);

  const sendMessage = useCallback(async () => {
    const prompt = input.trim();
    if (!prompt || streaming) return;

    const userMsg: ChatStreamMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: prompt,
      isTemporary,
    };
    const assistantId = `a_${Date.now()}`;
    const assistantPlaceholder: ChatStreamMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      toolCalls: [],
      citations: [],
      isTemporary,
    };

    const historyPayload = messages.slice(-10).map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setInput('');
    setStreaming(true);
    setNeedsAuth(false);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    let streamId = '';
    let lastEventId = 0;

    const consumeEvent = (eventName: string, data: any) => {
      if (data?.stream_id) streamId = String(data.stream_id);
      if (eventName === 'delta' && typeof data?.text === 'string') {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + data.text } : m)),
        );
      } else if (eventName === 'tool_call') {
        const call: StreamToolCallItem = {
          callId: String(data.call_id || Date.now()),
          name: String(data.name || 'tool'),
          arguments: (data.arguments && typeof data.arguments === 'object' ? data.arguments : {}) as Record<string, unknown>,
          status: 'running',
        };
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, toolCalls: [...(m.toolCalls || []), call] } : m)),
        );
      } else if (eventName === 'tool_result') {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== assistantId) return m;
            const updated = (m.toolCalls || []).map((tc) =>
              tc.callId === String(data.call_id)
                ? {
                    ...tc,
                    status: data.ok ? ('ok' as const) : ('error' as const),
                    output: data.output ?? null,
                    error: data.error ?? null,
                    durationMs: Number(data.duration_ms || 0),
                  }
                : tc,
            );
            return { ...m, toolCalls: updated };
          }),
        );
      } else if (eventName === 'citation' && data?.citation) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, citations: [...(m.citations || []), data.citation as StreamCitationItem] }
              : m,
          ),
        );
      } else if (eventName === 'error') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, error: String(data?.message || 'Stream error') } : m,
          ),
        );
      } else if (eventName === 'done') {
        if (typeof data?.conversation_id === 'string' && !isTemporary) {
          onConversationIdChange(data.conversation_id);
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  model: data?.model,
                  latencyMs: Number(data?.latency_ms || 0),
                  tokensOut: Number(data?.tokens_out || 0),
                }
              : m,
          ),
        );
      }
    };

    const parseSseResponse = async (response: Response) => {
      if (!response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = 'message';
      let currentData = '';

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          if (line.startsWith('id:')) {
            const parsedId = Number(line.slice(3).trim());
            if (Number.isFinite(parsedId)) lastEventId = parsedId;
          } else if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            currentData += (currentData ? '\n' : '') + line.slice(5).trim();
          } else if (line === '') {
            if (currentData) {
              try {
                consumeEvent(currentEvent, JSON.parse(currentData));
              } catch {}
            }
            currentEvent = 'message';
            currentData = '';
          }
        }
      }
    };

    try {
      const res = await authFetch('/api/ai/chat/stream', {
        method: 'POST',
        signal: ctrl.signal,
        body: JSON.stringify({
          conversationId: !isTemporary && conversationId ? conversationId : undefined,
          message: prompt,
          isTemporary,
          tier: 'fast',
          enableTools: true,
          enableRag: true,
          history: historyPayload,
        }),
      });

      if (res.status === 401) {
        setNeedsAuth(true);
        setMessages((prev) => prev.filter((m) => m.id !== assistantId));
        return;
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, error: String(errJson?.error || `HTTP ${res.status}`) }
              : m,
          ),
        );
        return;
      }

      streamId = res.headers.get('X-AI-Stream-Id') || '';
      await parseSseResponse(res);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        // Attempt Last-Event-ID replay once on transient network drop
        if (streamId) {
          try {
            const replayRes = await authFetch(
              `/api/ai/chat/stream/${encodeURIComponent(streamId)}/replay?lastEventId=${lastEventId}`,
              { headers: { 'Last-Event-ID': String(lastEventId) } },
            );
            if (replayRes.ok) {
              await parseSseResponse(replayRes);
              return;
            }
          } catch {}
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, error: String(err?.message || '连接中断') } : m,
          ),
        );
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  }, [conversationId, input, isTemporary, messages, onConversationIdChange, streaming]);

  return (
    <div className="flex h-full flex-col bg-[#FFFFFF] text-[#111827] dark:bg-[#0D0E10] dark:text-[#F3F4F6]">
      {/* Compact Top Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] px-4 py-2.5 dark:border-[#27272A]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleTemporary(!isTemporary)}
            className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors ${
              isTemporary
                ? 'border-[#D97706]/40 bg-[#D97706]/10 text-[#B45309] dark:text-[#FBBF24]'
                : 'border-[#E5E7EB] bg-transparent text-[#6B7280] hover:text-[#111827] dark:border-[#27272A] dark:text-[#9CA3AF]'
            }`}
          >
            <EyeOff className="h-3.5 w-3.5 shrink-0" />
            <span>{isTemporary ? (isZh ? '临时无痕中（不落库）' : 'Temporary (No DB)') : (isZh ? '开启临时无痕' : 'Temporary Chat')}</span>
          </button>

          <button
            type="button"
            onClick={() => setRagOpen((v) => !v)}
            className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E5E7EB] px-2.5 text-xs font-medium text-[#4B5563] transition-colors hover:bg-[#F3F4F6] dark:border-[#27272A] dark:text-[#D1D5DB] dark:hover:bg-[#17181C]"
          >
            <FilePlus2 className="h-3.5 w-3.5 shrink-0" />
            <span>{isZh ? '私域知识入库' : 'Add RAG Doc'}</span>
          </button>
        </div>

        <span className="inline-flex items-center gap-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#16A34A]" />
          <span>{isZh ? 'SSE · 租户隔离' : 'SSE · Isolated'}</span>
        </span>
      </div>

      {/* Optional Private RAG Ingest Box */}
      {ragOpen && (
        <form
          onSubmit={handleIngestRag}
          className="space-y-2 border-b border-[#E5E7EB] bg-[#F9FAFB] px-4 py-3 dark:border-[#27272A] dark:bg-[#141519]"
        >
          <input
            type="text"
            value={ragTitle}
            onChange={(e) => setRagTitle(e.target.value)}
            placeholder={isZh ? '文档标题（如：阿拉伯语动词词根笔记）' : 'Document title'}
            className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs text-[#111827] outline-none focus:border-[#111827] dark:border-[#27272A] dark:bg-[#0D0E10] dark:text-[#F3F4F6]"
          />
          <textarea
            rows={2}
            value={ragContent}
            onChange={(e) => setRagContent(e.target.value)}
            placeholder={isZh ? '粘贴要索引的私有笔记内容，提问时将自动混合检索并附带引用角标…' : 'Paste notes for private hybrid RAG search…'}
            className="w-full resize-none rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs text-[#111827] outline-none focus:border-[#111827] dark:border-[#27272A] dark:bg-[#0D0E10] dark:text-[#F3F4F6]"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#6B7280]">{ragNotice}</span>
            <button
              type="submit"
              className="min-h-[34px] rounded-lg bg-[#111827] px-3 text-xs font-medium text-white dark:bg-[#F3F4F6] dark:text-[#111827]"
            >
              {isZh ? '分片写入知识库' : 'Index Document'}
            </button>
          </div>
        </form>
      )}

      {/* Auth Gate Banner if Unauthenticated */}
      {needsAuth && (
        <div className="flex items-center justify-between gap-3 border-b border-[#D97706]/30 bg-[#D97706]/10 px-4 py-2.5 text-xs text-[#92400E] dark:text-[#FCD34D]">
          <span>{isZh ? '请先登录账号以访问托管 PostgreSQL 会话、私域 RAG 与工具网关。' : 'Sign in to use persistent conversations and RAG.'}</span>
          <button
            type="button"
            onClick={handleSignIn}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#111827] px-3 text-xs font-medium text-white dark:bg-white dark:text-[#111827]"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>{isZh ? 'Google 登录' : 'Sign in'}</span>
          </button>
        </div>
      )}

      {/* Message Stream */}
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <p className="text-sm font-medium text-[#111827] dark:text-[#F3F4F6]">
              {isZh ? '流式对话 · 受控工具 · 混合检索' : 'Streaming Core · Tools · Hybrid RAG'}
            </p>
            <p className="mt-1 max-w-xs text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              {isZh
                ? '支持逐字 SSE 增量输出、Zod 强校验工具折叠卡、私有知识引用角标与一键无痕会话。'
                : 'SSE streaming with collapsible tool executions, grounded citations, and temporary mode.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div
                className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-[#111827] text-white dark:bg-[#F3F4F6] dark:text-[#111827]'
                    : 'border border-[#E5E7EB] bg-[#F9FAFB] text-[#111827] dark:border-[#27272A] dark:bg-[#141519] dark:text-[#F3F4F6]'
                }`}
              >
                {/* Collapsible Tool Execution Cards */}
                {msg.toolCalls && msg.toolCalls.length > 0 && (
                  <div className="mb-2 space-y-1.5">
                    {msg.toolCalls.map((tc) => {
                      const isOpen = Boolean(expandedTools[tc.callId]);
                      return (
                        <div
                          key={tc.callId}
                          className="rounded-xl border border-[#E5E7EB] bg-white text-xs dark:border-[#27272A] dark:bg-[#0D0E10]"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTools((prev) => ({ ...prev, [tc.callId]: !prev[tc.callId] }))
                            }
                            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left"
                          >
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <Wrench className="h-3.5 w-3.5 text-[#6B7280]" />
                              <span>{tc.name}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  tc.status === 'ok'
                                    ? 'bg-[#16A34A]/10 text-[#16A34A]'
                                    : tc.status === 'error'
                                      ? 'bg-[#DC2626]/10 text-[#DC2626]'
                                      : 'bg-[#D97706]/10 text-[#D97706]'
                                }`}
                              >
                                {tc.status === 'ok' ? 'OK' : tc.status === 'error' ? 'DEGRADED' : 'RUN'}
                              </span>
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[#6B7280]">
                              {tc.durationMs ? `${tc.durationMs}ms` : ''}
                              {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                            </span>
                          </button>
                          {isOpen && (
                            <pre className="overflow-x-auto border-t border-[#E5E7EB] p-2 font-mono text-[11px] text-[#4B5563] dark:border-[#27272A] dark:text-[#9CA3AF]">
                              {JSON.stringify({ args: tc.arguments, output: tc.output, error: tc.error }, null, 2)}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Streamed Text Content */}
                <div className="whitespace-pre-wrap break-words">
                  {msg.content || (streaming && msg.role === 'assistant' ? '…' : '')}
                </div>

                {/* Error Notice */}
                {msg.error && (
                  <p className="mt-2 rounded-lg bg-[#DC2626]/10 px-2.5 py-1.5 text-xs text-[#DC2626]">
                    {msg.error}
                  </p>
                )}

                {/* Grounded Citation Chips */}
                {msg.citations && msg.citations.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#E5E7EB] pt-2 dark:border-[#27272A]">
                    {msg.citations.map((cit) => (
                      <button
                        key={cit.id}
                        type="button"
                        onClick={() => setActiveCitation((cur) => (cur?.id === cit.id ? null : cit))}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] font-medium text-[#374151] transition-colors hover:border-[#111827] dark:border-[#27272A] dark:bg-[#0D0E10] dark:text-[#D1D5DB]"
                      >
                        <BookOpen className="h-3 w-3" />
                        <span className="font-mono tabular-nums">[{cit.index}]</span>
                        <span className="max-w-[140px] truncate">{cit.title}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Compact Footer Metadata */}
                {msg.role === 'assistant' && msg.latencyMs ? (
                  <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] tabular-nums text-[#9CA3AF]">
                    <span>{msg.model || 'gemini-helium'}</span>
                    <span>·</span>
                    <span>{msg.latencyMs}ms</span>
                    {msg.isTemporary && <span>· 无痕</span>}
                  </div>
                ) : null}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Active Citation Preview */}
      {activeCitation && (
        <div className="border-t border-[#E5E7EB] bg-[#F9FAFB] px-4 py-2.5 text-xs dark:border-[#27272A] dark:bg-[#141519]">
          <div className="flex items-center justify-between">
            <span className="font-semibold">
              [{activeCitation.index}] {activeCitation.title}
            </span>
            <button
              type="button"
              onClick={() => setActiveCitation(null)}
              className="text-[11px] text-[#6B7280] hover:text-[#111827] dark:hover:text-white"
            >
              {isZh ? '收起' : 'Close'}
            </button>
          </div>
          <p className="mt-1 line-clamp-3 text-[#4B5563] dark:text-[#9CA3AF]">{activeCitation.snippet}</p>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-[#E5E7EB] p-3 dark:border-[#27272A]">
        <div className="flex items-end gap-2 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-2 dark:border-[#27272A] dark:bg-[#141519]">
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            placeholder={
              isTemporary
                ? isZh
                  ? '临时无痕提问（不写入数据库与记忆）…'
                  : 'Ask in temporary mode…'
                : isZh
                  ? '输入问题（自动触发混合检索与受控工具）…'
                  : 'Ask anything with tools & RAG…'
            }
            className="max-h-28 flex-1 resize-none bg-transparent px-1.5 py-1 text-sm outline-none"
          />
          {streaming ? (
            <button
              type="button"
              onClick={stopStream}
              aria-label="Stop"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#DC2626] text-white"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void sendMessage()}
              disabled={!input.trim()}
              aria-label="Send"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#111827] text-white disabled:opacity-40 dark:bg-[#F3F4F6] dark:text-[#111827]"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
