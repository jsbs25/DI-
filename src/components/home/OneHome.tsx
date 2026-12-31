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
  Copy,
  Cpu,
  Gamepad2,
  Globe2,
  GraduationCap,
  Languages,
  Loader2,
  MapPin,
  MessageCircle,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Volume2,
  Wind,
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
import { isExcludedBookLike } from '../../utils/contentExclusion.ts';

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

const RETIRED_TABS = new Set(['console', 'research', 'media', 'venus', 'saturn']);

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

/** Isolated 1Hz Liquid Glass Precision Clock (never re-renders parent OneHome) */
const LiveTelemetryClock: React.FC<{ lang: Language; timezone: string }> = React.memo(({ lang, timezone }) => {
  const [now, setNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const clock = useMemo(() => formatClockParts(now, lang, timezone), [now, lang, timezone]);
  return (
    <div className="liquid-glass-pill inline-flex items-center gap-2.5 rounded-full px-3.5 py-1.5">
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

const WAVE_HEIGHTS = [26, 48, 72, 40, 86, 62, 96, 50, 80, 56, 90, 42, 66, 34, 54, 30];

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
        setSearchResults(
          items
            .filter(
              (item) =>
                !RETIRED_TABS.has(item.module) &&
                !isExcludedBookLike({ title: item.title, description: item.subtitle || item.snippet }),
            )
            .slice(0, 6),
        );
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
        if (/^(帮我|我要|打开|进入|去)?(真)?浏览器|上网|搜网页$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('one-web');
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

      try {
        window.sessionStorage.setItem('one_ai_pending_prompt', trimmed);
      } catch {}
      window.dispatchEvent(new CustomEvent('one-ai-dispatch', { detail: { prompt: trimmed } }));
      setCommandInput('');
      setCommandFocused(false);
      onSelectTab('aihub');
    },
    [currentUser, onSelectTab],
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

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative flex min-h-[100dvh] w-full flex-col overflow-x-hidden bg-transparent text-[var(--ink-primary)] pt-[calc(var(--one-topbar-h,54px)+var(--one-safe-top,0px))] pb-[92px] lg:pb-6"
    >
      {/* Apple Liquid Glass Ambient Optical Stage (soft volumetric refraction domes behind glass panels) */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        {/* Top-Center Champagne Titanium Light Dome */}
        <div
          className="one-liquid-orb-a absolute -top-28 left-1/2 -translate-x-1/2 h-[440px] w-[780px] rounded-full blur-[110px]"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(226, 189, 126, 0.22) 0%, rgba(196, 146, 86, 0.08) 46%, transparent 74%)',
          }}
        />
        {/* Left Deep Pearl-Sapphire Refraction Veil */}
        <div
          className="one-liquid-orb-b absolute top-[28%] -left-24 h-[460px] w-[460px] rounded-full blur-[120px]"
          style={{
            background:
              'radial-gradient(circle at center, rgba(140, 178, 224, 0.14) 0%, rgba(190, 210, 238, 0.04) 55%, transparent 75%)',
          }}
        />
        {/* Right Warm Rose-Gold Caustic Shimmer */}
        <div
          className="one-liquid-orb-c absolute bottom-[6%] -right-24 h-[480px] w-[500px] rounded-full blur-[125px]"
          style={{
            background:
              'radial-gradient(circle at center, rgba(218, 162, 114, 0.16) 0%, rgba(198, 108, 78, 0.06) 50%, transparent 76%)',
          }}
        />
        {/* Subtle Precision Orbital Ring */}
        <svg
          viewBox="0 0 900 900"
          className="absolute left-1/2 top-4 -translate-x-1/2 h-[760px] w-[760px] text-[var(--accent-brass)] opacity-45"
        >
          <g className="origin-center animate-[spin_110s_linear_infinite]" opacity="0.22">
            <circle cx="450" cy="450" r="320" fill="none" stroke="currentColor" strokeWidth="0.65" strokeDasharray="2 12" />
            <circle cx="450" cy="450" r="245" fill="none" stroke="currentColor" strokeWidth="0.55" strokeDasharray="90 36" />
          </g>
        </svg>
      </div>

      {/* Main Liquid Glass Spatial Command Deck */}
      <div className="relative z-10 mx-auto flex w-full max-w-[1140px] flex-1 flex-col justify-center px-4 sm:px-8 pt-2 sm:pt-3 pb-3">
        {/* 1. Floating Liquid Glass Telemetry Strip */}
        <header className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="liquid-glass-pill inline-flex items-center gap-2.5 rounded-full px-4 py-1.5">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent-brass)] opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent-brass)]" />
            </span>
            <span className="atelier-mono text-[10.5px] uppercase tracking-[0.22em] text-[var(--ink-primary)]">
              ONE · LIQUID OS
            </span>
            <span className="hidden sm:inline text-[var(--hairline-strong)]">|</span>
            <span className="hidden sm:inline atelier-mono text-[10px] tracking-[0.14em] text-[var(--accent-brass)]">
              5 ENGINES READY
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRequestGps}
              disabled={geo.gpsPending}
              title={isEn ? 'Update live GPS weather' : '点击校准当前城市与实时天气'}
              className="liquid-glass-pill inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-all cursor-pointer disabled:opacity-55"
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

        {/* 2. Centerpiece Hero + Sculptural Liquid Glass Omnibar */}
        <section className="mt-4 sm:mt-5 flex flex-col items-center text-center">
          <div className="inline-flex items-center gap-2 atelier-mono text-[10.5px] uppercase tracking-[0.26em] text-[var(--accent-brass)]">
            <Sparkles className="h-3 w-3" />
            <span>
              {isEn
                ? 'FRONTIER AI · INSTANT INTERPRETER · FULL-TEXT LIBRARY · TRUE BROWSER'
                : '旗舰智核 · 零延迟瞬译 · 全本典籍 · 超级浏览器'}
            </span>
          </div>

          <h1 className="mt-3 atelier-serif-zh one-metallic-numerals text-[clamp(2.15rem,4.9vw,3.65rem)] font-medium leading-[1.12] tracking-[0.04em] text-[var(--ink-primary)]">
            {isEn ? 'One Lens. Infinite Clarity.' : isAr ? 'عدسة واحدة. وضوح لا محدود.' : '万象智核，一念即达'}
          </h1>

          {/* Sculptural Liquid Glass Command Capsule */}
          <div ref={commandBoxRef} className="relative mt-4 sm:mt-5 w-full max-w-[760px]">
            <form
              onSubmit={handleCommandSubmit}
              className="one-quantum-beam liquid-glass-omnibar flex items-center gap-3 rounded-full pl-5 pr-2 py-2 transition-all"
            >
              <Search className="h-4.5 w-4.5 shrink-0 text-[var(--accent-brass)]" aria-hidden="true" />
              <input
                ref={commandInputRef}
                type="text"
                value={commandInput}
                onFocus={() => setCommandFocused(true)}
                onChange={(e) => setCommandInput(e.target.value)}
                placeholder={
                  isEn
                    ? 'Ask Frontier AI, generate a playable game, search books, or launch translation…'
                    : isAr
                      ? 'اسأل الذكاء الاصطناعي، أنشئ لعبة تفاعلية، أو ابحث في المكتبة…'
                      : '向旗舰 AI 发问、现场写一款可玩游戏、直搜全本小说或古兰经、开启瞬译…'
                }
                className="min-w-0 flex-1 bg-transparent py-1.5 text-[14.5px] sm:text-[15.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
              />
              <button
                type="submit"
                className="liquid-glass-cta inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-[13px] font-semibold tracking-[0.04em] active:scale-[0.97] cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>{isEn ? 'Launch' : '启航'}</span>
                <ArrowRight className="h-3.5 w-3.5 stroke-[2.2]" />
              </button>
            </form>

            {/* Water-Droplet Quick Trigger Capsules */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {[
                {
                  id: 'p_think',
                  label: isEn ? 'Deep Reasoning' : '深度推理 S2',
                  icon: Brain,
                  onClick: () => launchAiWithMode('think'),
                },
                {
                  id: 'p_arcade',
                  label: isEn ? 'Playable Game Studio' : '现写可玩游戏',
                  icon: Gamepad2,
                  onClick: () =>
                    launchAiWithMode(
                      'build',
                      '请直接用单文件 HTML5 Canvas + JS 给我写一款高端黑金霓虹风格的《星际霓虹战机》游戏，要求画面丝滑炫酷、支持方向键/鼠标/触屏操作、带粒子爆炸特效、连击得分与重新开始按钮，直接输出完整可运行 HTML 代码。',
                    ),
                },
                {
                  id: 'p_browser',
                  label: isEn ? 'True Browser' : '真浏览器',
                  icon: Globe2,
                  onClick: () => onSelectTab('one-web'),
                },
                {
                  id: 'p_interpret',
                  label: isEn ? 'Instant Turbo Translate' : '瞬译同传',
                  icon: AudioLines,
                  onClick: () => onSelectTab('interpreter'),
                },
                {
                  id: 'p_library',
                  label: isEn ? 'Open Library' : '全本图书馆',
                  icon: BookOpen,
                  onClick: () => onSelectTab('library'),
                },
              ].map((pill) => {
                const Icon = pill.icon;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={pill.onClick}
                    className="liquid-glass-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-all cursor-pointer"
                  >
                    <Icon className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                    <span>{pill.label}</span>
                  </button>
                );
              })}
            </div>

            {commandFocused && commandInput.trim() && (
              <div className="liquid-glass-panel absolute inset-x-0 top-[68px] z-40 rounded-[22px] p-2.5 space-y-1 text-left">
                <button
                  type="button"
                  onClick={() => dispatchPromptToAi(commandInput)}
                  className="flex w-full items-center justify-between gap-2 rounded-[14px] px-3.5 py-2.5 text-[13px] text-[var(--ink-primary)] bg-[var(--accent-brass-soft)] hover:opacity-90 transition cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0 font-medium">
                    <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brass)]" />
                    <span className="truncate">
                      {isEn ? `Ask ONE AI: "${commandInput.trim()}"` : `发送给 ONE AI 中心：「${commandInput.trim()}」`}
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
                        className="flex w-full items-center justify-between gap-2 rounded-[12px] px-3.5 py-2 text-[13px] hover:bg-[var(--i2-fill)] transition-colors cursor-pointer"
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

        {/* 3. Flagship Apple Liquid Glass Spatial Bento Grid */}
        <section aria-label={isEn ? 'Core Engines' : '核心引擎矩阵'} className="mt-5 sm:mt-6 grid grid-cols-1 lg:grid-cols-12 gap-3.5">
          {/* MODULE 01: AI COMMAND CENTER (Hero 7-col Liquid Glass Slab) */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => onSelectTab('aihub')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectTab('aihub');
              }
            }}
            className="one-quantum-card liquid-glass-panel liquid-glass-interactive group relative lg:col-span-7 overflow-hidden rounded-[26px] p-5 text-left hover:-translate-y-1 cursor-pointer flex flex-col justify-between min-h-[184px]"
          >
            {/* Ambient Neural Constellation Graphic */}
            <svg
              aria-hidden="true"
              viewBox="0 0 260 180"
              className="pointer-events-none absolute -right-2 -top-2 h-[196px] w-[260px] text-[var(--accent-brass)] opacity-35 group-hover:opacity-70 transition-opacity duration-500"
            >
              <g stroke="currentColor" strokeWidth="0.85" fill="none">
                <line x1="60" y1="90" x2="140" y2="48" opacity="0.55" />
                <line x1="60" y1="90" x2="148" y2="128" opacity="0.55" />
                <line x1="140" y1="48" x2="215" y2="86" opacity="0.75" />
                <line x1="148" y1="128" x2="215" y2="86" opacity="0.75" />
                <line x1="140" y1="48" x2="148" y2="128" strokeDasharray="3 4" opacity="0.4" />
                <circle cx="140" cy="88" r="64" strokeDasharray="2 7" opacity="0.32" />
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
                  <span>FRONTIER AI · PLAYABLE CANVAS</span>
                </div>
                <h2 className="mt-2 atelier-serif-zh text-[25px] font-medium tracking-[0.03em] text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {isAr ? 'مركز الذكاء' : isEn ? 'AI Command Center' : 'AI 智核中心'}
                </h2>
                <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[var(--ink-stone)]">
                  {isEn
                    ? 'DeepSeek R1, Qwen3 235B & Gemini 2.5 Pro · Live Playable Game Canvas, Multi-Expert Council & Study Copilot.'
                    : '汇聚 DeepSeek R1 / Qwen3 235B / Gemini 2.5 前沿矩阵：现写可玩游戏、多专家议会、全网深研与剑桥伴学台。'}
                </p>
              </div>
              <div className="liquid-glass-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-[16px] text-[var(--accent-brass)] transition-transform duration-300 group-hover:scale-105">
                <Cpu className="h-5 w-5 stroke-[1.6]" />
              </div>
            </div>

            <div className="relative z-10 mt-5 flex flex-wrap items-center justify-between gap-2 pt-3.5 border-t border-white/[0.08]">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { mode: 'research', label: isEn ? 'Research' : '深度研究' },
                  { mode: 'build', label: isEn ? 'Playable Studio' : '造物画布' },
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
                    className="liquid-glass-pill rounded-full px-3 py-1 text-[11px] text-[var(--ink-stone)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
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

          {/* MODULE 02: LIVE INTERPRETER (5-col Liquid Glass Acoustic Slab) */}
          <button
            type="button"
            onClick={() => onSelectTab('interpreter')}
            className="one-quantum-card liquid-glass-panel liquid-glass-interactive group relative lg:col-span-5 overflow-hidden rounded-[26px] p-5 text-left hover:-translate-y-1 cursor-pointer flex flex-col justify-between min-h-[184px]"
          >
            <div className="relative z-10 flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-2 atelier-mono text-[10px] uppercase tracking-[0.2em] text-[var(--accent-brass)]">
                  <span>02</span>
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-vermilion)] shadow-[0_0_8px_rgba(228,87,61,0.85)]" />
                  <span>⚡ INSTANT TURBO · LIVE</span>
                </div>
                <h2 className="mt-2 atelier-serif-zh text-[23px] font-medium tracking-[0.03em] text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {isAr ? 'الترجمة الفورية' : isEn ? 'Live Interpreter' : '实时同声传译'}
                </h2>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--ink-stone)]">
                  {isEn
                    ? 'Zero-wait instant translation the moment you speak, 180° Face-to-Face mode & floating live subtitles.'
                    : '⚡ 瞬译极速引擎：落句即译、面对面 180° 翻转、系统音频内录与悬浮双语字幕条。'}
                </p>
              </div>
              <div className="liquid-glass-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-[16px] text-[var(--accent-brass)] transition-transform duration-300 group-hover:scale-105">
                <Languages className="h-5 w-5 stroke-[1.6]" />
              </div>
            </div>

            <div className="relative z-10 mt-5 flex items-end justify-between gap-3 pt-3.5 border-t border-white/[0.08]">
              <div className="flex h-8 items-end gap-1" aria-hidden="true">
                {WAVE_HEIGHTS.map((h, i) => (
                  <span
                    key={i}
                    style={{ height: `${Math.round(h * 0.29)}px` }}
                    className={`w-[3px] rounded-full transition-all duration-300 group-hover:scale-y-125 ${
                      i % 4 === 0
                        ? 'bg-[var(--accent-brass)] shadow-[0_0_8px_rgba(212,175,106,0.55)]'
                        : 'bg-[var(--accent-brass)]/45'
                    }`}
                  />
                ))}
              </div>
              <span className="inline-flex items-center gap-1 atelier-mono text-[11px] text-[var(--accent-brass)]">
                <span>{isEn ? 'LAUNCH' : '开启瞬译'}</span>
                <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
          </button>

          {/* MODULE 03: DIGITAL LIBRARY (5-col Liquid Glass Fanned Spines Slab) */}
          <button
            type="button"
            onClick={() => onSelectTab('library')}
            className="one-quantum-card liquid-glass-panel liquid-glass-interactive group relative lg:col-span-5 overflow-hidden rounded-[26px] p-5 text-left hover:-translate-y-1 cursor-pointer flex flex-col justify-between min-h-[178px]"
          >
            <div className="relative z-10 flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-2 atelier-mono text-[10px] uppercase tracking-[0.2em] text-[var(--accent-brass)]">
                  <span>03</span>
                  <span className="h-1 w-1 rounded-full bg-[var(--accent-brass)]" />
                  <span>41+ FULL-TEXT ARCHIVE</span>
                </div>
                <h2 className="mt-2 atelier-serif-zh text-[23px] font-medium tracking-[0.03em] text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {isAr ? 'المكتبة الرقمية' : isEn ? 'Digital Library' : '数字图书馆'}
                </h2>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--ink-stone)]">
                  {isEn
                    ? 'Direct-search full-text modern Chinese novels, essays, Quran & Hadith classics, plus EPUB/PDF reader.'
                    : '顶栏直搜即读：23 部现代中文白话全本、18 部伊斯兰开源原典、双语伴读与 AI 精讲。'}
                </p>
              </div>
              {/* Fanned 3D Glass-Gold Book Spines */}
              <div className="relative h-14 w-16 shrink-0" aria-hidden="true">
                <div className="absolute right-5 top-1 h-12 w-8 rounded-[6px] border border-white/20 bg-white/[0.06] backdrop-blur-md shadow-md -rotate-12 transition-transform duration-300 group-hover:-rotate-[18deg] group-hover:-translate-x-1" />
                <div className="absolute right-2.5 top-0.5 h-12 w-8 rounded-[6px] border border-[var(--accent-brass)]/45 bg-gradient-to-br from-white/[0.12] to-black/30 backdrop-blur-md shadow-md -rotate-3 transition-transform duration-300 group-hover:-rotate-6" />
                <div className="absolute right-0 top-1 h-12 w-8 rounded-[6px] border border-[var(--accent-brass)]/80 bg-gradient-to-br from-[#D8B478]/35 to-[#171411]/80 backdrop-blur-md shadow-lg rotate-6 transition-transform duration-300 group-hover:rotate-12 group-hover:translate-x-1 flex items-center justify-center">
                  <BookOpen className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                </div>
              </div>
            </div>

            <div className="relative z-10 mt-5 flex items-center justify-between gap-2 pt-3.5 border-t border-white/[0.08]">
              <div className="flex items-center gap-1.5 atelier-mono text-[10.5px] text-[var(--ink-stone)]">
                <span className="liquid-glass-pill rounded-full px-2.5 py-0.5 text-[var(--ink-primary)]">骆驼祥子</span>
                <span className="liquid-glass-pill rounded-full px-2.5 py-0.5 text-[var(--ink-primary)]">呼兰河传</span>
                <span className="hidden sm:inline liquid-glass-pill rounded-full px-2.5 py-0.5 text-[var(--accent-brass)]">古兰经三语</span>
              </div>
              <span className="inline-flex items-center gap-1 atelier-mono text-[11px] text-[var(--accent-brass)]">
                <span>{isEn ? 'READ' : '进入书库'}</span>
                <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
          </button>

          {/* MODULE 04: LANGUAGE MASTERY CENTER (7-col Liquid Glass Calligraphy Slab) */}
          <button
            type="button"
            onClick={() => onSelectTab('arabic-learning')}
            className="one-quantum-card liquid-glass-panel liquid-glass-interactive group relative lg:col-span-7 overflow-hidden rounded-[26px] p-5 text-left hover:-translate-y-1 cursor-pointer flex flex-col justify-between min-h-[178px]"
          >
            {/* Subtle Arabic Calligraphy Watermark */}
            <div
              aria-hidden="true"
              dir="rtl"
              className="pointer-events-none absolute right-6 top-3 atelier-arabic text-[76px] leading-none text-[var(--accent-brass)] opacity-[0.1] group-hover:opacity-[0.18] transition-opacity select-none"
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
                    <span className="rounded-full bg-[var(--accent-vermilion)]/20 border border-[var(--accent-vermilion)]/45 px-2 py-0.5 text-[9.5px] text-[var(--accent-vermilion)]">
                      {dueVocabCount} 待复习
                    </span>
                  )}
                </div>
                <h2 className="mt-2 atelier-serif-zh text-[25px] font-medium tracking-[0.03em] text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {isAr ? 'مركز اللغات' : isEn ? 'Language Mastery Center' : '语言大师中心'}
                </h2>
                <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[var(--ink-stone)]">
                  {isEn
                    ? '7-axis CEFR mastery radar, Arabic trilateral root morphology, AI NPC roleplay, shadowing & FSRS flashcards.'
                    : '七维能力雷达、阿语三辅音词根形态拆解、AI 情景口语对练、影子跟读与科学记忆闪卡闭环。'}
                </p>
              </div>
              <div className="liquid-glass-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-[16px] text-[var(--accent-brass)] transition-transform duration-300 group-hover:scale-105">
                <GraduationCap className="h-5 w-5 stroke-[1.6]" />
              </div>
            </div>

            <div className="relative z-10 mt-5 flex flex-wrap items-center justify-between gap-2 pt-3.5 border-t border-white/[0.08]">
              <div className="flex flex-wrap items-center gap-1.5 atelier-mono text-[10.5px] text-[var(--ink-stone)]">
                <span className="liquid-glass-pill inline-flex items-center gap-1 rounded-full px-2.5 py-0.5">
                  <Zap className="h-3 w-3 text-[var(--accent-brass)]" />
                  FSRS 词卡
                </span>
                <span className="liquid-glass-pill rounded-full px-2.5 py-0.5">词根与标音解析</span>
                <span className="hidden sm:inline liquid-glass-pill rounded-full px-2.5 py-0.5">情景口语演练</span>
              </div>
              <span className="inline-flex items-center gap-1 atelier-mono text-[11px] text-[var(--accent-brass)]">
                <span>{isEn ? 'TRAIN' : '开始精训'}</span>
                <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
          </button>
        </section>

        {/* 4. Floating Apple Liquid Glass Bottom Utility Dock + Bilingual Wisdom Capsule */}
        <footer className="liquid-glass-panel mt-3.5 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 rounded-[22px] px-4 py-2.5">
          {/* Primary Floating Glass Utility Actions (Zero Jarvis / Zero Mac Console) */}
          <div className="relative z-10 flex flex-wrap items-center gap-2">
            {[
              {
                id: 'browser',
                label: isEn ? 'True Browser · Google & GitHub' : '真浏览器 · Google & GitHub',
                icon: Globe2,
                highlight: true,
                onClick: () => onSelectTab('one-web'),
              },
              {
                id: 'schedule',
                label: isEn ? 'Schedule' : '个人日程',
                icon: CalendarCheck2,
                highlight: false,
                onClick: () => window.dispatchEvent(new Event('one:open-personal-os')),
              },
              ...(currentUser
                ? [
                    {
                      id: 'chat',
                      label: isEn ? 'Messages' : '通讯中心',
                      icon: MessageCircle,
                      highlight: false,
                      badge: unreadCommCount,
                      onClick: () => onSelectTab('chat'),
                    },
                  ]
                : []),
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className={`liquid-glass-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] transition-all cursor-pointer ${
                    item.highlight
                      ? 'text-[var(--ink-primary)] font-medium border-[var(--accent-brass)]/45'
                      : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                  <span>{item.label}</span>
                  {'badge' in item && typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="atelier-mono text-[10px] text-[var(--accent-vermilion)]">({item.badge})</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Bilingual Proverb Capsule */}
          <div className="relative z-10 flex items-center justify-between lg:justify-end gap-3 min-w-0 border-t lg:border-t-0 border-white/[0.08] pt-2.5 lg:pt-0">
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
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-archive)] hover:bg-[var(--i2-fill)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length)}
                title={isEn ? 'Next' : '换一句'}
                aria-label="换一句"
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-archive)] hover:bg-[var(--i2-fill)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleCopyProverb}
                title={isEn ? 'Copy' : '复制'}
                aria-label="复制"
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-archive)] hover:bg-[var(--i2-fill)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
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
