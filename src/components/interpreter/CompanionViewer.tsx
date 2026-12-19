import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  Loader2,
  Mic,
  MicOff,
  Radio,
  Send,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

export interface CompanionViewerProps {
  token: string;
  onExit: () => void;
}

type CompanionRoomMode = 'pair_bidirectional' | 'broadcast_multilingual';

interface CompanionSegment {
  id: string;
  seq: number;
  direction: 'A' | 'B';
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  startMs: number;
  endMs: number;
}

interface CompanionSessionMeta {
  id: string;
  title: string;
  myLanguage: string;
  otherLanguage: string;
  status: string;
  updatedAt: string;
}

interface LivePartialItem {
  segmentId: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
}

const RTL_LANGS = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'ug', 'yi']);

const BROADCAST_LANGUAGES: Array<{ code: string; label: string; bcp47: string }> = [
  { code: 'auto', label: '跟随房主译文', bcp47: 'zh-CN' },
  { code: 'zh', label: '简体中文', bcp47: 'zh-CN' },
  { code: 'en', label: 'English', bcp47: 'en-US' },
  { code: 'ar', label: 'العربية', bcp47: 'ar-SA' },
  { code: 'ja', label: '日本語', bcp47: 'ja-JP' },
  { code: 'ko', label: '한국어', bcp47: 'ko-KR' },
  { code: 'es', label: 'Español', bcp47: 'es-ES' },
  { code: 'fr', label: 'Français', bcp47: 'fr-FR' },
  { code: 'de', label: 'Deutsch', bcp47: 'de-DE' },
  { code: 'ru', label: 'Русский', bcp47: 'ru-RU' },
  { code: 'tr', label: 'Türkçe', bcp47: 'tr-TR' },
  { code: 'pt', label: 'Português', bcp47: 'pt-BR' },
  { code: 'id', label: 'Bahasa Indonesia', bcp47: 'id-ID' },
  { code: 'th', label: 'ไทย', bcp47: 'th-TH' },
  { code: 'vi', label: 'Tiếng Việt', bcp47: 'vi-VN' },
];

function langToSpeechBcp47(lang: string): string {
  const base = String(lang || '').toLowerCase().split(/[-_]/)[0];
  const found = BROADCAST_LANGUAGES.find((l) => l.code === base);
  return found?.bcp47 || (base === 'zh' ? 'zh-CN' : base || 'en-US');
}

function isRtlTextOrLang(lang: string, text?: string): boolean {
  const base = String(lang || '').toLowerCase().split(/[-_]/)[0];
  if (RTL_LANGS.has(base)) return true;
  if (text && /[\u0600-\u06FF\u0590-\u05FF]/.test(text) && !/[\u4E00-\u9FFF]/.test(text)) return true;
  return false;
}

export const CompanionViewer: React.FC<CompanionViewerProps> = ({ token, onExit }) => {
  const [session, setSession] = useState<CompanionSessionMeta | null>(null);
  const [segments, setSegments] = useState<CompanionSegment[]>([]);
  const [localizedMap, setLocalizedMap] = useState<Record<string, { lang: string; text: string }>>({});
  const [livePartial, setLivePartial] = useState<LivePartialItem | null>(null);
  const [roomMode, setRoomMode] = useState<CompanionRoomMode>('pair_bidirectional');
  const [guestCount, setGuestCount] = useState<number>(1);
  const [connState, setConnState] = useState<'connecting' | 'ws_live' | 'http_fallback' | 'error'>('connecting');
  const [error, setError] = useState<string | null>(null);

  const [preferredLang, setPreferredLang] = useState<string>('auto');
  const [autoSpeak, setAutoSpeak] = useState<boolean>(false);
  const [fontScale, setFontScale] = useState<number>(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Pair bi-directional guest reply state
  const [replyText, setReplyText] = useState<string>('');
  const [sendingReply, setSendingReply] = useState<boolean>(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [isListeningMic, setIsListeningMic] = useState<boolean>(false);
  const [micDraft, setMicDraft] = useState<string>('');

  const wsRef = useRef<WebSocket | null>(null);
  const recognitionRef = useRef<any>(null);
  const lastSpokenIdRef = useRef<string>('');
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const preferredLangRef = useRef<string>('auto');
  const autoSpeakRef = useRef<boolean>(false);

  useEffect(() => {
    preferredLangRef.current = preferredLang;
  }, [preferredLang]);

  useEffect(() => {
    autoSpeakRef.current = autoSpeak;
  }, [autoSpeak]);

  const speakText = useCallback((text: string, langCode: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const clean = String(text || '').trim();
    if (!clean) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = langToSpeechBcp47(langCode);
      window.speechSynthesis.speak(utter);
    } catch {}
  }, []);

  const upsertSegment = useCallback((incoming: CompanionSegment) => {
    setSegments((prev) => {
      const idx = prev.findIndex((s) => s.id === incoming.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = incoming;
        return next;
      }
      return [...prev, incoming].slice(-120);
    });
  }, []);

  // Primary WebSocket connection + exponential backoff reconnect + HTTP polling fallback
  useEffect(() => {
    let active = true;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const startHttpFallback = () => {
      if (pollTimer || !active) return;
      setConnState('http_fallback');
      const poll = async () => {
        try {
          const res = await fetch(`/api/interpreter/companion/${encodeURIComponent(token)}/stream`, {
            cache: 'no-store',
          });
          const data = await res.json();
          if (!active) return;
          if (!res.ok) {
            setError(data?.error || '扫码链接已过期或无效，请让对方重新生成二维码。');
            setConnState('error');
            return;
          }
          setError(null);
          setSession(data.session || null);
          if (data.roomMode === 'pair_bidirectional' || data.roomMode === 'broadcast_multilingual') {
            setRoomMode(data.roomMode);
          }
          if (typeof data.guestCount === 'number') setGuestCount(Math.max(1, data.guestCount));
          if (Array.isArray(data.segments)) {
            setSegments(data.segments);
          }
        } catch {}
      };
      void poll();
      pollTimer = setInterval(poll, 1400);
    };

    const stopHttpFallback = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const connectWs = () => {
      if (!active) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = new URLSearchParams({ token });
      if (preferredLangRef.current && preferredLangRef.current !== 'auto') {
        qs.set('lang', preferredLangRef.current);
      }
      const url = `${proto}//${window.location.host}/ws/interpreter-companion?${qs.toString()}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        startHttpFallback();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        reconnectAttempt = 0;
        stopHttpFallback();
        setConnState('ws_live');
        setError(null);
        pingTimer = setInterval(() => {
          try {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          } catch {}
        }, 20_000);
      };

      ws.onmessage = (ev) => {
        if (!active) return;
        let msg: any;
        try {
          msg = JSON.parse(String(ev.data || '{}'));
        } catch {
          return;
        }

        if (msg.type === 'room.sync') {
          setError(null);
          if (msg.session) setSession(msg.session);
          if (msg.roomMode === 'pair_bidirectional' || msg.roomMode === 'broadcast_multilingual') {
            setRoomMode(msg.roomMode);
          }
          if (typeof msg.guestCount === 'number') setGuestCount(Math.max(1, msg.guestCount));
          if (Array.isArray(msg.segments)) {
            setSegments(msg.segments);
            const last = msg.segments[msg.segments.length - 1];
            if (last?.id) lastSpokenIdRef.current = last.id;
          }
          return;
        }

        if (msg.type === 'room.presence') {
          if (typeof msg.guestCount === 'number') setGuestCount(Math.max(1, msg.guestCount));
          if (msg.roomMode === 'pair_bidirectional' || msg.roomMode === 'broadcast_multilingual') {
            setRoomMode(msg.roomMode);
          }
          return;
        }

        if (msg.type === 'room.mode_changed') {
          if (msg.roomMode === 'pair_bidirectional' || msg.roomMode === 'broadcast_multilingual') {
            setRoomMode(msg.roomMode);
          }
          if (typeof msg.guestCount === 'number') setGuestCount(Math.max(1, msg.guestCount));
          return;
        }

        if (msg.type === 'room.partial' && msg.partial) {
          setLivePartial(msg.partial);
          return;
        }

        if (msg.type === 'room.segment' && msg.segment) {
          const seg = msg.segment as CompanionSegment;
          setLivePartial((cur) => (cur?.segmentId === seg.id ? null : cur));
          upsertSegment(seg);
          if (
            autoSpeakRef.current &&
            !msg.isRevision &&
            !msg.fromCompanion &&
            seg.id !== lastSpokenIdRef.current &&
            preferredLangRef.current === 'auto'
          ) {
            lastSpokenIdRef.current = seg.id;
            speakText(seg.translatedText || seg.sourceText, seg.targetLanguage);
          }
          return;
        }

        if (msg.type === 'room.segment.localized' && msg.segmentId && msg.translatedText) {
          setLocalizedMap((prev) => ({
            ...prev,
            [String(msg.segmentId)]: {
              lang: String(msg.targetLanguage || preferredLangRef.current),
              text: String(msg.translatedText),
            },
          }));
          if (
            autoSpeakRef.current &&
            preferredLangRef.current !== 'auto' &&
            String(msg.segmentId) !== lastSpokenIdRef.current
          ) {
            lastSpokenIdRef.current = String(msg.segmentId);
            speakText(String(msg.translatedText), String(msg.targetLanguage || preferredLangRef.current));
          }
          return;
        }

        if (msg.type === 'room.guest_ack') {
          setSendingReply(false);
          setReplyError(null);
          return;
        }

        if (msg.type === 'room.error') {
          if (msg.code === 'invalid_token' || msg.code === 'not_found') {
            setError(String(msg.message || '扫码链接已失效，请重新扫码。'));
            setConnState('error');
          } else {
            setSendingReply(false);
            setReplyError(String(msg.message || '发送失败，请重试。'));
          }
        }
      };

      ws.onclose = (ev) => {
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!active) return;
        if (ev.code === 4401 || ev.code === 4403 || ev.code === 4404) {
          setConnState('error');
          return;
        }
        reconnectAttempt += 1;
        if (reconnectAttempt >= 2) {
          startHttpFallback();
        }
        const delay = Math.min(8000, 700 * Math.pow(1.6, reconnectAttempt));
        reconnectTimer = setTimeout(connectWs, delay);
      };

      ws.onerror = () => {
        // handled cleanly by onclose
      };
    };

    connectWs();

    return () => {
      active = false;
      stopHttpFallback();
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        wsRef.current?.close();
      } catch {}
      wsRef.current = null;
      try {
        recognitionRef.current?.stop();
      } catch {}
    };
  }, [token, speakText, upsertSegment]);

  // Smooth auto-scroll when new messages arrive
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [segments.length, livePartial?.translatedText]);

  const handleSelectLanguage = (nextLang: string) => {
    setPreferredLang(nextLang);
    if (nextLang === 'auto') {
      setLocalizedMap({});
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'room.set_language', language: nextLang }));
    }
  };

  const sendGuestUtterance = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean || sendingReply) return;
      setReplyError(null);
      setSendingReply(true);
      const sourceLanguage =
        preferredLangRef.current !== 'auto'
          ? preferredLangRef.current
          : session?.otherLanguage || 'auto';

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(
            JSON.stringify({
              type: 'room.guest_message',
              clientMsgId: `m_${Date.now().toString(36)}`,
              text: clean,
              sourceLanguage,
            }),
          );
          setReplyText('');
          setTimeout(() => setSendingReply(false), 3500);
          return;
        } catch {}
      }

      // HTTP REST fallback when WebSocket is unavailable
      try {
        const res = await fetch(`/api/interpreter/companion/${encodeURIComponent(token)}/utterance`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: clean, sourceLanguage }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setReplyError(data?.error || '发送失败，请重试。');
        } else {
          setReplyText('');
          if (data.segment) upsertSegment(data.segment);
        }
      } catch {
        setReplyError('网络异常，请检查连接后重试。');
      } finally {
        setSendingReply(false);
      }
    },
    [sendingReply, session?.otherLanguage, token, upsertSegment],
  );

  const supportsBrowserSpeech = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  }, []);

  const toggleGuestMic = () => {
    if (isListeningMic) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      setIsListeningMic(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setReplyError('当前浏览器暂不支持麦克风直录，可直接打字发送。');
      return;
    }
    setReplyError(null);
    const rec = new SpeechRec();
    const recLang =
      preferredLang !== 'auto' ? preferredLang : session?.otherLanguage || 'en';
    rec.lang = langToSpeechBcp47(recLang);
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let finalStr = '';
    rec.onstart = () => {
      setIsListeningMic(true);
      setMicDraft('');
    };
    rec.onresult = (event: any) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalStr += transcript;
        } else {
          interim += transcript;
        }
      }
      setMicDraft((finalStr + interim).trim());
    };
    rec.onerror = () => {
      setIsListeningMic(false);
    };
    rec.onend = () => {
      setIsListeningMic(false);
      const toSend = finalStr.trim();
      setMicDraft('');
      if (toSend) {
        void sendGuestUtterance(toSend);
      }
    };
    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setIsListeningMic(false);
    }
  };

  const handleCopy = (seg: CompanionSegment, shownTranslated: string) => {
    const content = `${seg.sourceText}\n${shownTranslated}`;
    void navigator.clipboard?.writeText(content).then(() => {
      setCopiedId(seg.id);
      setTimeout(() => setCopiedId((cur) => (cur === seg.id ? null : cur)), 1500);
    });
  };

  const isPairMode = roomMode === 'pair_bidirectional';

  return (
    <div className="flex h-[var(--one-vvh,100dvh)] w-full flex-col bg-[#0B0D11] text-[#F3F4F6]">
      {/* Compact Hairline Top Bar */}
      <header className="shrink-0 border-b border-white/10 bg-[#12151C] px-3 py-2.5 sm:px-5">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold tracking-wide text-[#F3F4F6]">ONE 独一同传室</span>
              <span className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-white/80">
                <Radio className={`h-2.5 w-2.5 ${connState === 'ws_live' ? 'text-emerald-400' : 'text-amber-400'}`} />
                {isPairMode ? '双人互译' : '多语广播'}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-white/55">
                <Users className="h-3 w-3" />
                {guestCount}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-white/50">
              {session ? `${session.title}` : '正在同步实时双语字幕…'}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Listener Mother Tongue Picker */}
            <label className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/12 bg-white/[0.04] px-2 text-xs text-white/85">
              <Globe className="h-3.5 w-3.5 text-[#60A5FA]" />
              <select
                value={preferredLang}
                onChange={(e) => handleSelectLanguage(e.target.value)}
                aria-label="选择我的字幕语言"
                className="bg-transparent text-xs text-white focus:outline-none cursor-pointer"
              >
                {BROADCAST_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code} className="bg-[#12151C] text-white">
                    {l.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Font Size Controls */}
            <div className="hidden sm:flex items-center rounded-lg border border-white/12 bg-white/[0.04] text-xs">
              <button
                type="button"
                onClick={() => setFontScale((s) => Math.max(0.85, Number((s - 0.12).toFixed(2))))}
                className="h-8 px-2 text-white/75 hover:text-white cursor-pointer"
                title="缩小字号"
              >
                A-
              </button>
              <button
                type="button"
                onClick={() => setFontScale((s) => Math.min(1.45, Number((s + 0.12).toFixed(2))))}
                className="h-8 px-2 text-white/75 hover:text-white cursor-pointer"
                title="放大字号"
              >
                A+
              </button>
            </div>

            {/* Auto Read Aloud */}
            <button
              type="button"
              onClick={() => setAutoSpeak((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition cursor-pointer ${
                autoSpeak
                  ? 'border-[#2563EB] bg-[#2563EB]/20 text-[#93C5FD]'
                  : 'border-white/12 bg-white/[0.04] text-white/75 hover:text-white'
              }`}
              title="自动朗读新译文"
            >
              {autoSpeak ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{autoSpeak ? '朗读开' : '朗读'}</span>
            </button>

            <button
              type="button"
              onClick={onExit}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/12 bg-white/[0.04] text-white/70 hover:text-white cursor-pointer"
              aria-label="退出伴随字幕"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Live Stream */}
      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-3xl space-y-3">
          {error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-center text-sm text-red-200">
              {error}
            </div>
          ) : segments.length === 0 && !livePartial ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-white/10 bg-[#12151C] px-6 py-16 text-center">
              <Loader2 className="mb-3 h-6 w-6 animate-spin text-[#60A5FA]" />
              <p className="text-sm font-medium text-white/90">已连接实时同传室，等待说话…</p>
              <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-white/50">
                {isPairMode
                  ? '主设备开口即可实时显示双语字幕；您也可以直接在下方按住说话或打字回复。'
                  : '右上角可自由切换您的母语，系统将实时为您推送专属语种同传字幕。'}
              </p>
            </div>
          ) : (
            <>
              {segments.map((seg) => {
                const localized = preferredLang !== 'auto' ? localizedMap[seg.id] : undefined;
                const displayLang = localized?.lang || seg.targetLanguage;
                const displayTranslated = localized?.text || seg.translatedText || seg.sourceText;
                const srcRtl = isRtlTextOrLang(seg.sourceLanguage, seg.sourceText);
                const tgtRtl = isRtlTextOrLang(displayLang, displayTranslated);
                const isFromGuest = seg.speakerLabel.includes('扫码') || seg.direction === 'B';

                return (
                  <article
                    key={seg.id}
                    className={`rounded-xl border p-4 transition-colors ${
                      isFromGuest
                        ? 'border-[#2563EB]/30 bg-[#2563EB]/[0.07]'
                        : 'border-white/10 bg-[#141720]'
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-white/45">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-white/75">{seg.speakerLabel}</span>
                        <span className="font-mono uppercase">{seg.sourceLanguage} → {displayLang}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => speakText(displayTranslated, displayLang)}
                          className="rounded p-1 text-white/55 hover:bg-white/10 hover:text-white cursor-pointer"
                          title="朗读本句"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopy(seg, displayTranslated)}
                          className="rounded p-1 text-white/55 hover:bg-white/10 hover:text-white cursor-pointer"
                          title="复制"
                        >
                          {copiedId === seg.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <p
                      dir={tgtRtl ? 'rtl' : 'ltr'}
                      style={{ fontSize: `${Math.round(19 * fontScale)}px` }}
                      className="font-semibold leading-snug text-white whitespace-pre-wrap break-words"
                    >
                      {displayTranslated}
                    </p>
                    {seg.sourceText && seg.sourceText !== displayTranslated && (
                      <p
                        dir={srcRtl ? 'rtl' : 'ltr'}
                        style={{ fontSize: `${Math.round(13.5 * fontScale)}px` }}
                        className="mt-2 border-t border-white/10 pt-2 leading-relaxed text-white/60 whitespace-pre-wrap break-words"
                      >
                        {seg.sourceText}
                      </p>
                    )}
                  </article>
                );
              })}

              {livePartial && (livePartial.sourceText || livePartial.translatedText) && (
                <article className="rounded-xl border border-[#2563EB]/40 bg-[#2563EB]/10 p-4">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#93C5FD]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>实时同传中 · {livePartial.speakerLabel}</span>
                  </div>
                  <p
                    dir={isRtlTextOrLang(livePartial.targetLanguage, livePartial.translatedText) ? 'rtl' : 'ltr'}
                    style={{ fontSize: `${Math.round(19 * fontScale)}px` }}
                    className="font-semibold leading-snug text-white whitespace-pre-wrap break-words"
                  >
                    {livePartial.translatedText || '正在生成译文…'}
                  </p>
                  {livePartial.sourceText && (
                    <p
                      dir={isRtlTextOrLang(livePartial.sourceLanguage, livePartial.sourceText) ? 'rtl' : 'ltr'}
                      className="mt-1.5 text-xs text-white/60 whitespace-pre-wrap break-words"
                    >
                      {livePartial.sourceText}
                    </p>
                  )}
                </article>
              )}
            </>
          )}
          <div ref={bottomRef} />
        </div>
      </main>

      {/* Pair Bi-Directional Reply Dock (Zero-Login Guest Voice & Text Reply) */}
      {isPairMode && !error && (
        <footer className="shrink-0 border-t border-white/10 bg-[#12151C] px-3 py-3 sm:px-5">
          <div className="mx-auto max-w-3xl space-y-2">
            {replyError && (
              <div className="text-xs text-amber-300">{replyError}</div>
            )}
            {isListeningMic && (
              <div className="flex items-center justify-between rounded-lg border border-[#2563EB]/40 bg-[#2563EB]/10 px-3 py-1.5 text-xs text-[#93C5FD]">
                <span>正在聆听您说话… {micDraft ? `「${micDraft}」` : ''}</span>
                <button
                  type="button"
                  onClick={toggleGuestMic}
                  className="font-medium text-white underline cursor-pointer"
                >
                  完成发送
                </button>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendGuestUtterance(replyText);
              }}
              className="flex items-center gap-2"
            >
              {supportsBrowserSpeech && (
                <button
                  type="button"
                  onClick={toggleGuestMic}
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition cursor-pointer ${
                    isListeningMic
                      ? 'bg-red-600 text-white'
                      : 'border border-white/15 bg-white/[0.06] text-white/85 hover:bg-white/10'
                  }`}
                  title={isListeningMic ? '停止录音并发送' : '点击说话回复'}
                >
                  {isListeningMic ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
              )}
              <input
                type="text"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="用您的母语打字或点击左侧麦克风回复，主设备将实时收到译文…"
                className="h-10 min-w-0 flex-1 rounded-xl border border-white/12 bg-white/[0.05] px-3.5 text-sm text-white placeholder:text-white/40 focus:border-[#2563EB] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!replyText.trim() || sendingReply}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#2563EB] px-4 text-xs font-medium text-white transition hover:bg-[#1D4ED8] disabled:opacity-45 cursor-pointer"
              >
                {sendingReply ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                <span>翻译发送</span>
              </button>
            </form>
          </div>
        </footer>
      )}
    </div>
  );
};

export default CompanionViewer;
