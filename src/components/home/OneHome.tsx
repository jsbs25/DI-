import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CalendarCheck2,
  Check,
  Cloud,
  CloudFog,
  CloudRain,
  CloudSnow,
  CloudSun,
  Copy,
  Cpu,
  Globe2,
  GraduationCap,
  Languages,
  Loader2,
  MapPin,
  MessageCircle,
  RefreshCw,
  Sun,
  Volume2,
  Wind,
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

const HOME_PROVERBS: { ar: string; zh: string; en: string }[] = [
  { ar: 'الْحِكْمَةُ تَنْبُعُ مِنْ تَأَمُّلِ الْكَلِمَاتِ', zh: '智慧源于对文字的深思。', en: 'Wisdom flows from the contemplation of words.' },
  { ar: 'مَنْ جَدَّ وَجَدَ، وَمَنْ زَرَعَ حَصَدَ', zh: '谁努力，谁就有收获；谁播种，谁就有收成。', en: 'Whoever strives will find, and whoever sows will reap.' },
  { ar: 'الْعِلْمُ نُورٌ، وَالْجَهْلُ ظُلْمَةٌ', zh: '知识是光，无知是黑暗。', en: 'Knowledge is light, and ignorance is darkness.' },
  { ar: 'الصَّبْرُ مِفْتَاحُ الْفَرَجِ', zh: '忍耐是打开困境的钥匙。', en: 'Patience is the key to relief.' },
  { ar: 'لَا تُؤَجِّلْ عَمَلَ الْيَوْمِ إِلَى الْغَدِ', zh: '今天的事，不要拖到明天。', en: 'Do not postpone today\u2019s work until tomorrow.' },
  { ar: 'الْوَقْتُ كَالسَّيْفِ، إِنْ لَمْ تَقْطَعْهُ قَطَعَكَ', zh: '时间像一把剑，你不驾驭它，它就会伤到你。', en: 'Time is like a sword: if you do not cut with it, it will cut you.' },
  { ar: 'خَيْرُ الْكَلَامِ مَا قَلَّ وَدَلَّ', zh: '最好的话，简短而有分量。', en: 'The best speech is brief and meaningful.' },
  { ar: 'الْكِتَابُ خَيْرُ جَلِيسٍ', zh: '书是最好的伙伴。', en: 'A book is the best companion.' },
  { ar: 'الْعَقْلُ السَّلِيمُ فِي الْجِسْمِ السَّلِيمِ', zh: '健全的头脑，寓于健康的身体。', en: 'A sound mind in a sound body.' },
  { ar: 'قَلِيلٌ دَائِمٌ خَيْرٌ مِنْ كَثِيرٍ مُنْقَطِعٍ', zh: '一点一点坚持下去，胜过一下子很多、很快断掉。', en: 'A little that continues is better than a lot that stops.' },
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
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'long',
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

type IndexApp = {
  id: string;
  num: string;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  onClick: () => void;
};

export const OneHome: React.FC<Props> = ({
  lang,
  currentUser,
  onSelectTab,
  onOpenBook,
  unreadCommCount = 0,
}) => {
  const isEn = lang === 'en';
  const isAr = lang === 'ar';

  const [now, setNow] = useState<Date>(() => new Date());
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
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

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
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(apiUrl(`/api/unified/search?q=${encodeURIComponent(q)}&limit=6`), {
          credentials: 'include',
        });
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (cancelled) return;
        const raw = Array.isArray(data?.results) ? data.results : Array.isArray(data?.hits) ? data.hits : [];
        setSearchResults(
          raw.filter((item: UnifiedSearchResultItem) => !RETIRED_TABS.has(item.module || '')),
        );
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [commandInput]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);

  const activeProverb = HOME_PROVERBS[proverbIdx % HOME_PROVERBS.length];

  const handleSpeakProverb = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(activeProverb.ar);
      utter.lang = 'ar-SA';
      utter.rate = 0.88;
      audioSpeechRef.current = utter;
      window.speechSynthesis.speak(utter);
    } catch {}
  }, [activeProverb.ar]);

  const handleCopyProverb = useCallback(() => {
    const text = `${activeProverb.ar}\n${isEn ? activeProverb.en : activeProverb.zh}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedProverb(true);
        window.setTimeout(() => setCopiedProverb(false), 1800);
      });
    }
  }, [activeProverb, isEn]);

  const shortCityLabel = useMemo(() => {
    const raw = (geo.locationName || '').trim();
    if (!raw) return isEn ? 'Beijing' : '北京';
    if (raw.includes('东城') || raw.includes('西城') || raw.includes('朝阳') || raw.includes('海淀')) {
      return isEn ? 'Beijing' : '北京';
    }
    return raw.split('·')[0].trim().slice(0, 14);
  }, [geo.locationName, isEn]);

  const clock = useMemo(() => formatClockParts(now, lang, geo.timezone), [now, lang, geo.timezone]);
  const WeatherIcon = useMemo(
    () => pickWeatherIcon(geo.conditionZh, geo.conditionEn),
    [geo.conditionZh, geo.conditionEn],
  );

  const dispatchPromptToAi = useCallback(
    (promptText: string) => {
      const trimmed = promptText.trim();
      if (!trimmed) {
        onSelectTab('aihub');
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
    [onSelectTab],
  );

  // Wire Home swimming Sumi-e ink fish morphed dock callbacks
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

  const indexApps: IndexApp[] = useMemo(() => {
    const items: IndexApp[] = [
      {
        id: 'aihub',
        num: '01',
        label: isAr ? 'الذكاء' : isEn ? 'AI Center' : 'AI 中心',
        subtitle: isEn ? 'Reasoning, live code & drawing' : '对话、实时代码预览与画图',
        icon: Cpu,
        onClick: () => onSelectTab('aihub'),
      },
      {
        id: 'interpreter',
        num: '02',
        label: isAr ? 'الترجمة الفورية' : isEn ? 'Live Translate' : '实时翻译',
        subtitle: isEn ? 'Real-time bilingual subtitles' : '实时双语同声传译',
        icon: Languages,
        onClick: () => onSelectTab('interpreter'),
      },
      {
        id: 'language',
        num: '03',
        label: isAr ? 'مركز اللغات' : isEn ? 'Language Center' : '语言中心',
        subtitle: isEn ? 'Arabic study & review' : '阿语学习与词库复习',
        icon: GraduationCap,
        badge: dueVocabCount > 0 ? dueVocabCount : undefined,
        onClick: () => onSelectTab('arabic-learning'),
      },
      {
        id: 'library',
        num: '04',
        label: isAr ? 'المكتبة' : isEn ? 'Library' : '数字图书馆',
        subtitle: isEn ? 'Bookshelf & reader' : '书架与阅读器',
        icon: BookOpen,
        onClick: () => onSelectTab('library'),
      },
    ];

    if (currentUser) {
      items.push({
        id: 'chat',
        num: '05',
        label: isAr ? 'التواصل' : isEn ? 'Messages' : '通讯中心',
        subtitle: isEn ? 'Messages & calls' : '即时消息与音视频通话',
        icon: MessageCircle,
        badge: unreadCommCount > 0 ? unreadCommCount : undefined,
        onClick: () => onSelectTab('chat'),
      });
    }

    items.push({
      id: 'schedule',
      num: currentUser ? '06' : '05',
      label: isAr ? 'الجدول' : isEn ? 'Schedule' : '个人日程',
      subtitle: isEn ? 'Tasks & calendar' : '待办与日程',
      icon: CalendarCheck2,
      onClick: () => window.dispatchEvent(new Event('one:open-personal-os')),
    });

    if (canUseBrowser) {
      items.push({
        id: 'browser',
        num: currentUser ? '07' : '06',
        label: isAr ? 'المتصفح' : isEn ? 'Browser' : '浏览器',
        subtitle: isEn ? 'Focused web reading' : '独立净览 · 站内小窗',
        icon: Globe2,
        onClick: () => onSelectTab('one-web'),
      });
    }

    return items;
  }, [canUseBrowser, currentUser, dueVocabCount, isAr, isEn, onSelectTab, unreadCommCount]);

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative flex min-h-[100dvh] w-full flex-col justify-between bg-transparent text-[var(--ink-primary)] pt-[calc(var(--one-topbar-h,54px)+var(--one-safe-top,0px))] pb-[20vh] sm:pb-[22vh]"
    >
      {/* Main Centered Atelier Frontispiece */}
      <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col items-center justify-center px-5 sm:px-8 pt-8 sm:pt-12 pb-6">
        {/* 1. Archival Masthead Clock & Weather */}
        <section
          aria-label={isEn ? 'Current Time and Weather' : '当前时间与天气'}
          className="flex flex-col items-center text-center select-none"
        >
          <div className="atelier-mono text-[10px] tracking-[0.26em] uppercase text-[var(--ink-archive)] mb-3 flex items-center gap-2">
            <span className="h-[3.5px] w-[3.5px] rounded-full bg-[var(--accent-vermilion)] opacity-85" aria-hidden="true" />
            <span>ONE · 独一</span>
          </div>

          <div className="flex items-baseline justify-center gap-2">
            <time
              dateTime={now.toISOString()}
              className="atelier-serif text-[clamp(4.2rem,13vw,6.4rem)] font-normal leading-[0.95] tracking-[0.02em] text-[var(--ink-primary)] tabular-nums"
            >
              {clock.hhmm}
            </time>
            <span className="atelier-mono text-[clamp(1rem,2.4vw,1.35rem)] font-light text-[var(--ink-archive)] tabular-nums">
              :{clock.seconds}
            </span>
          </div>

          <p className="mt-3 atelier-serif-zh text-[15px] tracking-[0.06em] text-[var(--ink-stone)]">
            {clock.dateLine}
          </p>

          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--ink-stone)]">
            <span className="inline-flex items-center gap-1.5 text-[var(--ink-primary)]">
              <WeatherIcon className="h-3.5 w-3.5 stroke-[1.5] shrink-0 text-[var(--ink-stone)]" />
              <span className="atelier-mono tabular-nums">{Math.round(geo.temperatureC)}°C</span>
              <span>{isEn ? geo.conditionEn : geo.conditionZh}</span>
            </span>

            <span aria-hidden="true" className="text-[var(--hairline-strong)]">·</span>

            <span className="atelier-mono tabular-nums text-[11px] text-[var(--ink-archive)]">
              {isEn ? `RH ${Math.round(geo.humidityPct)}%` : `湿度 ${Math.round(geo.humidityPct)}%`}
            </span>

            <span aria-hidden="true" className="text-[var(--hairline-strong)]">·</span>

            <button
              type="button"
              onClick={handleRequestGps}
              disabled={geo.gpsPending}
              title={isEn ? 'Update weather using current GPS location' : '点击校准当前城市与实时天气'}
              className="inline-flex items-center gap-1 py-0.5 text-[12px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-55"
            >
              {geo.gpsPending ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <MapPin className="h-3 w-3 stroke-[1.5]" />
              )}
              <span>{shortCityLabel}</span>
            </button>
          </div>
        </section>

        {/* 2. Borderless 0.75px Underlined Editorial Prompt & Search Bar */}
        <section
          aria-label={isEn ? 'Ask ONE AI or Search' : 'AI 对话与全站搜索'}
          ref={commandBoxRef}
          className="relative mt-9 sm:mt-11 w-full max-w-[580px]"
        >
          <form
            onSubmit={handleCommandSubmit}
            className="flex items-center gap-3 border-b-[0.75px] border-[var(--ink-primary)]/55 focus-within:border-[var(--ink-primary)] pb-2.5 transition-colors"
          >
            <input
              ref={commandInputRef}
              type="text"
              value={commandInput}
              onFocus={() => setCommandFocused(true)}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder={
                isAr
                  ? 'اسأل ONE AI أو ابحث في الكتب والمفردات…'
                  : isEn
                    ? 'Ask ONE AI, or search books, vocabulary & tasks…'
                    : '写下问题交给 ONE AI，或检索书库、词卡与日程…'
              }
              className="min-w-0 flex-1 bg-transparent py-1 text-[15px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('one-open-command-palette'))}
              className="hidden sm:inline-flex items-center atelier-mono text-[10.5px] tracking-[0.08em] text-[var(--ink-archive)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              title={isEn ? 'Command Palette (Cmd/Ctrl+K)' : '全站命令面板 (⌘K)'}
            >
              ⌘K
            </button>
            <button
              type="submit"
              className="inline-flex h-9 items-center gap-1.5 bg-[var(--ink-primary)] px-4 text-[12px] tracking-[0.06em] text-[var(--bg-paper)] hover:opacity-85 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <span>{isEn ? 'Ask' : '发问'}</span>
              <ArrowRight className="h-3.5 w-3.5 stroke-[1.6]" />
            </button>
          </form>

          {commandFocused && commandInput.trim() && (
            <div className="absolute inset-x-0 top-[52px] z-40 border border-[var(--hairline-strong)] bg-[var(--bg-paper)] p-1.5 space-y-1">
              <button
                type="button"
                onClick={() => dispatchPromptToAi(commandInput)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-[13px] text-[var(--ink-primary)] bg-[#141413]/[0.04] hover:bg-[#141413]/[0.07] transition cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0 font-medium">
                  <Cpu className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
                  <span className="truncate">
                    {isEn ? `Ask ONE AI: "${commandInput.trim()}"` : `发送给 ONE AI：「${commandInput.trim()}」`}
                  </span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
              </button>

              {searching ? (
                <div className="flex items-center gap-2 px-3 py-2 text-xs text-[var(--ink-archive)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{isEn ? 'Searching workspace…' : '正在检索站内典藏…'}</span>
                </div>
              ) : searchResults.length > 0 ? (
                <div className="divide-y divide-[var(--hairline)] pt-0.5">
                  {searchResults.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => handleSelectSearchHit(hit)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] hover:bg-[#141413]/[0.03] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--ink-primary)] truncate">{hit.title}</div>
                        {(hit.subtitle || hit.snippet) && (
                          <div className="text-[11.5px] text-[var(--ink-stone)] truncate">
                            {hit.subtitle || hit.snippet}
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 atelier-mono text-[10px] uppercase tracking-[0.06em] text-[var(--ink-archive)]">
                        {hit.type}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </section>

        {/* 3. Architectural Hairline Workspace Index */}
        <nav
          aria-label={isEn ? 'Workspace Applications' : '功能模块索引'}
          className="mt-10 sm:mt-12 w-full max-w-[680px]"
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 border-t border-l border-[var(--hairline)]">
            {indexApps.map((app) => {
              const Icon = app.icon;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={app.onClick}
                  className="group relative flex flex-col justify-between gap-3 border-r border-b border-[var(--hairline)] bg-[rgba(248,247,243,0.74)] hover:bg-[#141413]/[0.035] px-4 py-4 text-left transition-all duration-200 cursor-pointer focus-visible:outline-none"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="atelier-mono text-[10px] tracking-[0.12em] text-[var(--ink-archive)] group-hover:text-[var(--accent-vermilion)] transition-colors">
                      {app.num}
                    </span>
                    <div className="flex items-center gap-2">
                      {typeof app.badge === 'number' && app.badge > 0 && (
                        <span className="atelier-mono text-[10.5px] font-medium text-[var(--accent-vermilion)] tabular-nums">
                          {app.badge > 99 ? '99+' : app.badge}
                        </span>
                      )}
                      <Icon className="h-4 w-4 stroke-[1.4] text-[var(--ink-stone)] group-hover:text-[var(--ink-primary)] transition-colors" />
                    </div>
                  </div>
                  <div>
                    <div className="atelier-serif-zh text-[15px] font-normal text-[var(--ink-primary)] tracking-[0.02em]">
                      {app.label}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--ink-archive)] line-clamp-1">
                      {app.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* 4. Hairline Daily Arabic-Chinese Proverb Strip */}
      <div className="mx-auto w-full max-w-[740px] px-5 sm:px-8 pt-2">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 border-t border-[var(--hairline)] pt-4 text-center sm:text-left">
          <div className="flex flex-col sm:flex-row items-center gap-1.5 sm:gap-3 min-w-0">
            <span
              dir="rtl"
              className="atelier-arabic text-[17px] text-[var(--ink-primary)] truncate max-w-full"
            >
              {activeProverb.ar}
            </span>
            <span aria-hidden="true" className="hidden sm:inline text-[var(--hairline-strong)]">·</span>
            <span className="atelier-serif-zh text-[12.5px] text-[var(--ink-stone)] truncate max-w-full">
              {isEn ? activeProverb.en : activeProverb.zh}
            </span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={handleSpeakProverb}
              title={isEn ? 'Listen' : '朗读阿语箴言'}
              aria-label={isEn ? 'Speak proverb' : '朗读'}
              className="inline-flex h-11 w-11 items-center justify-center text-[var(--ink-archive)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5 stroke-[1.5]" />
            </button>
            <button
              type="button"
              onClick={() => setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length)}
              title={isEn ? 'Next proverb' : '换一句'}
              aria-label={isEn ? 'Next proverb' : '换一句'}
              className="inline-flex h-11 w-11 items-center justify-center text-[var(--ink-archive)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
            </button>
            <button
              type="button"
              onClick={handleCopyProverb}
              title={isEn ? 'Copy' : '复制'}
              aria-label={isEn ? 'Copy proverb' : '复制'}
              className="inline-flex h-11 w-11 items-center justify-center text-[var(--ink-archive)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              {copiedProverb ? (
                <Check className="h-3.5 w-3.5 stroke-[1.6] text-[var(--ink-primary)]" />
              ) : (
                <Copy className="h-3.5 w-3.5 stroke-[1.5]" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
