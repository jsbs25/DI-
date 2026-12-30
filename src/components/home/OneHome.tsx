import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Brain,
  CalendarCheck2,
  Check,
  Cloud,
  CloudFog,
  CloudRain,
  CloudSnow,
  CloudSun,
  Code2,
  Copy,
  Cpu,
  Globe2,
  GraduationCap,
  Languages,
  Loader2,
  MapPin,
  MessageCircle,
  Monitor,
  Palette,
  RefreshCw,
  Search,
  Square,
  Sun,
  Users,
  Volume2,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import type {
  Conversation,
  CreatorArticle,
  GlobeCountryStat,
  GlobeUserNode,
  Language,
  Post,
  User,
} from '../../types/index.ts';
import type { UnifiedSearchResultItem } from '../../core/unifiedCore.ts';
import { apiUrl } from '../../apiBase.ts';
import { atelierInkBus } from '../atelier/atelierInkBus.ts';
import { isComputerControlCommand, runAutonomousDesktopTask } from '../../services/jarvis/localDesktopBridge.ts';

const HOME_PROVERBS: { ar: string; zh: string; en: string }[] = [
  { ar: 'الْحِكْمَةُ تَنْبُعُ مِنْ تَأَمُّلِ الْكَلِمَاتِ', zh: '智慧源于对文字的深思。', en: 'Wisdom flows from the contemplation of words.' },
  { ar: 'مَنْ جَدَّ وَجَدَ، وَمَنْ زَرَعَ حَصَدَ', zh: '谁努力，谁就有收获；谁播种，谁就有收成。', en: 'Whoever strives will find, and whoever sows will reap.' },
  { ar: 'الْعِلْمُ نُورٌ، وَالْجَهْلُ ظُلْمَةٌ', zh: '知识是光，无知是黑暗。', en: 'Knowledge is light, and ignorance is darkness.' },
  { ar: 'الصَّبْرُ مِفْتَاحُ الْفَرَجِ', zh: '忍耐是打开困境的钥匙。', en: 'Patience is the key to relief.' },
  { ar: 'الْكِتَابُ خَيْرُ جَلِيسٍ', zh: '书是最好的伙伴。', en: 'A book is the best companion.' },
  { ar: 'خَيْرُ الْكَلَامِ مَا قَلَّ وَدَلَّ', zh: '最好的话，简短而有分量。', en: 'The best speech is brief and meaningful.' },
  { ar: 'قَلِيلٌ دَائِمٌ خَيْرٌ مِنْ كَثِيرٍ مُنْقَطِعٍ', zh: '细水长流的坚持，胜过转瞬即逝的狂热。', en: 'A little that continues is better than a lot that stops.' },
];

interface GeoSnapshot {
  locationName: string;
  timezone: string;
  temperatureC: number;
  humidityPct: number;
  conditionZh: string;
  conditionEn: string;
  loading: boolean;
  gpsPending: boolean;
}

type Props = {
  lang: Language;
  currentUser: User | null;
  nodes: GlobeUserNode[];
  countries: GlobeCountryStat[];
  posts: Post[];
  articles: CreatorArticle[];
  conversations: Conversation[];
  focusCoordinates: { lat: number; lng: number; timestamp?: number } | null;
  onSelectCountry: (countryCode: string | null) => void;
  onSelectUser: (user: GlobeUserNode) => void;
  onSelectTab: (tab: string) => void;
  onOpenBook?: (bookId: string) => void;
  onQuickCall?: (kind: 'audio' | 'video', target: { targetUserId?: string; conversationId?: string }) => void;
  onOpenConversation?: (conversationId: string) => void;
  onOpenCallCenter?: () => void;
  immersive?: boolean;
  onImmersiveChange?: (v: boolean) => void;
  unreadCommCount?: number;
  onSelectLang?: (lang: Language) => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
};

const DEFAULT_GEO: GeoSnapshot = {
  locationName: '北京',
  timezone: 'Asia/Shanghai',
  temperatureC: 16,
  humidityPct: 45,
  conditionZh: '晴朗',
  conditionEn: 'Clear',
  loading: true,
  gpsPending: false,
};

const RETIRED_TABS = new Set(['research', 'media', 'venus', 'saturn']);

function formatClockParts(
  date: Date,
  lang: Language,
  timeZone?: string,
): { hhmm: string; seconds: string; dateLine: string } {
  try {
    const timeStr = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: timeZone || undefined,
    }).format(date);
    const [hh = '00', mm = '00', ss = '00'] = timeStr.split(':');
    const locale = lang === 'ar' ? 'ar-SA' : lang === 'en' ? 'en-US' : 'zh-CN';
    const dateLine = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      weekday: 'short',
      timeZone: timeZone || undefined,
    }).format(date);
    return { hhmm: `${hh}:${mm}`, seconds: ss, dateLine };
  } catch {
    const raw = date.toTimeString().slice(0, 8);
    return {
      hhmm: raw.slice(0, 5),
      seconds: raw.slice(6, 8),
      dateLine: date.toLocaleDateString(),
    };
  }
}

function pickWeatherIcon(conditionZh: string, conditionEn: string): React.ComponentType<{ className?: string }> {
  const text = `${conditionZh} ${conditionEn}`.toLowerCase();
  if (text.includes('snow') || text.includes('雪')) return CloudSnow;
  if (text.includes('rain') || text.includes('shower') || text.includes('drizzle') || text.includes('雨') || text.includes('雷')) return CloudRain;
  if (text.includes('fog') || text.includes('mist') || text.includes('haze') || text.includes('雾') || text.includes('霾')) return CloudFog;
  if (text.includes('wind') || text.includes('风')) return Wind;
  if (text.includes('partly') || text.includes('多云') || text.includes('少云')) return CloudSun;
  if (text.includes('cloud') || text.includes('overcast') || text.includes('阴')) return Cloud;
  return Sun;
}

/** Isolated 1Hz precision telemetry clock (never re-renders parent OneHome) */
const LiveTelemetryClock: React.FC<{ lang: Language; timezone: string }> = React.memo(({ lang, timezone }) => {
  const [now, setNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const clock = useMemo(() => formatClockParts(now, lang, timezone), [now, lang, timezone]);
  return (
    <div className="inline-flex items-center gap-2.5 rounded-full border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/80 px-3.5 py-1.5 backdrop-blur-xl">
      <span className="atelier-mono text-[11px] text-[var(--ink-stone)] hidden sm:inline">
        {clock.dateLine}
      </span>
      <span className="hidden sm:inline text-[var(--hairline-strong)]">·</span>
      <time dateTime={now.toISOString()} className="atelier-mono text-[13px] font-medium tracking-[0.06em] text-[var(--ink-primary)] tabular-nums">
        {clock.hhmm}
        <span className="text-[var(--accent-brass)]">:{clock.seconds}</span>
      </time>
    </div>
  );
});

const WAVE_HEIGHTS = [28, 52, 74, 42, 88, 64, 96, 48, 82, 58, 90, 44, 68, 36];

export const OneHome: React.FC<Props> = ({
  lang,
  currentUser,
  onSelectTab,
  onOpenBook,
  unreadCommCount = 0,
}) => {
  const isEn = lang === 'en';
  const isAr = lang === 'ar';

  const [geo, setGeo] = useState<GeoSnapshot>(DEFAULT_GEO);
  const [dueVocabCount, setDueVocabCount] = useState<number>(0);
  const [proverbIdx, setProverbIdx] = useState<number>(0);
  const [copiedProverb, setCopiedProverb] = useState(false);

  const [commandInput, setCommandInput] = useState('');
  const [commandFocused, setCommandFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<UnifiedSearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [computerRun, setComputerRun] = useState<{
    running: boolean;
    ok?: boolean;
    goal: string;
    status: string;
  } | null>(null);
  const computerAbortRef = useRef<AbortController | null>(null);

  const audioSpeechRef = useRef<SpeechSynthesisUtterance | null>(null);
  const commandBoxRef = useRef<HTMLDivElement | null>(null);
  const commandInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (commandBoxRef.current && !commandBoxRef.current.contains(e.target as Node)) {
        setCommandFocused(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  const fetchWeatherSnapshot = useCallback(async (coords?: { lat: number; lon: number }) => {
    try {
      const qs = new URLSearchParams();
      if (coords) {
        qs.set('lat', String(coords.lat));
        qs.set('lon', String(coords.lon));
      } else {
        try {
          const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (browserTz) qs.set('tz', browserTz);
        } catch {}
      }
      const res = await fetch(apiUrl(`/api/environment/weather${qs.toString() ? `?${qs.toString()}` : ''}`), {
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      if (!d?.success) throw new Error('weather_failed');
      setGeo({
        locationName: String(d.locationName || '北京'),
        timezone: String(d.timezone || 'Asia/Shanghai'),
        temperatureC: Number(d.temperatureC ?? 16),
        humidityPct: Number(d.humidityPct ?? 45),
        conditionZh: String(d.conditionZh || '晴朗'),
        conditionEn: String(d.conditionEn || 'Clear'),
        loading: false,
        gpsPending: false,
      });
    } catch {
      setGeo((prev) => ({ ...prev, loading: false, gpsPending: false }));
    }
  }, []);

  useEffect(() => {
    void fetchWeatherSnapshot();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void fetchWeatherSnapshot();
      }
    }, 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [fetchWeatherSnapshot]);

  const handleRequestGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      void fetchWeatherSnapshot();
      return;
    }
    setGeo((prev) => ({ ...prev, gpsPending: true }));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void fetchWeatherSnapshot({
          lat: Number(pos.coords.latitude.toFixed(4)),
          lon: Number(pos.coords.longitude.toFixed(4)),
        });
      },
      () => {
        setGeo((prev) => ({ ...prev, gpsPending: false }));
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 5 * 60 * 1000 },
    );
  }, [fetchWeatherSnapshot]);

  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/api/language-intel/vocabulary/due'), { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const arr = Array.isArray(data?.cards) ? data.cards : Array.isArray(data?.items) ? data.items : [];
        setDueVocabCount(arr.length);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  useEffect(() => {
    const q = commandInput.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(apiUrl(`/api/unified/search?q=${encodeURIComponent(q)}&limit=6`), {
          credentials: 'include',
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const items: UnifiedSearchResultItem[] = Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.results)
            ? data.results
            : [];
        setSearchResults(items.filter((item) => !RETIRED_TABS.has(item.module)).slice(0, 6));
      } catch {
        if (!controller.signal.aborted) setSearchResults([]);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [commandInput]);

  const activeProverb = HOME_PROVERBS[proverbIdx % HOME_PROVERBS.length];
  const WeatherIcon = pickWeatherIcon(geo.conditionZh, geo.conditionEn);

  const shortCityLabel = useMemo(() => {
    const raw = (geo.locationName || '').trim();
    if (!raw) return isEn ? 'Beijing' : '北京';
    if (raw.includes('·')) return raw.split('·')[0].trim();
    return raw;
  }, [geo.locationName, isEn]);

  const handleSpeakProverb = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(activeProverb.ar);
      utter.lang = 'ar-SA';
      utter.rate = 0.88;
      audioSpeechRef.current = utter;
      window.speechSynthesis.speak(utter);
    } catch {}
  };

  const handleCopyProverb = async () => {
    try {
      await navigator.clipboard.writeText(`${activeProverb.ar} — ${isEn ? activeProverb.en : activeProverb.zh}`);
      setCopiedProverb(true);
      window.setTimeout(() => setCopiedProverb(false), 1600);
    } catch {}
  };

  const launchAiWithMode = useCallback(
    (mode: string, prompt?: string) => {
      try {
        window.sessionStorage.setItem('one_ai_pending_mode', mode);
        if (prompt) window.sessionStorage.setItem('one_ai_pending_prompt', prompt);
      } catch {}
      window.dispatchEvent(new CustomEvent('one-ai-dispatch', { detail: { mode, prompt } }));
      onSelectTab('aihub');
    },
    [onSelectTab],
  );

  const dispatchPromptToAi = useCallback(
    (rawPrompt: string) => {
      const trimmed = rawPrompt.trim();
      if (!trimmed) {
        onSelectTab('aihub');
        return;
      }

      if (trimmed.length <= 16) {
        if (/^(帮我|我要|打开|进入|去)?(数字)?图书馆|书架|看书$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('library');
          return;
        }
        if (/^(帮我|我要|打开|进入|去)?(实时)?(翻译|同声传译|同传)$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('interpreter');
          return;
        }
        if (/^(帮我|我要|打开|进入|去)?(语言中心|阿语|阿拉伯语|学阿语)$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('arabic-learning');
          return;
        }
        if (/^(帮我|我要|打开|进入|去)?(控机台|控机|电脑控制|连接电脑)$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('console');
          return;
        }
        if (/^(帮我|我要|打开|看看|查看)?(日程|个人日程|待办|任务)$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          window.dispatchEvent(new Event('one:open-personal-os'));
          return;
        }
        if (currentUser && /^(帮我|我要|打开|进入|去)?(通讯|通讯中心|聊天|消息)$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('chat');
          return;
        }
      }

      if (isComputerControlCommand(trimmed)) {
        computerAbortRef.current?.abort();
        const ac = new AbortController();
        computerAbortRef.current = ac;
        setCommandInput('');
        setCommandFocused(false);
        setComputerRun({
          running: true,
          goal: trimmed,
          status: isEn ? 'Connecting to Mac engine…' : '正在本机极速执行…',
        });
        void runAutonomousDesktopTask(
          trimmed,
          (progressText) => {
            setComputerRun((prev) => (prev ? { ...prev, status: progressText } : prev));
          },
          undefined,
          ac.signal,
        ).then((res) => {
          setComputerRun({
            running: false,
            ok: res.ok,
            goal: trimmed,
            status: res.summary,
          });
          if (res.importedBookId && onOpenBook) {
            onOpenBook(res.importedBookId);
          }
        });
        return;
      }

      try {
        window.sessionStorage.setItem('one_ai_pending_prompt', trimmed);
      } catch {}
      window.dispatchEvent(new CustomEvent('one-ai-dispatch', { detail: { prompt: trimmed } }));
      setCommandInput('');
      setCommandFocused(false);
      onSelectTab('aihub');
    },
    [currentUser, isEn, onOpenBook, onSelectTab],
  );

  useEffect(() => {
    return atelierInkBus.registerCallbacks({
      onHomeQuickAsk: (text) => dispatchPromptToAi(text),
      onHomeOpenAi: () => onSelectTab('aihub'),
      onHomeOpenTranslate: () => onSelectTab('interpreter'),
    });
  }, [dispatchPromptToAi, onSelectTab]);

  const handleCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    dispatchPromptToAi(commandInput);
  };

  const handleSelectSearchHit = (hit: UnifiedSearchResultItem) => {
    setCommandInput('');
    setCommandFocused(false);
    if (hit.module === 'library' && hit.targetId && onOpenBook) {
      onOpenBook(hit.targetId);
      return;
    }
    if (hit.module === 'personal-os') {
      window.dispatchEvent(new Event('one:open-personal-os'));
      return;
    }
    if (RETIRED_TABS.has(hit.module)) {
      onSelectTab('globe');
      return;
    }
    onSelectTab(hit.module);
  };

  const canUseBrowser = currentUser?.memberNumber === '00001' || currentUser?.memberNumber === '00002';

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative flex min-h-[100dvh] w-full flex-col overflow-x-hidden bg-transparent text-[var(--ink-primary)] pt-[calc(var(--one-topbar-h,54px)+var(--one-safe-top,0px))] pb-[108px]"
    >
      {/* Ambient Precision Gyroscope / Holographic Orbital Halo */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 flex items-start justify-center overflow-hidden pt-10 opacity-75"
      >
        <svg
          viewBox="0 0 800 800"
          className="h-[680px] w-[680px] sm:h-[820px] sm:w-[820px] -mt-44 text-[var(--accent-brass)]"
        >
          <defs>
            <radialGradient id="one-home-halo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.13" />
              <stop offset="55%" stopColor="currentColor" stopOpacity="0.03" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="400" cy="400" r="360" fill="url(#one-home-halo)" />
          <g className="origin-center animate-[spin_90s_linear_infinite]" opacity="0.22">
            <circle cx="400" cy="400" r="290" fill="none" stroke="currentColor" strokeWidth="0.7" strokeDasharray="3 10" />
            <circle cx="400" cy="400" r="230" fill="none" stroke="currentColor" strokeWidth="0.6" strokeDasharray="80 28" />
          </g>
          <g className="origin-center animate-[spin_140s_linear_infinite_reverse]" opacity="0.16">
            <circle cx="400" cy="400" r="340" fill="none" stroke="currentColor" strokeWidth="0.6" strokeDasharray="1 18" />
            <line x1="400" y1="52" x2="400" y2="74" stroke="currentColor" strokeWidth="1" />
            <line x1="400" y1="726" x2="400" y2="748" stroke="currentColor" strokeWidth="1" />
            <line x1="52" y1="400" x2="74" y2="400" stroke="currentColor" strokeWidth="1" />
            <line x1="726" y1="400" x2="748" y2="400" stroke="currentColor" strokeWidth="1" />
          </g>
        </svg>
      </div>

      {/* Main Spatial Command Deck Container */}
      <div className="relative z-10 mx-auto flex w-full max-w-[1120px] flex-1 flex-col justify-center px-4 sm:px-8 pt-2 sm:pt-3 pb-4">
        {/* 1. Top Precision Telemetry Bar */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5 rounded-full border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/80 px-3.5 py-1.5 backdrop-blur-xl">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent-brass)] opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent-brass)]" />
            </span>
            <span className="atelier-mono text-[10.5px] uppercase tracking-[0.2em] text-[var(--ink-primary)]">
              ONE · NEURAL OS
            </span>
            <span className="hidden sm:inline text-[var(--hairline-strong)]">|</span>
            <span className="hidden sm:inline atelier-mono text-[10px] tracking-[0.12em] text-[var(--accent-brass)]">
              4 ENGINES ONLINE
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRequestGps}
              disabled={geo.gpsPending}
              title={isEn ? 'Update live GPS weather' : '点击校准当前城市与实时天气'}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/80 px-3.5 py-1.5 text-[12px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--ink-primary)] backdrop-blur-xl transition-colors cursor-pointer disabled:opacity-55"
            >
              <WeatherIcon className="h-3.5 w-3.5 text-[var(--accent-brass)] shrink-0" />
              <span className="atelier-mono tabular-nums text-[var(--ink-primary)]">{Math.round(geo.temperatureC)}°C</span>
              <span className="hidden sm:inline">{isEn ? geo.conditionEn : geo.conditionZh}</span>
              <span className="text-[var(--hairline-strong)]">·</span>
              {geo.gpsPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <MapPin className="h-3 w-3 text-[var(--ink-archive)]" />}
              <span>{shortCityLabel}</span>
            </button>
            <LiveTelemetryClock lang={lang} timezone={geo.timezone} />
          </div>
        </header>

        {/* 2. Centerpiece Hero + Quantum Neural Omni-Command Console */}
        <section className="mt-5 sm:mt-6 flex flex-col items-center text-center">
          <div className="atelier-mono text-[10.5px] uppercase tracking-[0.26em] text-[var(--accent-brass)]">
            {isEn ? 'SOVEREIGN INTELLIGENCE · LANGUAGE · KNOWLEDGE · CONTROL' : '智核推演 · 零延迟同传 · 全本典籍 · 一念控机'}
          </div>
          <h1 className="mt-2.5 atelier-serif-zh one-metallic-numerals text-[clamp(2rem,4.6vw,3.4rem)] font-medium leading-[1.12] tracking-[0.04em] text-[var(--ink-primary)]">
            {isEn ? 'One Command. Infinite Depth.' : isAr ? 'أمر واحد. ذكاء لا محدود.' : '万象智核，一念即达'}
          </h1>

          {/* Quantum Omni-Command Bar */}
          <div ref={commandBoxRef} className="relative mt-4 sm:mt-5 w-full max-w-[740px]">
            <form
              onSubmit={handleCommandSubmit}
              className="one-quantum-beam one-quantum-console flex items-center gap-2.5 rounded-[14px] border border-[var(--accent-brass)]/40 bg-[var(--bg-elevated)]/92 backdrop-blur-2xl pl-4 pr-2 py-2.5 shadow-[0_24px_70px_rgba(0,0,0,0.45)] focus-within:border-[var(--accent-brass)] transition-all"
            >
              <Search className="h-4 w-4 shrink-0 text-[var(--accent-brass)]" aria-hidden="true" />
              <input
                ref={commandInputRef}
                type="text"
                value={commandInput}
                onFocus={() => setCommandFocused(true)}
                onChange={(e) => setCommandInput(e.target.value)}
                placeholder={
                  isEn
                    ? 'Ask AI anything, search any book, translate, or control your Mac…'
                    : isAr
                      ? 'اسأل الذكاء الاصطناعي، ابحث في الكتب، أو تحكّم بجهازك…'
                      : '向 AI 发问、直搜现代小说或古兰经、启动同传，或一句话操控电脑…'
                }
                className="min-w-0 flex-1 bg-transparent py-1 text-[14.5px] sm:text-[15.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex h-10 items-center gap-1.5 rounded-[9px] bg-[var(--accent-brass)] px-5 text-[13px] font-medium tracking-[0.04em] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>{isEn ? 'Launch' : '执行'}</span>
                <ArrowRight className="h-3.5 w-3.5 stroke-[2]" />
              </button>
            </form>

            {/* Instant Capability Trigger Pills */}
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
              {[
                {
                  id: 'p_think',
                  label: isEn ? 'Deep Think' : '深度推理 S2',
                  icon: Brain,
                  onClick: () => launchAiWithMode('think'),
                },
                {
                  id: 'p_council',
                  label: isEn ? 'Expert Council' : '多专家议会',
                  icon: Users,
                  onClick: () => launchAiWithMode('council'),
                },
                {
                  id: 'p_build',
                  label: isEn ? 'Live Code Canvas' : '实时代码画布',
                  icon: Code2,
                  onClick: () => launchAiWithMode('build'),
                },
                {
                  id: 'p_draw',
                  label: isEn ? 'AI Studio Draw' : '视觉绘图',
                  icon: Palette,
                  onClick: () => launchAiWithMode('draw'),
                },
                {
                  id: 'p_interpret',
                  label: isEn ? 'Live Interpreter' : '立即同声传译',
                  icon: AudioLines,
                  onClick: () => onSelectTab('interpreter'),
                },
              ].map((pill) => {
                const Icon = pill.icon;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={pill.onClick}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/80 px-3 py-1.5 text-[11.5px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/65 hover:text-[var(--accent-brass)] backdrop-blur-md transition-all cursor-pointer"
                  >
                    <Icon className="h-3 w-3 text-[var(--accent-brass)]" />
                    <span>{pill.label}</span>
                  </button>
                );
              })}
            </div>

            {computerRun && (
              <div className="mt-3 flex items-center justify-between gap-2.5 rounded-[10px] border border-[var(--accent-brass)]/35 bg-[var(--bg-elevated)] px-4 py-2.5 text-[12.5px]">
                <div className="flex min-w-0 items-center gap-2">
                  {computerRun.running ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-brass)]" />
                  ) : (
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        computerRun.ok ? 'bg-[var(--accent-brass)]' : 'bg-[var(--accent-vermilion)]'
                      }`}
                    />
                  )}
                  <span className="truncate text-[var(--ink-primary)]">{computerRun.status}</span>
                </div>
                {computerRun.running ? (
                  <button
                    type="button"
                    onClick={() => computerAbortRef.current?.abort()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-[6px] border border-[var(--hairline-strong)] px-2.5 py-1 text-[11px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>{isEn ? 'Stop' : '停止'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setComputerRun(null)}
                    aria-label="关闭"
                    className="shrink-0 rounded-[5px] p-1 text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            {commandFocused && commandInput.trim() && (
              <div className="atelier-popover absolute inset-x-0 top-[64px] z-40 rounded-[12px] p-2 space-y-1 text-left">
                <button
                  type="button"
                  onClick={() => dispatchPromptToAi(commandInput)}
                  className="flex w-full items-center justify-between gap-2 rounded-[8px] px-3.5 py-2.5 text-[13px] text-[var(--ink-primary)] bg-[var(--accent-brass-soft)] hover:opacity-90 transition cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0 font-medium">
                    {isComputerControlCommand(commandInput) ? (
                      <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brass)]" />
                    ) : (
                      <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brass)]" />
                    )}
                    <span className="truncate">
                      {isComputerControlCommand(commandInput)
                        ? `一句话直接操控电脑：「${commandInput.trim()}」`
                        : `发送给 ONE AI 中心：「${commandInput.trim()}」`}
                    </span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brass)]" />
                </button>

                {searching ? (
                  <div className="flex items-center gap-2 px-3.5 py-2 text-xs text-[var(--ink-archive)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{isEn ? 'Searching workspace…' : '正在检索站内书库与知识…'}</span>
                  </div>
                ) : searchResults.length > 0 ? (
                  <div className="divide-y divide-[var(--hairline)] pt-0.5">
                    {searchResults.map((hit) => (
                      <button
                        key={hit.id}
                        type="button"
                        onClick={() => handleSelectSearchHit(hit)}
                        className="flex w-full items-center justify-between gap-2 rounded-[7px] px-3.5 py-2 text-[13px] hover:bg-[var(--i2-fill)] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--ink-primary)] truncate">{hit.title}</div>
                          {(hit.subtitle || hit.snippet) && (
                            <div className="text-[11.5px] text-[var(--ink-stone)] truncate">
                              {hit.subtitle || hit.snippet}
                            </div>
                          )}
                        </div>
                        <span className="shrink-0 atelier-mono text-[10px] uppercase tracking-[0.04em] text-[var(--accent-brass)]">
                          {hit.type}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </section>

        {/* 3. Asymmetric Spatial Flagship Bento Grid — 4 Core Neural Modules */}
        <section aria-label={isEn ? 'Core Engines' : '四大核心引擎'} className="mt-6 sm:mt-7 grid grid-cols-1 lg:grid-cols-12 gap-3.5">
          {/* MODULE 01: AI CENTER (Hero 7-col Spatial Card) */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => onSelectTab('aihub')}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectTab('aihub'); } }}
            className="one-quantum-card group relative lg:col-span-7 overflow-hidden rounded-[16px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/88 backdrop-blur-xl p-5 text-left transition-all duration-300 hover:border-[var(--accent-brass)]/65 hover:-translate-y-0.5 cursor-pointer flex flex-col justify-between min-h-[184px]"
          >
            {/* Ambient Neural Constellation Graphic */}
            <svg
              aria-hidden="true"
              viewBox="0 0 260 180"
              className="pointer-events-none absolute -right-4 -top-4 h-[190px] w-[250px] text-[var(--accent-brass)] opacity-35 group-hover:opacity-65 transition-opacity duration-500"
            >
              <g stroke="currentColor" strokeWidth="0.8" fill="none">
                <line x1="60" y1="90" x2="140" y2="48" opacity="0.5" />
                <line x1="60" y1="90" x2="148" y2="128" opacity="0.5" />
                <line x1="140" y1="48" x2="215" y2="86" opacity="0.7" />
                <line x1="148" y1="128" x2="215" y2="86" opacity="0.7" />
                <line x1="140" y1="48" x2="148" y2="128" strokeDasharray="3 4" opacity="0.4" />
                <circle cx="140" cy="88" r="64" strokeDasharray="2 7" opacity="0.3" />
              </g>
              <circle cx="60" cy="90" r="3.5" fill="currentColor" />
              <circle cx="140" cy="48" r="4" fill="currentColor" />
              <circle cx="148" cy="128" r="3.5" fill="currentColor" />
              <circle cx="215" cy="86" r="5" fill="currentColor" />
            </svg>

            <div className="relative z-10 flex items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-2 atelier-mono text-[10px] uppercase tracking-[0.2em] text-[var(--accent-brass)]">
                  <span>01</span>
                  <span className="h-1 w-1 rounded-full bg-[var(--accent-brass)]" />
                  <span>MULTI-ENGINE NEURAL CORE</span>
                </div>
                <h2 className="mt-2 atelier-serif-zh text-[24px] font-medium tracking-[0.03em] text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {isAr ? 'مركز الذكاء' : isEn ? 'AI Command Center' : 'AI 智核中心'}
                </h2>
                <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[var(--ink-stone)]">
                  {isEn
                    ? 'Deep S2 reasoning, live React/SVG Canvas, multi-expert Council, Futures matrix & Cognitive Memory Graph.'
                    : '七大旗舰引擎合一：深度推理、全网研究、实时代码画布、AI 绘图、多专家圆桌议会与认知记忆星图。'}
                </p>
              </div>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--accent-brass)]/35 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] transition-transform duration-300 group-hover:scale-105">
                <Cpu className="h-5 w-5 stroke-[1.6]" />
              </div>
            </div>

            <div className="relative z-10 mt-5 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--hairline)]">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { mode: 'research', label: isEn ? 'Research' : '深度研究' },
                  { mode: 'build', label: isEn ? 'Code Canvas' : '代码画布' },
                  { mode: 'council', label: isEn ? 'Council' : '专家议会' },
                  { mode: 'futures', label: isEn ? 'Futures' : '未来推演' },
                ].map((m) => (
                  <button
                    key={m.mode}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      launchAiWithMode(m.mode);
                    }}
                    className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)]/80 px-2.5 py-1 text-[11px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <span className="inline-flex items-center gap-1 atelier-mono text-[11px] text-[var(--accent-brass)]">
                <span>{isEn ? 'ENTER' : '进入'}</span>
                <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
          </div>

          {/* MODULE 02: LIVE INTERPRETER (5-col Acoustic HUD Card) */}
          <button
            type="button"
            onClick={() => onSelectTab('interpreter')}
            className="one-quantum-card group relative lg:col-span-5 overflow-hidden rounded-[16px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/88 backdrop-blur-xl p-5 text-left transition-all duration-300 hover:border-[var(--accent-brass)]/65 hover:-translate-y-0.5 cursor-pointer flex flex-col justify-between min-h-[184px]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-2 atelier-mono text-[10px] uppercase tracking-[0.2em] text-[var(--accent-brass)]">
                  <span>02</span>
                  <span className="h-1 w-1 rounded-full bg-[var(--accent-vermilion)]" />
                  <span>AR ⇄ ZH ⇄ EN · LIVE</span>
                </div>
                <h2 className="mt-2 atelier-serif-zh text-[22px] font-medium tracking-[0.03em] text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {isAr ? 'الترجمة الفورية' : isEn ? 'Live Interpreter' : '实时同声传译'}
                </h2>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--ink-stone)]">
                  {isEn
                    ? 'Zero-latency bilingual speech, 180° Face-to-Face mode, system audio capture & floating subtitles.'
                    : '毫秒级双语语音同传、面对面 180° 翻转、系统内录、点词精查与全局悬浮字幕条。'}
                </p>
              </div>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] text-[var(--accent-brass)]">
                <Languages className="h-5 w-5 stroke-[1.6]" />
              </div>
            </div>

            {/* Live Acoustic Spectrum Bar Preview */}
            <div className="mt-5 flex items-end justify-between gap-3 pt-3 border-t border-[var(--hairline)]">
              <div className="flex h-8 items-end gap-1" aria-hidden="true">
                {WAVE_HEIGHTS.map((h, i) => (
                  <span
                    key={i}
                    style={{ height: `${Math.round(h * 0.3)}px` }}
                    className={`w-[3px] rounded-full transition-all duration-300 group-hover:scale-y-125 ${
                      i % 4 === 0 ? 'bg-[var(--accent-brass)]' : 'bg-[var(--accent-brass)]/45'
                    }`}
                  />
                ))}
              </div>
              <span className="inline-flex items-center gap-1 atelier-mono text-[11px] text-[var(--accent-brass)]">
                <span>{isEn ? 'LAUNCH' : '开启同传'}</span>
                <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
          </button>

          {/* MODULE 03: DIGITAL LIBRARY (5-col 3D Fanned Spines Card) */}
          <button
            type="button"
            onClick={() => onSelectTab('library')}
            className="one-quantum-card group relative lg:col-span-5 overflow-hidden rounded-[16px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/88 backdrop-blur-xl p-5 text-left transition-all duration-300 hover:border-[var(--accent-brass)]/65 hover:-translate-y-0.5 cursor-pointer flex flex-col justify-between min-h-[180px]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-2 atelier-mono text-[10px] uppercase tracking-[0.2em] text-[var(--accent-brass)]">
                  <span>03</span>
                  <span className="h-1 w-1 rounded-full bg-[var(--accent-brass)]" />
                  <span>41+ FULL-TEXT ARCHIVE</span>
                </div>
                <h2 className="mt-2 atelier-serif-zh text-[22px] font-medium tracking-[0.03em] text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {isAr ? 'المكتبة الرقمية' : isEn ? 'Digital Library' : '数字图书馆'}
                </h2>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--ink-stone)]">
                  {isEn
                    ? 'Direct-search full-text modern Chinese novels, essays, Quran & Hadith classics, plus EPUB/PDF reader.'
                    : '全库直搜即读：23 部现代中文白话全本、18 部伊斯兰开源原典、双语伴读与 AI 精讲。'}
                </p>
              </div>
              {/* Fanned 3D Mini Luxury Book Spines */}
              <div className="relative h-14 w-16 shrink-0" aria-hidden="true">
                <div className="absolute right-5 top-1 h-12 w-8 rounded-[3px] border border-[var(--accent-brass)]/40 bg-[#1B1916] shadow-md -rotate-12 transition-transform duration-300 group-hover:-rotate-[18deg] group-hover:-translate-x-1" />
                <div className="absolute right-2.5 top-0.5 h-12 w-8 rounded-[3px] border border-[var(--accent-brass)]/55 bg-[#2A2218] shadow-md -rotate-3 transition-transform duration-300 group-hover:-rotate-6" />
                <div className="absolute right-0 top-1 h-12 w-8 rounded-[3px] border border-[var(--accent-brass)] bg-gradient-to-br from-[#3A2E1E] to-[#171411] shadow-lg rotate-6 transition-transform duration-300 group-hover:rotate-12 group-hover:translate-x-1 flex items-center justify-center">
                  <BookOpen className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between gap-2 pt-3 border-t border-[var(--hairline)]">
              <div className="flex items-center gap-1.5 atelier-mono text-[10.5px] text-[var(--ink-stone)]">
                <span className="rounded bg-[var(--bg-console)] px-2 py-0.5 text-[var(--ink-primary)]">骆驼祥子</span>
                <span className="rounded bg-[var(--bg-console)] px-2 py-0.5 text-[var(--ink-primary)]">呼兰河传</span>
                <span className="hidden sm:inline rounded bg-[var(--bg-console)] px-2 py-0.5 text-[var(--accent-brass)]">古兰经三语</span>
              </div>
              <span className="inline-flex items-center gap-1 atelier-mono text-[11px] text-[var(--accent-brass)]">
                <span>{isEn ? 'READ' : '进入书库'}</span>
                <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
          </button>

          {/* MODULE 04: LANGUAGE CENTER (7-col Calligraphy & Mastery Card) */}
          <button
            type="button"
            onClick={() => onSelectTab('arabic-learning')}
            className="one-quantum-card group relative lg:col-span-7 overflow-hidden rounded-[16px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/88 backdrop-blur-xl p-5 text-left transition-all duration-300 hover:border-[var(--accent-brass)]/65 hover:-translate-y-0.5 cursor-pointer flex flex-col justify-between min-h-[180px]"
          >
            {/* Subtle Arabic Calligraphy Watermark */}
            <div
              aria-hidden="true"
              dir="rtl"
              className="pointer-events-none absolute right-6 top-3 atelier-arabic text-[72px] leading-none text-[var(--accent-brass)] opacity-[0.09] group-hover:opacity-[0.16] transition-opacity select-none"
            >
              العربية
            </div>

            <div className="relative z-10 flex items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-2 atelier-mono text-[10px] uppercase tracking-[0.2em] text-[var(--accent-brass)]">
                  <span>04</span>
                  <span className="h-1 w-1 rounded-full bg-[var(--accent-brass)]" />
                  <span>CEFR · ROOTS · FSRS STUDIO</span>
                  {dueVocabCount > 0 && (
                    <span className="rounded-full bg-[var(--accent-vermilion)]/18 border border-[var(--accent-vermilion)]/40 px-2 py-0.5 text-[9.5px] text-[var(--accent-vermilion)]">
                      {dueVocabCount} 待复习
                    </span>
                  )}
                </div>
                <h2 className="mt-2 atelier-serif-zh text-[24px] font-medium tracking-[0.03em] text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {isAr ? 'مركز اللغات' : isEn ? 'Language Mastery Center' : '语言大师中心'}
                </h2>
                <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[var(--ink-stone)]">
                  {isEn
                    ? '7-axis CEFR mastery radar, Arabic trilateral root morphology, AI NPC roleplay, shadowing & FSRS flashcards.'
                    : '七维能力雷达、阿语三辅音词根形态拆解、AI 情景口语对练、影子跟读与科学记忆闪卡闭环。'}
                </p>
              </div>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] text-[var(--accent-brass)]">
                <GraduationCap className="h-5 w-5 stroke-[1.6]" />
              </div>
            </div>

            <div className="relative z-10 mt-5 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--hairline)]">
              <div className="flex flex-wrap items-center gap-2 atelier-mono text-[10.5px] text-[var(--ink-stone)]">
                <span className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--bg-console)] px-2 py-0.5">
                  <Zap className="h-3 w-3 text-[var(--accent-brass)]" />
                  FSRS 词卡
                </span>
                <span className="rounded-[5px] bg-[var(--bg-console)] px-2 py-0.5">词根与标音解析</span>
                <span className="hidden sm:inline rounded-[5px] bg-[var(--bg-console)] px-2 py-0.5">情景口语演练</span>
              </div>
              <span className="inline-flex items-center gap-1 atelier-mono text-[11px] text-[var(--accent-brass)]">
                <span>{isEn ? 'TRAIN' : '开始精训'}</span>
                <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
          </button>
        </section>

        {/* 4. Bottom Glassmorphic Utility Dock + Bilingual Wisdom Capsule */}
        <footer className="mt-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 rounded-[14px] border border-[var(--hairline)] bg-[var(--bg-elevated)]/70 backdrop-blur-xl px-4 py-2.5">
          {/* Secondary Workspace Modules */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'console', label: isEn ? 'Mac Console' : '控机台', icon: Monitor, onClick: () => onSelectTab('console') },
              { id: 'schedule', label: isEn ? 'Schedule' : '个人日程', icon: CalendarCheck2, onClick: () => window.dispatchEvent(new Event('one:open-personal-os')) },
              ...(currentUser
                ? [{ id: 'chat', label: isEn ? 'Messages' : '通讯中心', icon: MessageCircle, badge: unreadCommCount, onClick: () => onSelectTab('chat') }]
                : []),
              ...(canUseBrowser
                ? [{ id: 'browser', label: isEn ? 'Browser' : '纯净浏览器', icon: Globe2, onClick: () => onSelectTab('one-web') }]
                : []),
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-console)]/70 px-3 py-1.5 text-[12px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                >
                  <Icon className="h-3.5 w-3.5 text-[var(--accent-brass)]/80" />
                  <span>{item.label}</span>
                  {'badge' in item && typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="atelier-mono text-[10px] text-[var(--accent-vermilion)]">({item.badge})</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Compact Bilingual Proverb Ticker */}
          <div className="flex items-center justify-between lg:justify-end gap-3 min-w-0 border-t lg:border-t-0 border-[var(--hairline)] pt-2.5 lg:pt-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
              <span dir="rtl" className="atelier-arabic text-[16px] text-[var(--accent-brass)] truncate">
                {activeProverb.ar}
              </span>
              <span className="text-[12px] text-[var(--ink-stone)] truncate">
                {isEn ? activeProverb.en : activeProverb.zh}
              </span>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={handleSpeakProverb}
                title={isEn ? 'Listen' : '朗读阿语箴言'}
                aria-label="朗读"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--ink-archive)] hover:bg-[var(--i2-fill)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length)}
                title={isEn ? 'Next' : '换一句'}
                aria-label="换一句"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--ink-archive)] hover:bg-[var(--i2-fill)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleCopyProverb}
                title={isEn ? 'Copy' : '复制'}
                aria-label="复制"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--ink-archive)] hover:bg-[var(--i2-fill)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
              >
                {copiedProverb ? (
                  <Check className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
};
