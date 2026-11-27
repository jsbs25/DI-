import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Language } from '../../types/index.ts';
import { readAIStream, type AIRecalledMemorySummary } from '../../utils/aiStream.ts';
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
import { apiUrl, wsUrl } from '../../apiBase.ts';
import { getCompanionEdition, getMemberCompanionEdition, type MemberCompanionGender } from './companionEditions.ts';
import { sanitizeAiPlainReply } from '../../utils/aiPlainText.ts';
import {
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Edit3,
  ImagePlus,
  Languages,
  Loader2,
  Lock,
  Mic,
  MicOff,
  PenLine,
  Plus,
  RotateCcw,
  ShieldCheck,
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

type AiCapabilityMode = 'general' | 'deep' | 'code' | 'translate';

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

const stripAiTags = (t: string, preserveCodeBlocks = false) =>
  sanitizeAiPlainReply(String(t || ''), { preserveCodeBlocks });

/** Clean structured renderer for assistant prose & fenced code blocks (no heavy deps). */
const FormattedMessageContent: React.FC<{ text: string; isZh: boolean }> = ({ text, isZh }) => {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const parts = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-[15px] leading-[1.78] break-words">
      {parts.map((part, idx) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const inner = part.slice(3, -3);
          const firstNl = inner.indexOf('\n');
          const codeLang = firstNl > -1 ? inner.slice(0, firstNl).trim() : '';
          const codeBody = firstNl > -1 ? inner.slice(firstNl + 1) : inner;
          return (
            <div key={idx} className="overflow-hidden rounded-2xl border border-[var(--color-one-border)] bg-[#141c24] text-[#eef2f6]">
              <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-2 text-[11px] text-[#9aa8b8]">
                <span className="font-mono">{codeLang || 'code'}</span>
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
                  <span>{copiedIdx === idx ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制代码' : 'Copy')}</span>
                </button>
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

  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const requestAbortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<any>(null);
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

  const toggleSpeechRecognition = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;
    try {
      const rec = new SpeechRec();
      rec.lang = lang === 'zh' ? 'zh-CN' : 'en-US';
      rec.continuous = false;
      rec.interimResults = false;
      rec.onstart = () => setIsListening(true);
      rec.onresult = (e: any) => {
        const transcript = e.results[0][0].transcript;
        if (transcript) setPromptInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      };
      rec.onerror = () => setIsListening(false);
      rec.onend = () => setIsListening(false);
      recognitionRef.current = rec;
      rec.start();
    } catch {
      setIsListening(false);
    }
  };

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
      code: isZh ? '请作为资深架构师给出严谨的技术方案与代码示例：\n' : 'Act as a senior architect and provide a rigorous technical solution with code examples:\n',
      translate: isZh ? '请进行高质量翻译/润色，并在需要时解释关键用词：\n' : 'Provide high-quality translation/polish and explain key wording when needed:\n',
    };
    const promptPrefix = modePrefixMap[activeMode];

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
        pageContext: { currentTab: 'aihub', lang, capabilityMode: activeMode },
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
      const isCodeMode = activeMode === 'code';
      const streamResult = await readAIStream(res, (delta) => {
        setStreamingMessageId(activeStreamId);
        replyContent += delta;
        const display = stripAiTags(replyContent, isCodeMode);
        setMessages((prev) => prev.map((m) => (m.id === activeStreamId ? { ...m, content: display } : m)));
      });
      replyContent = stripAiTags(streamResult.reply || replyContent, isCodeMode).trim();
      if (streamResult.sessionId && streamResult.sessionId !== sessionId) setSessionId(streamResult.sessionId);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === activeStreamId
            ? {
                ...m,
                content: replyContent,
                model: 'ONE AI',
                tokens: streamResult.tokens,
                recalledMemories: streamResult.recalledMemories,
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

  const parseThoughtAndAnswer = (content: string, mode?: AiCapabilityMode) => {
    const raw = String(content || '');
    const thinkMatch = raw.match(/<think>([\s\S]*?)<\/think>/);
    const cleaned = stripAiTags(raw, mode === 'code');
    if (thinkMatch) {
      return {
        thought: thinkMatch[1].trim(),
        answer: cleaned,
      };
    }
    return { thought: null, answer: cleaned };
  };

  const modes: Array<{ id: AiCapabilityMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'general', label: isZh ? '对话' : 'Chat', icon: Sparkles },
    { id: 'deep', label: isZh ? '深度思考' : 'Deep', icon: Brain },
    { id: 'code', label: isZh ? '代码架构' : 'Code', icon: Code2 },
    { id: 'translate', label: isZh ? '翻译写作' : 'Write', icon: Languages },
  ];

  const starters: Array<{ title: string; desc: string; prompt: string; mode: AiCapabilityMode; icon: React.ComponentType<{ className?: string }> }> = [
    {
      title: isZh ? '深度分析与决策' : 'Deep Analysis',
      desc: isZh ? '拆解复杂问题、权衡利弊并给出清晰方案' : 'Break down complex trade-offs into clear next steps',
      prompt: isZh ? '帮我系统梳理一个产品从 0 到 1 上线前最关键的 5 项验收清单与风险控制方案。' : 'Outline the 5 most critical launch readiness checks and risk mitigations for a new product.',
      mode: 'deep',
      icon: Brain,
    },
    {
      title: isZh ? '典籍解读与精译' : 'Reading & Translation',
      desc: isZh ? '中英阿多语互译、词源辨析与长难句精讲' : 'Multilingual translation, nuance, and passage commentary',
      prompt: isZh ? '请用通俗清晰的方式对比英语中 resilience、perseverance 与 fortitude 的细微语境差别，并各给一句地道例句。' : 'Contrast the nuances of resilience, perseverance, and fortitude with natural examples.',
      mode: 'translate',
      icon: BookOpen,
    },
    {
      title: isZh ? '工程代码与排错' : 'Engineering & Code',
      desc: isZh ? '编写可靠代码、架构设计与性能诊断' : 'Production code, architecture, and performance review',
      prompt: isZh ? '用 TypeScript 写一个带指数退避重连和心跳检测的 WebSocket 客户端封装。' : 'Write a TypeScript WebSocket client with exponential backoff reconnect and heartbeat.',
      mode: 'code',
      icon: Code2,
    },
    {
      title: isZh ? '方案写作与润色' : 'Writing & Polish',
      desc: isZh ? '将零散想法提炼为克制、专业的正式文本' : 'Turn rough thoughts into crisp, well-structured writing',
      prompt: isZh ? '帮我润色一段简洁、专业、不浮夸的产品升级发布说明框架。' : 'Draft a concise, refined product release announcement template.',
      mode: 'general',
      icon: PenLine,
    },
  ];

  return (
    <div className="flex h-[calc(100dvh-3.75rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-[500px] flex-col bg-[var(--color-one-bg)] text-[var(--color-one-text)]">
      {/* 顶部：返回键 + 活头像（像 Muse 聊天界面：圆圈里活动、打电脑、说话动口型） */}
      <div className="relative mx-auto flex w-full max-w-[820px] shrink-0 flex-col items-center px-3 pt-3 sm:px-6">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="absolute left-3 top-3 flex items-center gap-1 rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-3.5 py-2 text-[13px] font-semibold text-[var(--color-one-text)] shadow transition active:scale-95 cursor-pointer"
            aria-label={isZh ? '返回庭院' : 'Back to garden'}
          >
            <span aria-hidden="true" className="text-[15px] leading-none">‹</span>
            {isZh ? '返回庭院' : 'Back'}
          </button>
        )}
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
              : 'shadow-[0_10px_28px_rgba(3,10,24,0.45)] ring-2 ring-white/90 hover:scale-[1.03]'
          }`}
        >
          <CompanionAvatar
            edition={hubCompanionEdition}
            size={190}
            phase={
              isSpeaking || livePhase === 'speaking'
                ? 'speaking'
                : livePhase === 'listening' || isListening
                  ? 'listening'
                  : isLoading || livePhase === 'thinking' || livePhase === 'connecting'
                    ? 'thinking'
                    : 'idle'
            }
            behavior={isLoading || livePhase === 'thinking' ? 'studying' : 'normal'}
          />
          <span className="pointer-events-none absolute inset-x-0 bottom-2.5 flex justify-center">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium backdrop-blur-md transition ${
                liveVoiceActive
                  ? 'bg-emerald-500/85 text-white shadow-sm'
                  : 'bg-slate-900/65 text-white/95 group-hover:bg-sky-600/90'
              }`}
            >
              {liveVoiceActive ? (
                <>
                  <Mic className="h-3 w-3 animate-pulse" />
                  <span>{isZh ? '通话中 · 点我结束' : 'Live · Tap to end'}</span>
                </>
              ) : (
                <>
                  <Mic className="h-3 w-3" />
                  <span>{isZh ? '点击开始对话' : 'Tap to talk'}</span>
                </>
              )}
            </span>
          </span>
        </button>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[15px] font-semibold text-[var(--color-one-text)]">
          <span>{isZh ? hubCompanionEdition.name : hubCompanionEdition.nameEn}</span>
          <span className="text-[12px] font-normal text-[var(--color-one-text-muted)]">
            {liveStatusNote
              ? liveStatusNote
              : isSpeaking || livePhase === 'speaking'
                ? isZh ? '正在说话 · 随时开口可打断' : 'Speaking · Speak to interrupt'
                : livePhase === 'connecting'
                  ? isZh ? '正在连接实时语音…' : 'Connecting…'
                  : livePhase === 'listening' || isListening
                    ? isZh ? '正在聆听 · 直接说话即可' : 'Listening…'
                    : isLoading || livePhase === 'thinking'
                      ? isZh ? '正在思考…' : 'Thinking…'
                      : isZh ? '点击上方头像即可实时对话' : 'Tap avatar above for live voice'}
          </span>
        </div>
        {liveVoiceActive && (
          <div className="mt-2 flex items-center gap-2 rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface)]/90 px-3 py-1.5 shadow-xs">
            <div className="flex h-4 items-center gap-0.5">
              {[0.45, 0.8, 1.0, 0.75, 0.55, 0.9, 0.6].map((w, idx) => {
                const lvl = Math.max(liveEnergy.input, liveEnergy.output);
                const scale = Math.max(0.24, Math.min(1, 0.24 + lvl * w * 1.15));
                return (
                  <span
                    key={idx}
                    style={{ transform: `scaleY(${scale})` }}
                    className={`h-3.5 w-1 rounded-full transition-transform duration-75 ${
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
                className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-500 hover:bg-rose-500/25 cursor-pointer"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>{isZh ? '打断' : 'Interrupt'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setLiveMuted((m) => !m)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
              title={liveMuted ? (isZh ? '取消静音' : 'Unmute') : (isZh ? '静音 AI 语音' : 'Mute AI')}
            >
              {liveMuted ? <VolumeX className="h-3.5 w-3.5 text-rose-400" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={stopHubLiveVoice}
              className="inline-flex items-center gap-1 rounded-full bg-slate-500/15 px-2.5 py-0.5 text-[11px] font-medium text-[var(--color-one-text-muted)] hover:bg-rose-500/15 hover:text-rose-500 cursor-pointer"
            >
              <X className="h-3 w-3" />
              <span>{isZh ? '结束' : 'End'}</span>
            </button>
          </div>
        )}
      </div>
      {showMemoryDrawer && (
        <div className="mx-auto mb-2.5 w-full max-w-[820px] shrink-0 px-3 sm:px-6">
          <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 shadow-xs">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--color-one-text)]">
                {isZh ? '长期记忆库（跨会话持续生效）' : 'Persistent Memory'}
              </span>
              <button type="button" onClick={() => setShowMemoryDrawer(false)} className="text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mb-3 flex flex-col gap-2 sm:flex-row">
              <select
                value={newMemoryCategory}
                onChange={(e) => setNewMemoryCategory(e.target.value as MemoryItem['category'])}
                className="h-9 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-2.5 text-xs outline-none"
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
                className="h-9 flex-1 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-3 text-xs outline-none focus:border-[var(--color-one-accent)]"
              />
              <button type="button" onClick={() => void handleAddMemory()} className="inline-flex h-9 items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-3 text-xs font-semibold text-slate-950 hover:brightness-110 cursor-pointer shrink-0">
                <Plus className="h-3.5 w-3.5" />
                <span>{isZh ? '保存' : 'Save'}</span>
              </button>
            </div>
            {memoryLoading ? (
              <p className="text-xs text-[var(--color-one-text-muted)]">{isZh ? '读取中…' : 'Loading…'}</p>
            ) : memories.length === 0 ? (
              <p className="text-xs text-[var(--color-one-text-muted)]">{isZh ? '暂无长期记忆。在对话中直接说“记住…”也会自动沉淀到这里。' : 'No saved memories yet.'}</p>
            ) : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {memories.map((m) => (
                  <div key={m.id} className="flex items-start justify-between gap-2 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/60 px-3 py-2 text-xs">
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
                            className="h-7 flex-1 rounded-lg border border-[var(--color-one-accent)] bg-[var(--color-one-surface)] px-2 text-xs outline-none"
                          />
                          <button type="button" onClick={() => void handleSaveMemoryEdit(m.id)} className="rounded-lg bg-sky-500 px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer">{isZh ? '保存' : 'Save'}</button>
                          <button type="button" onClick={() => setEditingMemoryId(null)} className="text-[11px] text-[var(--color-one-text-muted)] cursor-pointer">{isZh ? '取消' : 'Cancel'}</button>
                        </div>
                      ) : (
                        <span className="text-[var(--color-one-text)] break-words">{m.summary}</span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" onClick={() => { setEditingMemoryId(m.id); setEditingMemoryText(m.summary); }} className="p-1 text-[var(--color-one-text-dim)] hover:text-[var(--color-one-text)] cursor-pointer"><Edit3 className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => void handleDeleteMemory(m.id)} className="p-1 text-[var(--color-one-text-dim)] hover:text-rose-500 cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 sm:px-6">
            <div className="mx-auto flex w-full max-w-[780px] flex-col py-4 sm:py-6">
              {messages.length === 0 ? (
                <div className="my-auto flex flex-col items-center py-6 sm:py-12 text-center">
                  <h1 className="text-2xl sm:text-[32px] font-semibold tracking-tight text-[var(--color-one-text)] text-balance">
                    {isZh ? '有什么我可以帮你？' : 'How can ONE AI help today?'}
                  </h1>
                  <p className="mt-2 max-w-md text-sm text-[var(--color-one-text-muted)] leading-relaxed">
                    {isZh
                      ? '统一智能核心，支持深度思考、多语言翻译、代码工程、识图与跨会话记忆。'
                      : 'Unified intelligence for deep reasoning, translation, code, vision, and persistent memory.'}
                  </p>

                  <div className="mt-8 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2 text-left">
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
                          className="group flex items-start gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 transition-all hover:border-[var(--color-one-accent)]/50 hover:shadow-xs cursor-pointer"
                        >
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]">
                            <Icon className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[var(--color-one-text)] group-hover:text-[var(--color-one-accent)] transition-colors">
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
                <div className="space-y-6 pb-4">
                  {messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const { thought, answer } = parseThoughtAndAnswer(msg.content, msg.mode);
                    const isThoughtOpen = expandedThoughts[msg.id] ?? false;

                    if (isUser) {
                      return (
                        <div key={msg.id} className="flex justify-end">
                          <div className="max-w-[85%] sm:max-w-[75%] rounded-[22px] border border-sky-400/28 bg-gradient-to-br from-sky-600/90 to-cyan-600/85 dark:from-sky-500/30 dark:to-cyan-500/20 backdrop-blur-xl px-4 py-3 text-[15px] leading-relaxed text-white dark:text-sky-50 shadow-[0_8px_24px_rgba(3,12,28,0.22)]">
                            {Array.isArray(msg.images) && msg.images.length > 0 && (
                              <div className="mb-2 flex flex-wrap gap-2">
                                {msg.images.map((src, i) => (
                                  <img key={i} src={src} alt="attachment" className="max-h-44 rounded-xl object-cover" />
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
                          <span className="font-semibold text-[var(--color-one-accent)]">ONE AI</span>
                          <span aria-hidden="true">·</span>
                          <span>{msg.timestamp}</span>
                          {msg.recalledMemories && msg.recalledMemories.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{isZh ? `关联 ${msg.recalledMemories.length} 条记忆` : `${msg.recalledMemories.length} memories`}</span>
                            </>
                          )}
                        </div>

                        {thought && (
                          <div className="overflow-hidden rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/70">
                            <button
                              type="button"
                              onClick={() => setExpandedThoughts((prev) => ({ ...prev, [msg.id]: !isThoughtOpen }))}
                              className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer"
                            >
                              <span>{isZh ? '思考过程' : 'Reasoning trace'}</span>
                              {isThoughtOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                            </button>
                            {isThoughtOpen && (
                              <div className="max-h-56 overflow-y-auto border-t border-[var(--color-one-border)] px-3.5 py-2.5 font-mono text-xs leading-6 text-[var(--color-one-text-muted)] whitespace-pre-wrap">
                                {thought}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="text-[var(--color-one-text)]">
                          <FormattedMessageContent text={answer} isZh={isZh} />
                        </div>

                        <div className="flex items-center gap-3 pt-1 text-xs text-[var(--color-one-text-dim)]">
                          <button type="button" onClick={() => handleCopy(msg.id, msg.content)} className="inline-flex items-center gap-1 hover:text-[var(--color-one-text)] cursor-pointer">
                            {copiedId === msg.id ? <Check className="h-3.5 w-3.5 text-[var(--color-one-accent)]" /> : <Copy className="h-3.5 w-3.5" />}
                            <span>{copiedId === msg.id ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
                          </button>
                          <button type="button" onClick={() => speakText(msg.content)} className="inline-flex items-center gap-1 hover:text-[var(--color-one-text)] cursor-pointer">
                            <Volume2 className="h-3.5 w-3.5" />
                            <span>{isZh ? '朗读' : 'Speak'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {isLoading && !streamingMessageId && (
                    <div className="flex items-center gap-2 text-sm text-[var(--color-one-text-muted)]">
                      <Loader2 className="h-4 w-4 text-[var(--color-one-accent)] animate-spin" />
                      <span>{isZh ? '正在思考…' : 'Thinking…'}</span>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>
              )}
            </div>
          </div>

          {/* Clean Compact Composer Bar */}
          <div className="mx-auto w-full max-w-[780px] shrink-0 px-3 pt-2 pb-1 sm:px-6">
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

            <div className="flex items-end gap-1.5 rounded-[24px] border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface)] px-2.5 py-2 shadow-sm focus-within:border-[var(--color-one-accent)] transition-colors">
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
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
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
                  capabilityMode === 'code'
                    ? isZh ? '描述你需要编写、重构或排查的代码问题…' : 'Describe code to write, refactor, or debug…'
                    : capabilityMode === 'translate'
                    ? isZh ? '粘贴需要翻译、润色或深度解读的段落…' : 'Paste text to translate, polish, or analyze…'
                    : isZh ? '向 ONE AI 提问…' : 'Message ONE AI…'
                }
                className="max-h-[140px] min-h-[36px] flex-1 resize-none bg-transparent px-1.5 py-1.5 text-sm text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] outline-none"
              />

              <button
                type="button"
                onClick={toggleHubLiveVoice}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  liveVoiceActive || isListening
                    ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                    : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]'
                }`}
                title={liveVoiceActive ? (isZh ? '结束实时语音对话' : 'End live voice') : (isZh ? '开启实时语音对话' : 'Start live voice')}
              >
                {liveVoiceActive ? <Mic className="h-4 w-4 animate-pulse" /> : <Mic className="h-4 w-4" />}
              </button>

              {isLoading ? (
                <button
                  type="button"
                  onClick={handleAbort}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                  title={isZh ? '停止生成' : 'Stop'}
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSend()}
                  disabled={!promptInput.trim() && attachedImages.length === 0}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-sky-500 to-cyan-400 text-slate-950 hover:brightness-110 disabled:opacity-30 cursor-pointer transition-all shadow-[0_0_16px_rgba(56,189,248,0.3)]"
                  title={isZh ? '发送' : 'Send'}
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </>
      
      {showAdminConsole && (
        <OneAiAdminConsole isZh={isZh} onClose={() => setShowAdminConsole(false)} />
      )}
    </div>
  );
};
