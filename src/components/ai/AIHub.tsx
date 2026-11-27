import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Language } from '../../types/index.ts';
import {
  readAIStream,
  type AIRecalledMemorySummary,
  type AIResearchSource,
  type AIWorkspaceAction,
} from '../../utils/aiStream.ts';
import { getAiProfileKey } from '../../utils/aiProfile.ts';
import { loadAIConversationHistory, saveAIConversationHistory } from '../../utils/aiSessionHistory.ts';
import { analyzeDialogueEmotion, buildExpressivePhrases } from '../../utils/emotionEngine.ts';
import {
  playNormalizedArrayBuffer,
  playNormalizedBase64Audio,
  stopSteadyVoice,
  unlockSteadyVoiceAudio,
} from '../../utils/steadyVoicePlayer.ts';
import { OneAiAdminConsole } from './OneAiAdminConsole.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { AudioLiveClient } from './audioLiveClient.ts';
import {
  AiWorkspaceDock,
  type WorkspaceActivityPanel,
  type WorkspaceSearchResult,
  type WorkspaceTab,
} from './AiWorkspaceDock.tsx';
import { apiUrl, wsUrl } from '../../apiBase.ts';
import { getCompanionEdition, getMemberCompanionEdition, type MemberCompanionGender } from './companionEditions.ts';
import { sanitizeAiPlainReply } from '../../utils/aiPlainText.ts';
import {
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Edit3,
  FileCode2,
  Globe,
  ImagePlus,
  Languages,
  Laptop,
  Loader2,
  Mic,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

interface AIHubProps {
  lang: Language;
  memberNumber?: string;
  isBoss?: boolean;
  onBack?: () => void;
}

type AiCapabilityMode = 'general' | 'deep' | 'research' | 'code' | 'translate';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  model?: string;
  mode?: AiCapabilityMode;
  timestamp: string;
  tokens?: number;
  recalledMemories?: AIRecalledMemorySummary[];
  sources?: AIResearchSource[];
  createdFile?: { name: string; downloadUrl: string; size?: number };
  savedCount?: number;
}

interface MemoryItem {
  id: string;
  category: 'goal' | 'project' | 'habit' | 'preference' | 'decision' | 'fact' | 'relationship';
  summary: string;
  importance: number;
  timesRecalled: number;
  updatedAt: number;
}

const SESSION_STORAGE_KEY = 'earth-one-ai-hub-session:v1';

const CATEGORY_LABELS: Record<MemoryItem['category'], { zh: string; en: string }> = {
  goal: { zh: '目标', en: 'Goal' },
  project: { zh: '项目', en: 'Project' },
  habit: { zh: '习惯', en: 'Habit' },
  preference: { zh: '偏好', en: 'Pref' },
  decision: { zh: '决策', en: 'Decision' },
  fact: { zh: '背景', en: 'Fact' },
  relationship: { zh: '关系', en: 'Relation' },
};

function createLocalSessionId(): string {
  return `hub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function guessExtFromCodeLang(langTag: string): string {
  const clean = langTag.trim().toLowerCase();
  if (clean === 'html' || clean === 'htm') return 'html';
  if (clean === 'svg') return 'svg';
  if (clean === 'js' || clean === 'javascript') return 'js';
  if (clean === 'ts' || clean === 'typescript') return 'ts';
  if (clean === 'tsx') return 'tsx';
  if (clean === 'jsx') return 'jsx';
  if (clean === 'py' || clean === 'python') return 'py';
  if (clean === 'json') return 'json';
  if (clean === 'css') return 'css';
  if (clean === 'sql') return 'sql';
  if (clean === 'md' || clean === 'markdown') return 'md';
  if (clean === 'sh' || clean === 'bash') return 'sh';
  return 'txt';
}

function normalizeUserBrowserInput(raw: string): { url?: string; query?: string } {
  const clean = raw.trim();
  if (!clean) return {};
  if (/^https?:\/\//i.test(clean)) return { url: clean };
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|dev|ai|cn|edu|gov|app|co|me|wiki|tv)(?:\/[^\s]*)?$/i.test(clean)) {
    return { url: `https://${clean}` };
  }
  return { query: clean };
}

const stripAiTags = (t: string, preserveCodeBlocks = true) =>
  sanitizeAiPlainReply(String(t || ''), { preserveCodeBlocks });

/** Clean structured renderer for assistant prose & fenced code blocks with 1-click Mini Computer save/preview. */
const FormattedMessageContent: React.FC<{
  text: string;
  isZh: boolean;
  onSaveCodeToComputer?: (code: string, codeLang: string) => void;
}> = ({ text, isZh, onSaveCodeToComputer }) => {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [savedIdx, setSavedIdx] = useState<number | null>(null);
  const parts = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-[15px] leading-[1.78] break-words">
      {parts.map((part, idx) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const inner = part.slice(3, -3);
          const firstNl = inner.indexOf('\n');
          const codeLang = firstNl > -1 ? inner.slice(0, firstNl).trim() : '';
          const codeBody = firstNl > -1 ? inner.slice(firstNl + 1) : inner;
          const isHtmlOrJs = /^(html|htm|svg|js|javascript)$/i.test(codeLang);
          return (
            <div key={idx} className="overflow-hidden rounded-2xl border border-[var(--color-one-border)] bg-[#141c24] text-[#eef2f6]">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2 text-[11px] text-[#9aa8b8]">
                <span className="font-mono">{codeLang || 'code'}</span>
                <div className="flex items-center gap-1.5">
                  {onSaveCodeToComputer && (
                    <button
                      type="button"
                      onClick={() => {
                        onSaveCodeToComputer(codeBody, codeLang);
                        setSavedIdx(idx);
                        setTimeout(() => setSavedIdx(null), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-sky-500/20 px-2 py-0.5 text-[11px] text-sky-200 hover:bg-sky-500/30 cursor-pointer"
                    >
                      {savedIdx === idx ? <Check className="h-3 w-3 text-emerald-300" /> : <Laptop className="h-3 w-3" />}
                      <span>
                        {savedIdx === idx
                          ? isZh ? '已打开' : 'Opened'
                          : isHtmlOrJs
                            ? isZh ? '在小电脑运行' : 'Run in Computer'
                            : isZh ? '存到小电脑' : 'Save to Computer'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        void navigator.clipboard.writeText(codeBody);
                        setCopiedIdx(idx);
                        setTimeout(() => setCopiedIdx(null), 1800);
                      } catch {}
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[#cfd8e3] hover:bg-white/10 cursor-pointer"
                  >
                    {copiedIdx === idx ? <Check className="h-3 w-3 text-[#52b798]" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedIdx === idx ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
                  </button>
                </div>
              </div>
              <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-6">
                <code>{codeBody}</code>
              </pre>
            </div>
          );
        }
        const trimmed = part.trim();
        if (!trimmed) return null;
        return (
          <div key={idx} className="whitespace-pre-wrap">
            {part}
          </div>
        );
      })}
    </div>
  );
};

export const AIHub: React.FC<AIHubProps> = ({ lang, memberNumber, isBoss, onBack }) => {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const hubCompanionEdition = getCompanionEdition(memberNumber, isBoss)
    ?? getMemberCompanionEdition((() => { try { return localStorage.getItem('eo-member-companion-gender') as MemberCompanionGender | null; } catch { return null; } })());
  const isZh = lang === 'zh';

  const [sessionId, setSessionId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(SESSION_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {}
    const fresh = createLocalSessionId();
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, fresh);
    } catch {}
    return fresh;
  });

  const [capabilityMode, setCapabilityMode] = useState<AiCapabilityMode>('general');
  const [promptInput, setPromptInput] = useState('');
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  const [strictPrivacyMode, setStrictPrivacyMode] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [voiceOutput, setVoiceOutput] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [liveVoiceActive, setLiveVoiceActive] = useState(false);
  const [livePhase, setLivePhase] = useState<'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'error'>('idle');
  const [liveStatusNote, setLiveStatusNote] = useState('');
  const [liveMuted, setLiveMuted] = useState(false);
  const [liveEnergy, setLiveEnergy] = useState({ input: 0, output: 0 });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showAdminConsole, setShowAdminConsole] = useState(false);

  const [showMemoryDrawer, setShowMemoryDrawer] = useState(false);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryCategory, setNewMemoryCategory] = useState<MemoryItem['category']>('preference');
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryText, setEditingMemoryText] = useState('');
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});

  // Built-in Mini Browser & Mini Computer Workspace state
  const [workspaceOpen, setWorkspaceOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1180 : false
  );
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('browser');
  const [workspaceExpanded, setWorkspaceExpanded] = useState(false);
  const [browserUrl, setBrowserUrl] = useState('');
  const [browserHistory, setBrowserHistory] = useState<string[]>([]);
  const [browserHistoryIdx, setBrowserHistoryIdx] = useState(-1);
  const [browserSearchResults, setBrowserSearchResults] = useState<WorkspaceSearchResult[]>([]);
  const [browserSearching, setBrowserSearching] = useState(false);
  const [browserSearchQuery, setBrowserSearchQuery] = useState('');
  const [workPanel, setWorkPanel] = useState<WorkspaceActivityPanel | null>(null);
  const [activeFileName, setActiveFileName] = useState<string | null>(null);
  const [fileRefreshTick, setFileRefreshTick] = useState(0);
  const [workspaceFileCount, setWorkspaceFileCount] = useState(0);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const requestAbortRef = useRef<AbortController | null>(null);
  const hubTtsAbortRef = useRef<AbortController | null>(null);
  const liveActiveRef = useRef(false);
  const livePhaseRef = useRef<'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'error'>('idle');
  const liveMutedRef = useRef(false);
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveAudioRef = useRef<AudioLiveClient | null>(null);
  const liveEngineRef = useRef<'none' | 'gemini-live' | 'fallback'>('none');
  const liveSpeechRecRef = useRef<any>(null);
  const liveSpeechTimerRef = useRef<number | null>(null);
  const liveSpeechBufferRef = useRef('');
  const liveRecorderStopRef = useRef<(() => void) | null>(null);
  const liveInputMsgIdRef = useRef<string | null>(null);
  const liveOutputMsgIdRef = useRef<string | null>(null);
  const liveSuppressUntilRef = useRef(0);
  const liveBargeGuardUntilRef = useRef(0);
  const liveTurnBusyRef = useRef(false);
  const liveCheckIdleTimerRef = useRef<number | null>(null);
  const isSpeakingRef = useRef(false);
  livePhaseRef.current = livePhase;
  liveMutedRef.current = liveMuted;
  isSpeakingRef.current = isSpeaking;

  const [messages, setMessages] = useState<Message[]>(() => {
    const saved = loadAIConversationHistory('earth-one-ai-hub:v1', (value): value is Message =>
      !!value && typeof value === 'object' &&
      typeof (value as Message).id === 'string' &&
      ((value as Message).role === 'user' || (value as Message).role === 'assistant') &&
      typeof (value as Message).content === 'string' &&
      typeof (value as Message).timestamp === 'string'
    );
    return saved.filter((m) => m.id !== 'msg_welcome' && !m.id.startsWith('msg_init_'));
  });

  useEffect(() => {
    saveAIConversationHistory('earth-one-ai-hub:v1', messages);
  }, [messages]);

  useEffect(() => {
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    } catch {}
  }, [sessionId]);

  const fetchMemories = useCallback(async () => {
    setMemoryLoading(true);
    try {
      const profileKey = getAiProfileKey();
      const res = await fetch(`/api/ai/memories?profileKey=${encodeURIComponent(profileKey)}`);
      const d = await res.json().catch(() => null);
      if (d?.success && Array.isArray(d.memories)) {
        setMemories(d.memories);
      }
    } catch {
    } finally {
      setMemoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMemories();
  }, [fetchMemories]);

  useEffect(() => {
    if (showMemoryDrawer) void fetchMemories();
  }, [showMemoryDrawer, fetchMemories]);

  useEffect(() => {
    fetch('/api/one-ai/quota')
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) setIsAdmin(Boolean(d.isAdmin));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!sessionId || messages.length > 0) return;
    fetch(`/api/ai/sessions/${encodeURIComponent(sessionId)}/messages?profileKey=${encodeURIComponent(getAiProfileKey())}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.success && Array.isArray(d.messages) && d.messages.length > 0) {
          setMessages(
            d.messages.map((m: any) => ({
              id: m.id,
              role: m.role === 'user' ? 'user' : 'assistant',
              content: m.content,
              model: m.model || 'ONE AI',
              timestamp: m.createdAt
                ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : isZh ? '历史' : 'History',
            }))
          );
        }
      })
      .catch(() => {});
  }, [isZh, sessionId, messages.length]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const speakText = (text: string): Promise<void> => {
    unlockSteadyVoiceAudio();
    hubTtsAbortRef.current?.abort();
    hubTtsAbortRef.current = new AbortController();
    const signal = hubTtsAbortRef.current.signal;
    try {
      stopSteadyVoice();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch {}

    const clean = stripAiTags(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!clean) return Promise.resolve();
    if (liveMutedRef.current) return Promise.resolve();
    setIsSpeaking(true);
    isSpeakingRef.current = true;
    const spokenText = clean.slice(0, 360);
    const analysis = analyzeDialogueEmotion('', spokenText);

    const playBrowserFallback = (): Promise<void> =>
      new Promise((resolve) => {
        if (!('speechSynthesis' in window) || signal.aborted) {
          resolve();
          return;
        }
        try {
          const utt = new SpeechSynthesisUtterance(spokenText.slice(0, 240));
          utt.lang = isZh ? 'zh-CN' : 'en-US';
          utt.volume = 0.88;
          utt.onend = () => resolve();
          utt.onerror = () => resolve();
          window.speechSynthesis.speak(utt);
        } catch {
          resolve();
        }
      });

    return (async () => {
      try {
        const res = await fetch('/api/ai/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: spokenText, lang: isZh ? 'zh' : 'en', voiceName: hubCompanionEdition.voiceName || 'Kore' }),
          signal,
        });
        if (res.ok && !signal.aborted) {
          const data = await res.json();
          if (data?.audioBase64 && !signal.aborted) {
            const played = await playNormalizedBase64Audio(
              data.audioBase64,
              data.mimeType || 'audio/wav',
              () => !signal.aborted
            );
            if (played) return;
          }
        }
      } catch {
        if (signal.aborted) return;
      }

      const phrases = buildExpressivePhrases(spokenText.slice(0, 260), analysis, 'audio');
      for (const p of phrases) {
        if (signal.aborted) return;
        try {
          const r = await fetch(`/api/ai/tts?text=${encodeURIComponent(p.text)}&lang=${isZh ? 'zh' : 'en'}&spd=5`, { signal });
          if (!r.ok) {
            await playBrowserFallback();
            return;
          }
          const buf = await r.arrayBuffer();
          await playNormalizedArrayBuffer(buf, r.headers.get('content-type') || 'audio/mpeg', () => !signal.aborted);
        } catch {
          if (!signal.aborted) await playBrowserFallback();
          return;
        }
      }
    })().finally(() => {
      if (!signal.aborted) {
        setIsSpeaking(false);
        isSpeakingRef.current = false;
      }
    });
  };

  const handleCopy = (id: string, text: string) => {
    try {
      const clean = stripAiTags(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      void navigator.clipboard.writeText(clean);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {}
  };

  const handleAbort = () => {
    requestAbortRef.current?.abort();
    requestAbortRef.current = null;
    setIsLoading(false);
    setStreamingMessageId(null);
  };

  const handleImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const picked = Array.from(files).slice(0, Math.max(0, 4 - attachedImages.length));
    for (const file of picked) {
      if (!file.type.startsWith('image/') || file.size > 4_000_000) continue;
      const dataUrl = await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });
      if (dataUrl) setAttachedImages((prev) => (prev.length < 4 ? [...prev, dataUrl] : prev));
    }
  };

  const navigateMiniBrowser = useCallback(async (rawInput: string, openDock = true) => {
    const parsed = normalizeUserBrowserInput(rawInput);
    if (openDock) {
      setWorkspaceOpen(true);
      setWorkspaceTab('browser');
    }
    if (parsed.url) {
      const nextUrl = parsed.url;
      setBrowserUrl(nextUrl);
      setBrowserSearchQuery('');
      setBrowserHistory((prev) => {
        const sliced = browserHistoryIdx >= 0 ? prev.slice(0, browserHistoryIdx + 1) : [];
        if (sliced[sliced.length - 1] === nextUrl) return sliced;
        const next = [...sliced, nextUrl].slice(-25);
        setBrowserHistoryIdx(next.length - 1);
        return next;
      });
      return;
    }
    if (parsed.query) {
      const q = parsed.query;
      setBrowserUrl('');
      setBrowserSearchQuery(q);
      setBrowserSearching(true);
      try {
        const res = await fetch(
          apiUrl(`/api/browser/search?q=${encodeURIComponent(q)}&lang=${isZh ? 'zh' : 'en'}`)
        );
        const data = await res.json().catch(() => null);
        if (data?.success && Array.isArray(data.results)) {
          setBrowserSearchResults(
            data.results.map((r: any) => ({
              title: String(r.title || r.url || ''),
              url: String(r.url || ''),
              snippet: typeof r.snippet === 'string' ? r.snippet : '',
            })).filter((r: WorkspaceSearchResult) => /^https?:\/\//i.test(r.url))
          );
        } else {
          setBrowserSearchResults([]);
        }
      } catch {
        setBrowserSearchResults([]);
      } finally {
        setBrowserSearching(false);
      }
    }
  }, [browserHistoryIdx, isZh]);

  const handleBrowserBack = useCallback(() => {
    if (browserHistoryIdx <= 0) return;
    const nextIdx = browserHistoryIdx - 1;
    setBrowserHistoryIdx(nextIdx);
    setBrowserUrl(browserHistory[nextIdx] || '');
  }, [browserHistory, browserHistoryIdx]);

  const handleBrowserForward = useCallback(() => {
    if (browserHistoryIdx < 0 || browserHistoryIdx >= browserHistory.length - 1) return;
    const nextIdx = browserHistoryIdx + 1;
    setBrowserHistoryIdx(nextIdx);
    setBrowserUrl(browserHistory[nextIdx] || '');
  }, [browserHistory, browserHistoryIdx]);

  const handleBrowserHome = useCallback(() => {
    setBrowserUrl('');
    setBrowserSearchQuery('');
    setBrowserSearchResults([]);
  }, []);

  const handleSaveCodeBlockToComputer = useCallback(async (code: string, codeLang: string) => {
    const ext = guessExtFromCodeLang(codeLang);
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    const fileName = `snippet-${stamp}.${ext}`;
    try {
      const res = await fetch(apiUrl('/api/ai/files'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fileName,
          content: code,
          profileKey: getAiProfileKey(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success && data.file?.name) {
        setActiveFileName(data.file.name);
        setFileRefreshTick((t) => t + 1);
        setWorkspaceOpen(true);
        setWorkspaceTab('computer');
      }
    } catch {}
  }, []);

  const applyWorkspaceAction = useCallback((action?: AIWorkspaceAction, sources?: AIResearchSource[]) => {
    if (action?.createdFile?.name) {
      setActiveFileName(action.createdFile.name);
      setFileRefreshTick((t) => t + 1);
      setWorkspaceOpen(true);
      setWorkspaceTab('computer');
    }
    if (action?.openUrl) {
      void navigateMiniBrowser(action.openUrl, !action?.createdFile?.name);
    } else if (action?.searchQuery) {
      if (Array.isArray(sources) && sources.length > 0) {
        setBrowserSearchQuery(action.searchQuery);
        setBrowserSearchResults(sources.map((s) => ({ title: s.title, url: s.url })));
        if (!action?.createdFile?.name) {
          setBrowserUrl('');
          setWorkspaceOpen(true);
          setWorkspaceTab('browser');
        }
      } else {
        void navigateMiniBrowser(action.searchQuery, !action?.createdFile?.name);
      }
    }
  }, [navigateMiniBrowser]);

  const handleSend = async (
    overrideText?: string,
    overrideMode?: AiCapabilityMode,
    options?: { forceSpeak?: boolean }
  ): Promise<string> => {
    const textToSend = (overrideText ?? promptInput).trim();
    const imagesToSend = overrideText ? [] : attachedImages;
    const activeMode = overrideMode || capabilityMode;
    if ((!textToSend && imagesToSend.length === 0) || isLoading) return '';
    if (!overrideText) {
      setPromptInput('');
      setAttachedImages([]);
      if (inputRef.current) inputRef.current.style.height = 'auto';
    }
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: Message = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: textToSend || (isZh ? '[已发送图片]' : '[Image attached]'),
      images: imagesToSend.length > 0 ? imagesToSend : undefined,
      mode: activeMode,
      timestamp: nowTime,
    };

    const modePrefixMap: Record<AiCapabilityMode, string> = {
      general: '',
      deep: isZh ? '请进行深度思考并给出结构化、可执行的结论：\n' : 'Think deeply and provide a structured, actionable answer:\n',
      research: isZh ? '请结合最新联网检索结果给出有明确来源的调研结论：\n' : 'Research online and provide a well-sourced synthesis:\n',
      code: isZh ? '请作为资深架构师给出严谨的技术方案与可运行代码（若需直接保存成文件请附带 [[CREATE_FILE:文件名]]...[[/CREATE_FILE]]）：\n' : 'Act as a senior architect and provide rigorous production code (include [[CREATE_FILE:filename]]...[[/CREATE_FILE]] when saving to workspace):\n',
      translate: isZh ? '请进行高质量翻译/润色，并在需要时解释关键用词：\n' : 'Provide high-quality translation/polish and explain key wording when needed:\n',
    };
    const promptPrefix = modePrefixMap[activeMode];

    const looksLikeWebTask =
      activeMode === 'research' ||
      /(https?:\/\/|查一下|查一查|搜一下|搜索|上网|打开浏览器|小浏览器|打开百度|打开知乎|打开维基|打开github|最新|新闻|帮我找|调研)/i.test(textToSend);
    if (looksLikeWebTask) {
      setWorkPanel({
        query: textToSend.slice(0, 80),
        steps: [isZh ? `正在联网检索「${textToSend.slice(0, 40)}」…` : `Researching "${textToSend.slice(0, 40)}"…`],
        results: [],
        done: false,
      });
    }

    const priorMessages = messages.slice(-16);
    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);
    let activeStreamId: string | null = null;
    const abortCtrl = new AbortController();
    requestAbortRef.current = abortCtrl;
    const idempotencyKey = `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const payload: any = {
        prompt: `${promptPrefix}${textToSend || (isZh ? '请分析这张图片的内容。' : 'Please analyze this image.')}`,
        sessionId,
        channel: options?.forceSpeak ? 'voice' : 'hub',
        profileKey: getAiProfileKey(),
        modelId: 'one-ai',
        mode: activeMode === 'deep' ? 'reasoning' : activeMode,
        privacyMode: strictPrivacyMode ? 'strict_zdr' : 'standard',
        idempotencyKey,
        pageContext: {
          currentTab: 'aihub',
          lang,
          capabilityMode: activeMode,
          activeBrowserUrl: browserUrl || undefined,
          activeComputerFile: activeFileName || undefined,
        },
        history: priorMessages.map((m) => ({ role: m.role, content: m.content })),
        attachments: imagesToSend.map((img) => ({ type: 'image_url', imageUrl: img })),
        stream: true,
      };
      const res = await fetch('/api/one-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: abortCtrl.signal,
      });
      activeStreamId = `ai_${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        { id: activeStreamId!, role: 'assistant', content: '', model: 'ONE AI', mode: activeMode, timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ]);
      let replyContent = '';
      const streamResult = await readAIStream(res, (delta) => {
        setStreamingMessageId(activeStreamId);
        replyContent += delta;
        const display = stripAiTags(replyContent, true);
        setMessages((prev) => prev.map((m) => (m.id === activeStreamId ? { ...m, content: display } : m)));
      });
      replyContent = stripAiTags(streamResult.reply || replyContent, true).trim();
      if (streamResult.sessionId && streamResult.sessionId !== sessionId) setSessionId(streamResult.sessionId);

      const sources = Array.isArray(streamResult.researchSources) ? streamResult.researchSources : [];
      const createdFile = streamResult.workspaceAction?.createdFile;

      if (sources.length > 0) {
        setWorkPanel((prev) => ({
          query: prev?.query || textToSend.slice(0, 80),
          steps: [
            ...(prev?.steps || []),
            isZh ? `已获取 ${sources.length} 个实时网页来源并完成整理` : `Found and synthesized ${sources.length} live sources`,
          ],
          results: sources,
          done: true,
        }));
      } else if (looksLikeWebTask) {
        setWorkPanel((prev) => (prev ? { ...prev, done: true } : prev));
      }

      if (streamResult.workspaceAction) {
        applyWorkspaceAction(streamResult.workspaceAction, sources);
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === activeStreamId
            ? {
                ...m,
                content: replyContent,
                model: 'ONE AI',
                tokens: streamResult.tokens,
                recalledMemories: streamResult.recalledMemories,
                sources: sources.length > 0 ? sources : undefined,
                createdFile: createdFile || undefined,
                savedCount: streamResult.savedMemories?.length || 0,
              }
            : m
        )
      );
      if (streamResult.savedMemories && streamResult.savedMemories.length > 0) void fetchMemories();
      if ((voiceOutput || options?.forceSpeak) && replyContent) {
        await speakText(replyContent);
      }
      return replyContent;
    } catch (error: any) {
      if (error?.name === 'AbortError') return '';
      if (looksLikeWebTask) setWorkPanel((prev) => (prev ? { ...prev, done: true } : prev));
      const errorContent = error instanceof Error ? error.message : (isZh ? '请求失败，请稍后重试。' : 'Request failed. Please try again.');
      if (activeStreamId) {
        setMessages((prev) => prev.map((m) => (m.id === activeStreamId ? { ...m, content: errorContent } : m)));
      } else {
        setMessages((prev) => [...prev, { id: `ai_err_${Date.now()}`, role: 'assistant', content: errorContent, model: 'ONE AI', timestamp: nowTime }]);
      }
      return '';
    } finally {
      requestAbortRef.current = null;
      setIsLoading(false);
      setStreamingMessageId(null);
      if (!options?.forceSpeak) {
        setTimeout(() => inputRef.current?.focus(), 80);
      }
    }
  };

  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;

  const stopLiveAiOutput = useCallback((notifyServer = false) => {
    liveBargeGuardUntilRef.current = Date.now() + 900;
    liveAudioRef.current?.flushOutput();
    hubTtsAbortRef.current?.abort();
    try {
      stopSteadyVoice();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch {}
    setIsSpeaking(false);
    isSpeakingRef.current = false;
    if (notifyServer && liveWsRef.current?.readyState === WebSocket.OPEN) {
      try {
        liveWsRef.current.send(JSON.stringify({ type: 'interrupt' }));
      } catch {}
    }
    if (liveActiveRef.current) {
      setLivePhase('listening');
      livePhaseRef.current = 'listening';
    }
  }, []);

  const stopHubLiveVoice = useCallback(() => {
    liveActiveRef.current = false;
    liveEngineRef.current = 'none';
    liveTurnBusyRef.current = false;
    setLiveVoiceActive(false);
    setLivePhase('idle');
    livePhaseRef.current = 'idle';
    setLiveStatusNote('');
    setLiveEnergy({ input: 0, output: 0 });
    liveInputMsgIdRef.current = null;
    liveOutputMsgIdRef.current = null;
    if (liveSpeechTimerRef.current) {
      window.clearTimeout(liveSpeechTimerRef.current);
      liveSpeechTimerRef.current = null;
    }
    if (liveCheckIdleTimerRef.current) {
      window.clearInterval(liveCheckIdleTimerRef.current);
      liveCheckIdleTimerRef.current = null;
    }
    liveSpeechBufferRef.current = '';
    if (liveSpeechRecRef.current) {
      try {
        liveSpeechRecRef.current.onend = null;
        liveSpeechRecRef.current.stop();
      } catch {}
      liveSpeechRecRef.current = null;
    }
    if (liveRecorderStopRef.current) {
      try {
        liveRecorderStopRef.current();
      } catch {}
      liveRecorderStopRef.current = null;
    }
    if (liveWsRef.current) {
      try {
        liveWsRef.current.onclose = null;
        liveWsRef.current.onerror = null;
        liveWsRef.current.close();
      } catch {}
      liveWsRef.current = null;
    }
    if (liveAudioRef.current) {
      try {
        liveAudioRef.current.dispose();
      } catch {}
      liveAudioRef.current = null;
    }
    hubTtsAbortRef.current?.abort();
    try {
      stopSteadyVoice();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch {}
    setIsSpeaking(false);
    isSpeakingRef.current = false;
  }, []);

  // Fallback Tier 3: Continuous VAD MediaRecorder loop (for iOS standalone PWA without SpeechRecognition)
  const startHubRecorderFallback = useCallback(async () => {
    liveEngineRef.current = 'fallback';
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setLivePhase('error');
      setLiveStatusNote(isZh ? '需要麦克风权限才能语音对话' : 'Microphone permission required');
      liveActiveRef.current = false;
      setLiveVoiceActive(false);
      return;
    }
    setLivePhase('listening');
    livePhaseRef.current = 'listening';
    setLiveStatusNote(isZh ? '实时语音已开启 · 直接说话即可' : 'Live voice ready — speak naturally');
    let stopped = false;
    liveRecorderStopRef.current = () => {
      stopped = true;
      try { stream.getTracks().forEach((t) => t.stop()); } catch {}
    };
    const mime =
      ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(
        (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
      ) || '';
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;

    while (!stopped && liveActiveRef.current) {
      const blob: Blob | null = await new Promise((resolve) => {
        try {
          const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
          const chunks: Blob[] = [];
          const ctx = new AudioCtx();
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const buf = new Uint8Array(analyser.frequencyBinCount);
          let spoke = false;
          let silentMs = 0;
          let elapsed = 0;
          rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
          rec.onstop = () => {
            try { void ctx.close(); } catch {}
            resolve(chunks.length ? new Blob(chunks, { type: rec.mimeType || 'audio/webm' }) : null);
          };
          rec.start();
          const timer = window.setInterval(() => {
            elapsed += 120;
            analyser.getByteTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += Math.abs(buf[i] - 128);
            const level = sum / buf.length;
            setLiveEnergy((prev) => ({ ...prev, input: Math.min(1, level / 24) }));
            if (level > 6) { spoke = true; silentMs = 0; } else if (spoke) silentMs += 120;
            if ((spoke && silentMs >= 1100) || elapsed >= 28000 || stopped || !liveActiveRef.current) {
              window.clearInterval(timer);
              try { rec.stop(); } catch { resolve(null); }
            }
          }, 120);
        } catch {
          resolve(null);
        }
      });
      if (stopped || !liveActiveRef.current) break;
      if (!blob || blob.size < 1400) continue;
      setLivePhase('thinking');
      livePhaseRef.current = 'thinking';
      try {
        const b64 = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(',')[1] || '');
          r.onerror = reject;
          r.readAsDataURL(blob);
        });
        const resp = await fetch(apiUrl('/api/ai/voice-turn'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64: b64, mimeType: blob.type || 'audio/webm', lang }),
        });
        const data = await resp.json().catch(() => null);
        const heard = String(data?.text || '').trim();
        if (heard && liveActiveRef.current) {
          setLivePhase('speaking');
          livePhaseRef.current = 'speaking';
          await handleSendRef.current(heard, undefined, { forceSpeak: true });
        }
      } catch {}
      if (liveActiveRef.current && !stopped) {
        setLivePhase('listening');
        livePhaseRef.current = 'listening';
      }
    }
    try { stream.getTracks().forEach((t) => t.stop()); } catch {}
  }, [isZh, lang]);

  // Fallback Tier 2: Continuous Web SpeechRecognition + Streaming Chat + Auto TTS loop
  const startHubSpeechFallback = useCallback(() => {
    liveEngineRef.current = 'fallback';
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      void startHubRecorderFallback();
      return;
    }
    setLivePhase('listening');
    livePhaseRef.current = 'listening';
    setLiveStatusNote(isZh ? '实时语音对话中 · 说完自动回复' : 'Live voice active — speak naturally');

    const launch = () => {
      if (!liveActiveRef.current) return;
      try {
        const rec = new SpeechRec();
        rec.lang = isZh ? 'zh-CN' : 'en-US';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onstart = () => {
          if (liveActiveRef.current && !liveTurnBusyRef.current && !isSpeakingRef.current) {
            setLivePhase('listening');
            livePhaseRef.current = 'listening';
          }
        };
        rec.onresult = (e: any) => {
          if (!liveActiveRef.current) return;
          if (isSpeakingRef.current || liveTurnBusyRef.current || Date.now() < liveSuppressUntilRef.current) {
            return;
          }
          let finalText = '';
          let interimText = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
            else interimText += e.results[i][0].transcript;
          }
          const heard = (finalText || interimText).trim();
          if (!heard) return;
          liveSpeechBufferRef.current = finalText.trim() || heard;
          if (liveSpeechTimerRef.current) window.clearTimeout(liveSpeechTimerRef.current);
          liveSpeechTimerRef.current = window.setTimeout(async () => {
            const text = liveSpeechBufferRef.current.trim();
            liveSpeechBufferRef.current = '';
            liveSpeechTimerRef.current = null;
            if (!text || !liveActiveRef.current || liveTurnBusyRef.current) return;
            liveTurnBusyRef.current = true;
            setLivePhase('thinking');
            livePhaseRef.current = 'thinking';
            try {
              await handleSendRef.current(text, undefined, { forceSpeak: true });
            } finally {
              liveTurnBusyRef.current = false;
              liveSuppressUntilRef.current = Date.now() + 700;
              if (liveActiveRef.current) {
                setLivePhase('listening');
                livePhaseRef.current = 'listening';
              }
            }
          }, 1250);
        };
        rec.onerror = (ev: any) => {
          if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
            setLivePhase('error');
            setLiveStatusNote(isZh ? '需要麦克风权限才能语音对话' : 'Microphone permission required');
            liveActiveRef.current = false;
            setLiveVoiceActive(false);
          }
        };
        rec.onend = () => {
          if (liveActiveRef.current) {
            window.setTimeout(launch, 280);
          }
        };
        liveSpeechRecRef.current = rec;
        rec.start();
      } catch {
        void startHubRecorderFallback();
      }
    };
    launch();
  }, [isZh, startHubRecorderFallback]);

  // Primary Tier 1: Gemini Live Full-Duplex PCM over /ws/ai-live (auto-falls back to Tier 2/3)
  const startHubLiveVoice = useCallback(async () => {
    stopHubLiveVoice();
    // Unlock iOS WebAudio synchronously inside user click gesture
    unlockSteadyVoiceAudio();
    const audioClient = new AudioLiveClient();
    liveAudioRef.current = audioClient;
    void audioClient.ensureOutputReady().catch(() => {});

    liveActiveRef.current = true;
    setLiveVoiceActive(true);
    setLivePhase('connecting');
    livePhaseRef.current = 'connecting';
    setLiveStatusNote(isZh ? '正在连接实时语音…' : 'Connecting live voice…');

    const profileKey = getAiProfileKey();
    const liveWsUrl = `${wsUrl('/ws/ai-live')}?profileKey=${encodeURIComponent(profileKey)}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(liveWsUrl);
    } catch {
      audioClient.dispose();
      liveAudioRef.current = null;
      startHubSpeechFallback();
      return;
    }
    liveWsRef.current = ws;
    let liveFailed = false;

    ws.onopen = async () => {
      if (!liveActiveRef.current) return;
      ws.send(
        JSON.stringify({
          type: 'init',
          lang,
          aiName: hubCompanionEdition.name,
          sessionId,
          voiceName: hubCompanionEdition.voiceName || 'Kore',
          profileKey,
          pageContext: { currentTab: 'aihub', lang },
        })
      );
      try {
        await audioClient.startMic({
          onMicPcmBase64: (b64) => {
            if (ws.readyState === WebSocket.OPEN && !liveFailed) {
              ws.send(JSON.stringify({ type: 'audio', data: b64 }));
            }
          },
          onLocalBargeIn: () => {
            stopLiveAiOutput(true);
            setLiveStatusNote(isZh ? '我在听呢，你继续说' : 'Listening — go ahead');
          },
        });
      } catch {
        setLivePhase('error');
        setLiveStatusNote(isZh ? '需要麦克风权限，允许后点击头像重试' : 'Microphone permission required');
        stopHubLiveVoice();
      }
    };

    ws.onmessage = (event) => {
      let msg: any;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'ready') {
        if (msg.engine === 'deepseek' || msg.streaming) return;
        liveEngineRef.current = 'gemini-live';
        if (liveActiveRef.current) {
          setLivePhase('listening');
          livePhaseRef.current = 'listening';
          setLiveStatusNote(isZh ? '全双工实时对话中 · 随时开口打断' : 'Live duplex active · Speak anytime');
        }
        return;
      }

      if (msg.type === 'live_unavailable') {
        liveFailed = true;
        audioClient.dispose();
        liveAudioRef.current = null;
        try { ws.close(); } catch {}
        liveWsRef.current = null;
        startHubSpeechFallback();
        return;
      }

      if (msg.type === 'audio' && typeof msg.data === 'string') {
        if (Date.now() < liveBargeGuardUntilRef.current) return;
        if (!liveMutedRef.current) {
          audioClient.setAssistantOutputting(true);
          audioClient.enqueuePcm24k(msg.data);
        }
        if (livePhaseRef.current !== 'speaking') {
          setLivePhase('speaking');
          livePhaseRef.current = 'speaking';
          setIsSpeaking(true);
          isSpeakingRef.current = true;
        }
        return;
      }

      if (msg.type === 'interrupted') {
        liveBargeGuardUntilRef.current = 0;
        stopLiveAiOutput(false);
        return;
      }

      if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
        liveBargeGuardUntilRef.current = 0;
        const piece = msg.text;
        if (!piece.trim()) return;
        if (livePhaseRef.current === 'speaking' || audioClient.isPlayingOutput() || Date.now() < liveSuppressUntilRef.current) {
          return;
        }
        liveOutputMsgIdRef.current = null;
        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMessages((prev) => {
          const existingId = liveInputMsgIdRef.current;
          if (existingId && prev.some((m) => m.id === existingId)) {
            return prev.map((m) => (m.id === existingId ? { ...m, content: m.content + piece } : m));
          }
          const newId = `user_live_${Date.now()}`;
          liveInputMsgIdRef.current = newId;
          return [...prev, { id: newId, role: 'user', content: piece, timestamp: nowTime }];
        });
        return;
      }

      if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
        const piece = stripAiTags(msg.text, false);
        if (!piece.trim()) return;
        liveInputMsgIdRef.current = null;
        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMessages((prev) => {
          const existingId = liveOutputMsgIdRef.current;
          if (existingId && prev.some((m) => m.id === existingId)) {
            return prev.map((m) => (m.id === existingId ? { ...m, content: m.content + piece } : m));
          }
          const newId = `ai_live_${Date.now()}`;
          liveOutputMsgIdRef.current = newId;
          return [...prev, { id: newId, role: 'assistant', content: piece, model: 'ONE AI Live', timestamp: nowTime }];
        });
        return;
      }

      if (msg.type === 'tool_activity') {
        if (msg.activity === 'create_file' && typeof msg.fileName === 'string') {
          setActiveFileName(msg.fileName);
          setFileRefreshTick((t) => t + 1);
          setWorkspaceOpen(true);
          setWorkspaceTab('computer');
          setWorkPanel((prev) => ({
            query: prev?.query || (isZh ? '小电脑文件任务' : 'Mini Computer Task'),
            steps: [...(prev?.steps || []), isZh ? `已在小电脑创建文件《${msg.fileName}》` : `Created "${msg.fileName}" in Mini Computer`],
            results: prev?.results || [],
            done: true,
          }));
          return;
        }
        if (msg.activity === 'web_research') {
          if (msg.status === 'start') {
            const q = String(msg.query || msg.url || '').trim();
            setWorkspaceOpen(true);
            setWorkspaceTab('browser');
            if (/^https?:\/\//i.test(String(msg.url || ''))) {
              void navigateMiniBrowser(String(msg.url), true);
            }
            setWorkPanel({
              query: q,
              steps: [isZh ? `正在联网搜索「${q}」…` : `Searching "${q}"…`],
              results: [],
              done: false,
            });
          } else if (msg.status === 'step') {
            if (msg.step === 'open' && typeof msg.url === 'string' && /^https?:\/\//i.test(msg.url)) {
              void navigateMiniBrowser(msg.url, true);
            }
            setWorkPanel((prev) => {
              const base = prev || { query: '', steps: [], results: [], done: false };
              const steps = [...base.steps];
              let results = base.results;
              if (msg.step === 'results' && Array.isArray(msg.results)) {
                results = msg.results;
                steps.push(isZh ? `找到 ${msg.results.length} 个相关网页` : `Found ${msg.results.length} pages`);
              } else if (msg.step === 'open') {
                steps.push(isZh ? `正在打开《${String(msg.title || msg.url || '')}》…` : `Opening "${String(msg.title || msg.url || '')}"…`);
              } else if (msg.step === 'read') {
                if (Array.isArray(msg.results) && msg.results.length) results = msg.results;
                steps.push(isZh ? '阅读完成，正在整理结论…' : 'Finished reading, preparing summary…');
              }
              return { ...base, steps, results };
            });
          } else {
            setWorkPanel((prev) => (prev ? { ...prev, done: true } : prev));
          }
          return;
        }
      }

      if (msg.type === 'tool_call' && Array.isArray(msg.calls)) {
        const responses: Array<{ id?: string; name: string; response: Record<string, unknown> }> = [];
        for (const call of msg.calls) {
          const args = call.args || {};
          if (call.name === 'browser_and_search' || call.name === 'open_browser') {
            const target = String(args.url || args.query || '').trim();
            if (target) {
              void navigateMiniBrowser(target, true);
              responses.push({ id: call.id, name: call.name, response: { ok: true, openedInMiniBrowser: target } });
            } else {
              setWorkspaceOpen(true);
              setWorkspaceTab('browser');
              responses.push({ id: call.id, name: call.name, response: { ok: true, openedMiniBrowser: true } });
            }
          } else {
            responses.push({ id: call.id, name: call.name, response: { ok: true, handledInHub: true } });
          }
        }
        if (ws.readyState === WebSocket.OPEN && responses.length > 0) {
          ws.send(JSON.stringify({ type: 'tool_response', responses }));
        }
        return;
      }

      if (msg.type === 'turn_complete') {
        liveInputMsgIdRef.current = null;
        liveOutputMsgIdRef.current = null;
        audioClient.setAssistantOutputting(false);
        const finishTurn = () => {
          setIsSpeaking(false);
          isSpeakingRef.current = false;
          if (liveActiveRef.current) {
            liveSuppressUntilRef.current = Math.max(liveSuppressUntilRef.current, Date.now() + 700);
            setLivePhase('listening');
            livePhaseRef.current = 'listening';
          }
        };
        if (!audioClient.isPlayingOutput()) {
          finishTurn();
        } else {
          if (liveCheckIdleTimerRef.current) window.clearInterval(liveCheckIdleTimerRef.current);
          liveCheckIdleTimerRef.current = window.setInterval(() => {
            if (!liveActiveRef.current) {
              if (liveCheckIdleTimerRef.current) window.clearInterval(liveCheckIdleTimerRef.current);
              liveCheckIdleTimerRef.current = null;
              return;
            }
            if (!audioClient.isPlayingOutput()) {
              if (liveCheckIdleTimerRef.current) window.clearInterval(liveCheckIdleTimerRef.current);
              liveCheckIdleTimerRef.current = null;
              finishTurn();
            }
          }, 120);
        }
      }
    };

    ws.onerror = () => {
      if (!liveFailed && liveActiveRef.current) {
        liveFailed = true;
        audioClient.dispose();
        liveAudioRef.current = null;
        startHubSpeechFallback();
      }
    };

    ws.onclose = () => {
      if (!liveFailed && liveActiveRef.current && liveEngineRef.current === 'gemini-live') {
        liveFailed = true;
        audioClient.dispose();
        liveAudioRef.current = null;
        startHubSpeechFallback();
      }
    };
  }, [hubCompanionEdition.name, isZh, lang, sessionId, startHubSpeechFallback, stopHubLiveVoice, stopLiveAiOutput]);

  const toggleHubLiveVoice = useCallback(() => {
    if (liveActiveRef.current) {
      stopHubLiveVoice();
    } else {
      void startHubLiveVoice();
    }
  }, [startHubLiveVoice, stopHubLiveVoice]);

  // Sample live audio energies for avatar ring & equalizer bars
  useEffect(() => {
    if (!liveVoiceActive) return;
    const id = window.setInterval(() => {
      const client = liveAudioRef.current;
      if (client) {
        setLiveEnergy(client.getEnergies());
      } else {
        setLiveEnergy({
          input: livePhaseRef.current === 'listening' ? 0.32 : 0.08,
          output: isSpeakingRef.current ? 0.65 : 0,
        });
      }
    }, 75);
    return () => window.clearInterval(id);
  }, [liveVoiceActive]);

  // Clean up live voice resources on unmount
  useEffect(() => {
    return () => {
      stopHubLiveVoice();
    };
  }, [stopHubLiveVoice]);

  const handleClearChat = () => {
    setSessionId(createLocalSessionId());
    setMessages([]);
  };

  const handleAddMemory = async () => {
    const clean = newMemoryText.trim();
    if (!clean) return;
    try {
      const res = await fetch('/api/ai/memories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary: clean, category: newMemoryCategory, importance: 8, profileKey: getAiProfileKey() }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success) {
        setNewMemoryText('');
        void fetchMemories();
      }
    } catch {}
  };

  const handleSaveMemoryEdit = async (id: string) => {
    const clean = editingMemoryText.trim();
    if (!clean) return;
    try {
      const res = await fetch(`/api/ai/memories/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary: clean, profileKey: getAiProfileKey() }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success) {
        setEditingMemoryId(null);
        setEditingMemoryText('');
        void fetchMemories();
      }
    } catch {}
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      const res = await fetch(`/api/ai/memories/${encodeURIComponent(id)}?profileKey=${encodeURIComponent(getAiProfileKey())}`, { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (data?.success) setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch {}
  };

  const parseThoughtAndAnswer = (content: string) => {
    const raw = String(content || '');
    const thinkMatch = raw.match(/<think>([\s\S]*?)<\/think>/);
    const cleaned = stripAiTags(raw, true);
    if (thinkMatch) {
      return {
        thought: thinkMatch[1].trim(),
        answer: cleaned,
      };
    }
    return { thought: null, answer: cleaned };
  };

  const modes: Array<{ id: AiCapabilityMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'general', label: isZh ? '全能助手' : 'General', icon: Sparkles },
    { id: 'deep', label: isZh ? '深度思考' : 'Deep', icon: Brain },
    { id: 'research', label: isZh ? '联网调研' : 'Research', icon: Search },
    { id: 'code', label: isZh ? '代码工程' : 'Code', icon: Code2 },
    { id: 'translate', label: isZh ? '翻译写作' : 'Write', icon: Languages },
  ];

  const starters: Array<{ title: string; desc: string; prompt: string; mode: AiCapabilityMode; icon: React.ComponentType<{ className?: string }> }> = [
    {
      title: isZh ? '小浏览器联网调研' : 'Live Web Research',
      desc: isZh ? '直接打开小浏览器查最新资料，并提炼结构化结论' : 'Search live sources in the built-in Mini Browser',
      prompt: isZh ? '帮我上网查一下 2026 年最值得关注的开源 AI Agent 框架对比，并把核心来源列出来。' : 'Search the web for top open-source AI agent frameworks and compare their strengths with sources.',
      mode: 'research',
      icon: Globe,
    },
    {
      title: isZh ? '小电脑构建交互工具' : 'Build in Mini Computer',
      desc: isZh ? '让 AI 编写完整 HTML 工具并自动保存、实时预览' : 'Generate an interactive HTML app and live-preview it',
      prompt: isZh ? '请帮我做一个简洁实用的个人日常计划与专注计时器单页 HTML 工具，并用 [[CREATE_FILE:daily-focus.html]]...[[/CREATE_FILE]] 存到小电脑里直接预览。' : 'Build a sleek daily planner and focus timer HTML app and save it via [[CREATE_FILE:daily-focus.html]]...[[/CREATE_FILE]].',
      mode: 'code',
      icon: Laptop,
    },
    {
      title: isZh ? '深度分析与决策方案' : 'Deep Strategy & Analysis',
      desc: isZh ? '系统拆解复杂问题、权衡利弊并形成行动清单' : 'Break down complex trade-offs into clear next steps',
      prompt: isZh ? '帮我系统梳理一个产品从 0 到 1 上线前最关键的 5 项验收清单与风险控制方案。' : 'Outline the 5 most critical launch readiness checks and risk mitigations for a new product.',
      mode: 'deep',
      icon: Brain,
    },
    {
      title: isZh ? '打开网页并提炼要点' : 'Open & Analyze Websites',
      desc: isZh ? '在 AI 中心内置打开维基百科 / GitHub 等站点' : 'Open sites like GitHub or Wikipedia inside AI Hub',
      prompt: isZh ? '帮我在小浏览器里打开 GitHub，并介绍一下高效筛选优质开源项目的 4 个核心维度。' : 'Open GitHub in the mini browser and explain 4 key signals for evaluating open-source projects.',
      mode: 'general',
      icon: Sparkles,
    },
  ];

  const openWorkspaceTo = (tab: WorkspaceTab) => {
    if (workspaceOpen && workspaceTab === tab) {
      setWorkspaceOpen(false);
    } else {
      setWorkspaceTab(tab);
      setWorkspaceOpen(true);
    }
  };

  return (
    <div
      className="flex h-[calc(100dvh-3.75rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-[520px] flex-col bg-[var(--color-one-bg)] text-[var(--color-one-text)]"
      style={{
        // Muse 式浅色工作台界面：白底、浅灰表面、高对比文字（仅 AI 中心内生效）
        ['--color-one-bg' as string]: '#ffffff',
        ['--color-one-surface' as string]: '#f4f4f6',
        ['--color-one-surface-soft' as string]: '#ececf0',
        ['--color-one-text' as string]: '#111827',
        ['--color-one-text-muted' as string]: '#6b7280',
        ['--color-one-text-dim' as string]: '#9ca3af',
        ['--color-one-border' as string]: '#e5e7eb',
        ['--color-one-border-strong' as string]: '#d1d5db',
      }}
    >
      {/* Top Workstation Command Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--color-one-border)] bg-[var(--color-one-surface)]/90 px-3 py-2 backdrop-blur-md sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2.5 text-xs font-medium text-[var(--color-one-text)] hover:border-[var(--color-one-accent)]/50 cursor-pointer whitespace-nowrap"
              aria-label={isZh ? '返回庭院' : 'Back to garden'}
            >
              <span aria-hidden="true" className="text-sm leading-none">‹</span>
              <span>{isZh ? '返回' : 'Back'}</span>
            </button>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight text-[var(--color-one-text)]">
              {isZh ? 'ONE AI 智能中心' : 'ONE AI Hub'}
            </h1>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
          <button
            type="button"
            onClick={() => openWorkspaceTo('browser')}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              workspaceOpen && workspaceTab === 'browser'
                ? 'border-[var(--color-one-accent)] bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                : 'border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-[var(--color-one-text)] hover:border-[var(--color-one-accent)]/50'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>{isZh ? '小浏览器' : 'Browser'}</span>
          </button>

          <button
            type="button"
            onClick={() => openWorkspaceTo('computer')}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              workspaceOpen && workspaceTab === 'computer'
                ? 'border-[var(--color-one-accent)] bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                : 'border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-[var(--color-one-text)] hover:border-[var(--color-one-accent)]/50'
            }`}
          >
            <Laptop className="h-3.5 w-3.5" />
            <span>{isZh ? '小电脑' : 'Computer'}</span>
            {workspaceFileCount > 0 && (
              <span className="font-mono text-[11px] opacity-75 tabular-nums">({workspaceFileCount})</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowMemoryDrawer((v) => !v)}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              showMemoryDrawer
                ? 'border-[var(--color-one-accent)] bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                : 'border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]'
            }`}
          >
            <Brain className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{isZh ? '记忆' : 'Memory'}</span>
            {memories.length > 0 && (
              <span className="font-mono text-[11px] opacity-75 tabular-nums">({memories.length})</span>
            )}
          </button>

          <button
            type="button"
            onClick={handleClearChat}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2.5 text-xs font-medium text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer whitespace-nowrap"
            title={isZh ? '开启新对话' : 'New conversation'}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{isZh ? '新对话' : 'New'}</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowAdminConsole(true)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer"
              title={isZh ? 'AI 管理控制台' : 'AI Admin Console'}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Main Split Body: Left AI Chat & Live Voice + Right Built-in Mini Browser & Mini Computer */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Left Pane: Chat + Live Avatar */}
        <section
          className={`flex min-h-0 min-w-0 flex-col transition-all ${
            workspaceOpen
              ? workspaceExpanded
                ? 'hidden lg:hidden'
                : 'hidden lg:flex lg:w-[48%] xl:w-[46%]'
              : 'flex w-full'
          }`}
        >
          {/* Compact Clickable Live-Voice Avatar Bar */}
          <div className="mx-auto flex w-full max-w-[780px] shrink-0 flex-col items-center px-3 pt-3 pb-1 sm:px-6">
            <button
              type="button"
              onClick={toggleHubLiveVoice}
              aria-pressed={liveVoiceActive}
              aria-label={
                liveVoiceActive
                  ? isZh ? '点击头像结束实时对话' : 'Tap avatar to end live conversation'
                  : isZh ? '点击头像开始实时语音对话' : 'Tap avatar to start live voice conversation'
              }
              title={
                liveVoiceActive
                  ? isZh ? '点击头像结束实时对话' : 'Tap to end live voice'
                  : isZh ? '点击头像开启实时语音对话' : 'Tap to start live voice'
              }
              className={`group relative overflow-hidden rounded-full bg-white transition-all duration-300 cursor-pointer active:scale-95 ${
                liveVoiceActive
                  ? livePhase === 'speaking' || isSpeaking
                    ? 'shadow-[0_0_0_4px_rgba(56,189,248,0.45),0_12px_36px_rgba(14,165,233,0.42)] ring-2 ring-sky-400'
                    : livePhase === 'listening'
                      ? 'shadow-[0_0_0_4px_rgba(52,211,153,0.42),0_12px_36px_rgba(16,185,129,0.36)] ring-2 ring-emerald-400'
                      : 'shadow-[0_0_0_4px_rgba(167,139,250,0.4),0_12px_32px_rgba(139,92,246,0.32)] ring-2 ring-violet-400'
                  : 'shadow-[0_8px_24px_rgba(3,10,24,0.35)] ring-2 ring-white/90 hover:scale-[1.03]'
              }`}
            >
              <CompanionAvatar
                edition={hubCompanionEdition}
                size={workspaceOpen || messages.length > 0 ? 116 : 156}
                phase={
                  isSpeaking || livePhase === 'speaking'
                    ? 'speaking'
                    : livePhase === 'listening' || isListening
                      ? 'listening'
                      : isLoading || livePhase === 'thinking' || livePhase === 'connecting'
                        ? 'thinking'
                        : 'idle'
                }
                behavior={isLoading || livePhase === 'thinking' || (workPanel && !workPanel.done) ? 'studying' : 'normal'}
              />
              <span className="pointer-events-none absolute inset-x-0 bottom-1.5 flex justify-center">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium backdrop-blur-md transition ${
                    liveVoiceActive
                      ? 'bg-emerald-500/90 text-white shadow-sm'
                      : 'bg-slate-900/65 text-white/95 group-hover:bg-sky-600/90'
                  }`}
                >
                  <Mic className={`h-2.5 w-2.5 ${liveVoiceActive ? 'animate-pulse' : ''}`} />
                  <span>{liveVoiceActive ? (isZh ? '通话中' : 'Live') : (isZh ? '点我对话' : 'Tap to talk')}</span>
                </span>
              </span>
            </button>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--color-one-text-muted)]">
              <span className="rounded-full bg-white px-3.5 py-0.5 text-[14px] font-bold text-[#111827] shadow-[0_4px_14px_rgba(15,23,42,0.10)] ring-1 ring-black/5">
                {isZh ? hubCompanionEdition.name : hubCompanionEdition.nameEn}
              </span>
              <span>
                {liveStatusNote
                  ? liveStatusNote
                  : isSpeaking || livePhase === 'speaking'
                    ? isZh ? '正在说话 · 随时开口打断' : 'Speaking · Interrupt anytime'
                    : livePhase === 'connecting'
                      ? isZh ? '正在连接实时语音…' : 'Connecting…'
                      : livePhase === 'listening' || isListening
                        ? isZh ? '正在聆听 · 直接说话即可' : 'Listening…'
                        : isLoading || livePhase === 'thinking'
                          ? isZh ? '正在处理任务…' : 'Working…'
                          : isZh ? '点击头像即可实时语音对话' : 'Tap avatar for live voice'}
              </span>
            </div>

            {liveVoiceActive && (
              <div className="mt-1.5 flex items-center gap-2 rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-3 py-1">
                <div className="flex h-3.5 items-center gap-0.5">
                  {[0.45, 0.8, 1.0, 0.75, 0.55, 0.9, 0.6].map((w, idx) => {
                    const lvl = Math.max(liveEnergy.input, liveEnergy.output);
                    const scale = Math.max(0.24, Math.min(1, 0.24 + lvl * w * 1.15));
                    return (
                      <span
                        key={idx}
                        style={{ transform: `scaleY(${scale})` }}
                        className={`h-3 w-1 rounded-full transition-transform duration-75 ${
                          isSpeaking || livePhase === 'speaking' ? 'bg-sky-400' : 'bg-emerald-400'
                        }`}
                      />
                    );
                  })}
                </div>
                {(isSpeaking || livePhase === 'speaking') && (
                  <button
                    type="button"
                    onClick={() => stopLiveAiOutput(true)}
                    className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-500 hover:bg-rose-500/25 cursor-pointer"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>{isZh ? '打断' : 'Interrupt'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLiveMuted((m) => !m)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
                  title={liveMuted ? (isZh ? '取消静音' : 'Unmute') : (isZh ? '静音 AI 语音' : 'Mute AI')}
                >
                  {liveMuted ? <VolumeX className="h-3.5 w-3.5 text-rose-400" /> : <Volume2 className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={stopHubLiveVoice}
                  className="inline-flex items-center gap-1 rounded-full bg-slate-500/15 px-2 py-0.5 text-[11px] font-medium text-[var(--color-one-text-muted)] hover:bg-rose-500/15 hover:text-rose-500 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                  <span>{isZh ? '结束' : 'End'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Memory Drawer */}
          {showMemoryDrawer && (
            <div className="mx-auto mb-2 w-full max-w-[780px] shrink-0 px-3 sm:px-6">
              <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-3.5">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--color-one-text)]">
                    {isZh ? '长期记忆库（跨会话持续生效）' : 'Persistent Memory'}
                  </span>
                  <button type="button" onClick={() => setShowMemoryDrawer(false)} className="text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="mb-2.5 flex flex-col gap-2 sm:flex-row">
                  <select
                    value={newMemoryCategory}
                    onChange={(e) => setNewMemoryCategory(e.target.value as MemoryItem['category'])}
                    className="h-8 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-2 text-xs outline-none"
                  >
                    {(Object.keys(CATEGORY_LABELS) as MemoryItem['category'][]).map((cat) => (
                      <option key={cat} value={cat}>{isZh ? CATEGORY_LABELS[cat].zh : CATEGORY_LABELS[cat].en}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newMemoryText}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleAddMemory(); } }}
                    placeholder={isZh ? '添加一条重要背景、偏好或项目目标…' : 'Add a durable preference or goal…'}
                    className="h-8 flex-1 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-2.5 text-xs outline-none focus:border-[var(--color-one-accent)]"
                  />
                  <button type="button" onClick={() => void handleAddMemory()} className="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-sky-500 px-3 text-xs font-semibold text-white hover:bg-sky-600 cursor-pointer shrink-0">
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isZh ? '保存' : 'Save'}</span>
                  </button>
                </div>
                {memoryLoading ? (
                  <p className="text-xs text-[var(--color-one-text-muted)]">{isZh ? '读取中…' : 'Loading…'}</p>
                ) : memories.length === 0 ? (
                  <p className="text-xs text-[var(--color-one-text-muted)]">{isZh ? '暂无长期记忆。在对话中直接说“记住…”也会自动沉淀到这里。' : 'No saved memories yet.'}</p>
                ) : (
                  <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                    {memories.map((m) => (
                      <div key={m.id} className="flex items-start justify-between gap-2 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/60 px-2.5 py-1.5 text-xs">
                        <div className="min-w-0 flex-1">
                          <span className="mr-2 text-[11px] font-medium text-[var(--color-one-accent)]">
                            {isZh ? CATEGORY_LABELS[m.category]?.zh || m.category : CATEGORY_LABELS[m.category]?.en || m.category}
                          </span>
                          {editingMemoryId === m.id ? (
                            <div className="mt-1 flex items-center gap-2">
                              <input
                                type="text"
                                value={editingMemoryText}
                                onChange={(e) => setEditingMemoryText(e.target.value)}
                                className="h-7 flex-1 rounded-md border border-[var(--color-one-accent)] bg-[var(--color-one-surface)] px-2 text-xs outline-none"
                              />
                              <button type="button" onClick={() => void handleSaveMemoryEdit(m.id)} className="rounded-md bg-sky-500 px-2 py-0.5 text-[11px] font-medium text-white cursor-pointer">{isZh ? '保存' : 'Save'}</button>
                              <button type="button" onClick={() => setEditingMemoryId(null)} className="text-[11px] text-[var(--color-one-text-muted)] cursor-pointer">{isZh ? '取消' : 'Cancel'}</button>
                            </div>
                          ) : (
                            <span className="text-[var(--color-one-text)] break-words">{m.summary}</span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button type="button" onClick={() => { setEditingMemoryId(m.id); setEditingMemoryText(m.summary); }} className="p-1 text-[var(--color-one-text-dim)] hover:text-[var(--color-one-text)] cursor-pointer"><Edit3 className="h-3 w-3" /></button>
                          <button type="button" onClick={() => void handleDeleteMemory(m.id)} className="p-1 text-[var(--color-one-text-dim)] hover:text-rose-500 cursor-pointer"><Trash2 className="h-3 w-3" /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Chat Thread */}
          <div className="min-h-0 flex-1 overflow-y-auto px-3 sm:px-6">
            <div className="mx-auto flex w-full max-w-[780px] flex-col py-3 sm:py-5">
              {messages.length === 0 ? (
                <div className="my-auto flex flex-col items-center py-4 sm:py-8 text-center">
                  <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--color-one-text)] text-balance">
                    {isZh ? '全能 AI 工作台 · 随时为你办事' : 'ONE AI Executive Workstation'}
                  </h2>
                  <p className="mt-1.5 max-w-md text-xs sm:text-sm text-[var(--color-one-text-muted)] leading-relaxed">
                    {isZh
                      ? '支持实时语音、深度思考、内置小浏览器联网查资料，以及内置小电脑写文件、预览网页与运行代码。'
                      : 'Live voice, deep reasoning, built-in Mini Browser for web research, and Mini Computer for files, previews & code.'}
                  </p>

                  <div className="mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-2 text-left">
                    {starters.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.title}
                          type="button"
                          onClick={() => {
                            setCapabilityMode(item.mode);
                            void handleSend(item.prompt, item.mode);
                          }}
                          className="group flex items-start gap-3 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-3.5 transition-colors hover:border-[var(--color-one-accent)]/60 cursor-pointer"
                        >
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]">
                            <Icon className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-medium text-[var(--color-one-text)] group-hover:text-[var(--color-one-accent)] transition-colors">
                              {item.title}
                            </div>
                            <div className="mt-0.5 text-xs text-[var(--color-one-text-muted)] leading-relaxed">
                              {item.desc}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-5 pb-4">
                  {messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const { thought, answer } = parseThoughtAndAnswer(msg.content);
                    const isThoughtOpen = expandedThoughts[msg.id] ?? false;

                    if (isUser) {
                      return (
                        <div key={msg.id} className="flex justify-end">
                          <div className="max-w-[86%] sm:max-w-[78%] rounded-2xl border border-sky-400/25 bg-gradient-to-br from-sky-600/90 to-cyan-600/85 dark:from-sky-500/30 dark:to-cyan-500/20 px-4 py-2.5 text-sm sm:text-[15px] leading-relaxed text-white dark:text-sky-50">
                            {Array.isArray(msg.images) && msg.images.length > 0 && (
                              <div className="mb-2 flex flex-wrap gap-2">
                                {msg.images.map((src, i) => (
                                  <img key={i} src={src} alt="attachment" className="max-h-40 rounded-xl object-cover" />
                                ))}
                              </div>
                            )}
                            <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={msg.id} className="space-y-2">
                        <div className="flex items-center gap-2 text-xs text-[var(--color-one-text-dim)]">
                          <span className="font-semibold text-[var(--color-one-accent)]">{msg.model || 'ONE AI'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{msg.timestamp}</span>
                          {msg.recalledMemories && msg.recalledMemories.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{isZh ? `关联 ${msg.recalledMemories.length} 条记忆` : `${msg.recalledMemories.length} memories`}</span>
                            </>
                          )}
                        </div>

                        {thought && (
                          <div className="overflow-hidden rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/70">
                            <button
                              type="button"
                              onClick={() => setExpandedThoughts((prev) => ({ ...prev, [msg.id]: !isThoughtOpen }))}
                              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer"
                            >
                              <span>{isZh ? '思考过程' : 'Reasoning trace'}</span>
                              {isThoughtOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                            </button>
                            {isThoughtOpen && (
                              <div className="max-h-52 overflow-y-auto border-t border-[var(--color-one-border)] px-3 py-2 font-mono text-xs leading-6 text-[var(--color-one-text-muted)] whitespace-pre-wrap">
                                {thought}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="rounded-[20px] bg-[#f2f2f4] px-4 py-3 text-[15px] leading-relaxed text-[#111827]">
                          <FormattedMessageContent
                            text={answer}
                            isZh={isZh}
                            onSaveCodeToComputer={(code, codeLang) => void handleSaveCodeBlockToComputer(code, codeLang)}
                          />
                        </div>

                        {/* Created File Action Card */}
                        {msg.createdFile && (
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
                            <div className="flex min-w-0 items-center gap-2">
                              <FileCode2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              <span className="truncate font-mono font-medium text-[var(--color-one-text)]">
                                {msg.createdFile.name}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveFileName(msg.createdFile!.name);
                                setFileRefreshTick((t) => t + 1);
                                setWorkspaceOpen(true);
                                setWorkspaceTab('computer');
                              }}
                              className="shrink-0 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              {isZh ? '在小电脑打开' : 'Open in Computer'}
                            </button>
                          </div>
                        )}

                        {/* Research Sources -> Click opens inside Mini Browser */}
                        {Array.isArray(msg.sources) && msg.sources.length > 0 && (
                          <div className="space-y-1 pt-1">
                            <div className="text-[11px] font-medium text-[var(--color-one-text-muted)]">
                              {isZh ? '参考来源（点击在小浏览器打开）' : 'Sources (click to open in Mini Browser)'}
                            </div>
                            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                              {msg.sources.map((src, idx) => (
                                <button
                                  key={`${src.url}_${idx}`}
                                  type="button"
                                  onClick={() => void navigateMiniBrowser(src.url, true)}
                                  className="flex items-center gap-2 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2.5 py-1.5 text-left text-xs hover:border-[var(--color-one-accent)]/60 cursor-pointer"
                                >
                                  <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--color-one-accent)]" />
                                  <span className="min-w-0 flex-1 truncate text-[var(--color-one-text)]">
                                    {src.title || src.url}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="flex items-center gap-3 pt-0.5 text-xs text-[var(--color-one-text-dim)]">
                          <button type="button" onClick={() => handleCopy(msg.id, msg.content)} className="inline-flex items-center gap-1 hover:text-[var(--color-one-text)] cursor-pointer">
                            {copiedId === msg.id ? <Check className="h-3.5 w-3.5 text-[var(--color-one-accent)]" /> : <Copy className="h-3.5 w-3.5" />}
                            <span>{copiedId === msg.id ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
                          </button>
                          <button type="button" onClick={() => void speakText(msg.content)} className="inline-flex items-center gap-1 hover:text-[var(--color-one-text)] cursor-pointer">
                            <Volume2 className="h-3.5 w-3.5" />
                            <span>{isZh ? '朗读' : 'Speak'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {isLoading && !streamingMessageId && (
                    <div className="flex items-center gap-2 text-xs sm:text-sm text-[var(--color-one-text-muted)]">
                      <Loader2 className="h-4 w-4 text-[var(--color-one-accent)] animate-spin" />
                      <span>
                        {workPanel && !workPanel.done
                          ? workPanel.steps[workPanel.steps.length - 1]
                          : isZh ? '正在思考并调动工具…' : 'Thinking…'}
                      </span>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>
              )}
            </div>
          </div>

          {/* Mode Selector + Compact Composer Bar */}
          <div className="mx-auto w-full max-w-[780px] shrink-0 px-3 pt-1.5 pb-2 sm:px-6">
            <div className="mb-1.5 flex items-center gap-1 overflow-x-auto [scrollbar-width:none]">
              {modes.map((m) => {
                const Icon = m.icon;
                const active = capabilityMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setCapabilityMode(m.id)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                        : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]'
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            {attachedImages.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {attachedImages.map((src, idx) => (
                  <div key={idx} className="relative">
                    <img src={src} alt="upload" className="h-12 w-12 rounded-xl border border-[var(--color-one-border)] object-cover" />
                    <button
                      type="button"
                      onClick={() => setAttachedImages((prev) => prev.filter((_, i) => i !== idx))}
                      className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-900 text-white cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-end gap-1.5 rounded-2xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface)] px-2.5 py-2 focus-within:border-[var(--color-one-accent)] transition-colors">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handleImageFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
                title={isZh ? '上传图片' : 'Attach image'}
              >
                <ImagePlus className="h-4 w-4" />
              </button>

              <textarea
                ref={inputRef}
                rows={1}
                value={promptInput}
                onChange={(e) => {
                  setPromptInput(e.target.value);
                  const el = e.currentTarget;
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(140, Math.max(36, el.scrollHeight))}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={
                  capabilityMode === 'research'
                    ? isZh ? '输入想联网调研的问题，或粘贴网址让 AI 打开分析…' : 'Ask to research online or paste a URL…'
                    : capabilityMode === 'code'
                      ? isZh ? '让 AI 写代码、做交互 HTML 工具并自动存到小电脑…' : 'Describe code or interactive app to build…'
                      : capabilityMode === 'translate'
                        ? isZh ? '粘贴需要翻译、润色或深度解读的段落…' : 'Paste text to translate, polish, or analyze…'
                        : isZh ? '直接向 ONE AI 下达任务（如：打开 GitHub / 查最新消息 / 写个文件存小电脑）…' : 'Ask ONE AI anything (browse, research, code, create files)…'
                }
                className="max-h-[140px] min-h-[36px] flex-1 resize-none bg-transparent px-1.5 py-1.5 text-sm text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] outline-none"
              />

              <button
                type="button"
                onClick={toggleHubLiveVoice}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  liveVoiceActive || isListening
                    ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                    : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]'
                }`}
                title={liveVoiceActive ? (isZh ? '结束实时语音对话' : 'End live voice') : (isZh ? '开启实时语音对话' : 'Start live voice')}
              >
                <Mic className={`h-4 w-4 ${liveVoiceActive ? 'animate-pulse' : ''}`} />
              </button>

              {isLoading ? (
                <button
                  type="button"
                  onClick={handleAbort}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                  title={isZh ? '停止生成' : 'Stop'}
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSend()}
                  disabled={!promptInput.trim() && attachedImages.length === 0}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 text-slate-950 hover:brightness-110 disabled:opacity-30 cursor-pointer transition-all"
                  title={isZh ? '发送' : 'Send'}
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Right Pane: Built-in Mini Browser & Mini Computer Workspace */}
        {workspaceOpen && (
          <div className={workspaceExpanded ? 'h-full w-full' : 'h-full w-full lg:w-[52%] xl:w-[54%]'}>
            <AiWorkspaceDock
              isZh={isZh}
              activeTab={workspaceTab}
              onTabChange={setWorkspaceTab}
              expanded={workspaceExpanded}
              onToggleExpand={() => setWorkspaceExpanded((v) => !v)}
              onClose={() => {
                setWorkspaceOpen(false);
                setWorkspaceExpanded(false);
              }}
              browserUrl={browserUrl}
              browserHistory={browserHistory}
              browserHistoryIdx={browserHistoryIdx}
              onNavigateBrowser={(target) => void navigateMiniBrowser(target, true)}
              onBrowserBack={handleBrowserBack}
              onBrowserForward={handleBrowserForward}
              onBrowserHome={handleBrowserHome}
              browserSearchResults={browserSearchResults}
              browserSearching={browserSearching}
              browserSearchQuery={browserSearchQuery}
              workPanel={workPanel}
              onClearWorkPanel={() => setWorkPanel(null)}
              activeFileName={activeFileName}
              fileRefreshTick={fileRefreshTick}
              onSelectFile={setActiveFileName}
              onAskAi={(prompt, mode) => {
                if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                  setWorkspaceOpen(false);
                }
                if (mode) setCapabilityMode(mode);
                void handleSend(prompt, mode);
              }}
              onFilesCountChange={setWorkspaceFileCount}
            />
          </div>
        )}
      </div>

      {showAdminConsole && (
        <OneAiAdminConsole isZh={isZh} onClose={() => setShowAdminConsole(false)} />
      )}
    </div>
  );
};
