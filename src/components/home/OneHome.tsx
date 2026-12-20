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
  Search,
  Send,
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

function pickWeatherIcon(conditionZh: string, conditionEn: string): {
  Icon: React.ComponentType<{ className?: string }>;
  tintClass: string;
} {
  const text = `${conditionZh} ${conditionEn}`.toLowerCase();
  if (text.includes('snow') || text.includes('雪')) {
    return { Icon: CloudSnow, tintClass: 'text-sky-500 dark:text-sky-400' };
  }
  if (text.includes('rain') || text.includes('shower') || text.includes('drizzle') || text.includes('雨') || text.includes('雷')) {
    return { Icon: CloudRain, tintClass: 'text-blue-500 dark:text-blue-400' };
  }
  if (text.includes('fog') || text.includes('mist') || text.includes('haze') || text.includes('雾') || text.includes('霾')) {
    return { Icon: CloudFog, tintClass: 'text-slate-500 dark:text-slate-400' };
  }
  if (text.includes('wind') || text.includes('风')) {
    return { Icon: Wind, tintClass: 'text-teal-500 dark:text-teal-400' };
  }
  if (text.includes('partly') || text.includes('多云') || text.includes('少云')) {
    return { Icon: CloudSun, tintClass: 'text-amber-500 dark:text-amber-400' };
  }
  if (text.includes('cloud') || text.includes('overcast') || text.includes('阴')) {
    return { Icon: Cloud, tintClass: 'text-slate-500 dark:text-slate-400' };
  }
  return { Icon: Sun, tintClass: 'text-amber-500 dark:text-amber-400' };
}

type DockApp = {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  tileClass: string;
  iconClass: string;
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

  // Spotlight AI & Cross-Module Search state
  const [commandInput, setCommandInput] = useState('');
  const [commandFocused, setCommandFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<UnifiedSearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);

  const audioSpeechRef = useRef<SpeechSynthesisUtterance | null>(null);
  const commandBoxRef = useRef<HTMLDivElement | null>(null);
  const commandInputRef = useRef<HTMLInputElement | null>(null);

  // Live 1-second clock
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Close search dropdown on outside click
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (commandBoxRef.current && !commandBoxRef.current.contains(e.target as Node)) {
        setCommandFocused(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  // Live weather & timezone fetch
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
        } catch {
          // ignore
        }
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

  // Subtle badge count for due vocabulary cards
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

  // Debounced cross-module live search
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

  // Rotate Arabic proverb every 5 minutes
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
    } catch {
      // ignore
    }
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
  const weatherVisual = useMemo(
    () => pickWeatherIcon(geo.conditionZh, geo.conditionEn),
    [geo.conditionZh, geo.conditionEn],
  );
  const WeatherIcon = weatherVisual.Icon;

  const dispatchPromptToAi = useCallback(
    (promptText: string) => {
      const trimmed = promptText.trim();
      if (!trimmed) {
        onSelectTab('aihub');
        return;
      }
      try {
        window.sessionStorage.setItem('one_ai_pending_prompt', trimmed);
      } catch {
        // ignore
      }
      window.dispatchEvent(new CustomEvent('one-ai-dispatch', { detail: { prompt: trimmed } }));
      setCommandInput('');
      setCommandFocused(false);
      onSelectTab('aihub');
    },
    [onSelectTab],
  );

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

  const dockApps: DockApp[] = useMemo(() => {
    const items: DockApp[] = [
      {
        id: 'aihub',
        label: isAr ? 'الذكاء' : isEn ? 'AI Center' : 'AI 中心',
        icon: Cpu,
        tileClass: 'bg-[#0071E3]/[0.09] dark:bg-[#2997FF]/[0.15] border-[#0071E3]/15 dark:border-[#2997FF]/25',
        iconClass: 'text-[#0071E3] dark:text-[#2997FF]',
        onClick: () => onSelectTab('aihub'),
      },
      {
        id: 'interpreter',
        label: isAr ? 'الترجمة' : isEn ? 'Translate' : '实时翻译',
        icon: Languages,
        tileClass: 'bg-emerald-500/[0.10] dark:bg-emerald-400/[0.14] border-emerald-500/15 dark:border-emerald-400/25',
        iconClass: 'text-emerald-600 dark:text-emerald-400',
        onClick: () => onSelectTab('interpreter'),
      },
      {
        id: 'language',
        label: isAr ? 'اللغات' : isEn ? 'Language' : '语言中心',
        icon: GraduationCap,
        tileClass: 'bg-sky-500/[0.10] dark:bg-sky-400/[0.14] border-sky-500/15 dark:border-sky-400/25',
        iconClass: 'text-sky-600 dark:text-sky-400',
        badge: dueVocabCount > 0 ? dueVocabCount : undefined,
        onClick: () => onSelectTab('arabic-learning'),
      },
      {
        id: 'library',
        label: isAr ? 'المكتبة' : isEn ? 'Library' : '图书馆',
        icon: BookOpen,
        tileClass: 'bg-amber-500/[0.11] dark:bg-amber-400/[0.14] border-amber-500/15 dark:border-amber-400/25',
        iconClass: 'text-amber-600 dark:text-amber-400',
        onClick: () => onSelectTab('library'),
      },
    ];

    if (currentUser) {
      items.push({
        id: 'chat',
        label: isAr ? 'التواصل' : isEn ? 'Messages' : '通讯中心',
        icon: MessageCircle,
        tileClass: 'bg-green-500/[0.10] dark:bg-green-400/[0.14] border-green-500/15 dark:border-green-400/25',
        iconClass: 'text-green-600 dark:text-green-400',
        badge: unreadCommCount > 0 ? unreadCommCount : undefined,
        onClick: () => onSelectTab('chat'),
      });
    }

    items.push({
      id: 'schedule',
      label: isAr ? 'الجدول' : isEn ? 'Schedule' : '个人日程',
      icon: CalendarCheck2,
      tileClass: 'bg-rose-500/[0.10] dark:bg-rose-400/[0.14] border-rose-500/15 dark:border-rose-400/25',
      iconClass: 'text-rose-600 dark:text-rose-400',
      onClick: () => window.dispatchEvent(new Event('one:open-personal-os')),
    });

    if (canUseBrowser) {
      items.push({
        id: 'browser',
        label: isAr ? 'المتصفح' : isEn ? 'Browser' : '浏览器',
        icon: Globe2,
        tileClass: 'bg-slate-500/[0.10] dark:bg-slate-400/[0.14] border-slate-500/15 dark:border-slate-400/25',
        iconClass: 'text-slate-700 dark:text-slate-300',
        onClick: () => onSelectTab('one-web'),
      });
    }

    return items;
  }, [canUseBrowser, currentUser, dueVocabCount, isAr, isEn, onSelectTab, unreadCommCount]);

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative flex min-h-[100dvh] w-full flex-col justify-between bg-[var(--nh-canvas)] text-[var(--nh-ink)] pt-[calc(var(--one-topbar-h,56px)+var(--one-safe-top,0px))] pb-[calc(5.25rem+var(--one-safe-bottom,0px))] lg:pb-6"
    >
      {/* Main Centered Desktop Launcher Stage */}
      <div className="mx-auto flex w-full max-w-[820px] flex-1 flex-col items-center justify-center px-5 sm:px-8 py-8 sm:py-12">
        {/* ── 1. Oversized Centered Live Clock & Weather Hero ── */}
        <section
          aria-label={isEn ? 'Current Time and Weather' : '当前时间与天气'}
          className="flex flex-col items-center text-center select-none"
        >
          <div className="flex items-baseline justify-center gap-1.5 sm:gap-2">
            <time
              dateTime={now.toISOString()}
              className="text-[clamp(4.25rem,12vw,7.25rem)] font-light leading-[0.95] tracking-[-0.045em] text-[var(--nh-ink)] tabular-nums"
            >
              {clock.hhmm}
            </time>
            <span className="text-[clamp(1.25rem,2.8vw,1.9rem)] font-light tracking-tight text-[var(--nh-ink-subtle)] tabular-nums">
              :{clock.seconds}
            </span>
          </div>

          <p className="mt-3 text-[15px] sm:text-[16px] font-normal text-[var(--nh-ink-muted)] tracking-tight">
            {clock.dateLine}
          </p>

          {/* Clean Unboxed Live Weather Readout */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[14px] text-[var(--nh-ink-muted)]">
            <span className="inline-flex items-center gap-1.5 text-[var(--nh-ink)] font-medium">
              <WeatherIcon className={`h-[18px] w-[18px] shrink-0 ${weatherVisual.tintClass}`} />
              <span className="tabular-nums text-[15px] font-semibold">
                {Math.round(geo.temperatureC)}°C
              </span>
              <span className="font-normal text-[var(--nh-ink-muted)]">
                {isEn ? geo.conditionEn : geo.conditionZh}
              </span>
            </span>

            <span aria-hidden="true" className="text-[var(--nh-border-strong)]">·</span>

            <span className="tabular-nums text-[13.5px]">
              {isEn ? `Humidity ${Math.round(geo.humidityPct)}%` : `湿度 ${Math.round(geo.humidityPct)}%`}
            </span>

            <span aria-hidden="true" className="text-[var(--nh-border-strong)]">·</span>

            <button
              type="button"
              onClick={handleRequestGps}
              disabled={geo.gpsPending}
              title={isEn ? 'Update weather using current GPS location' : '点击校准当前城市与实时天气'}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[13.5px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] transition-colors cursor-pointer disabled:opacity-55"
            >
              {geo.gpsPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--nh-signal)]" />
              ) : (
                <MapPin className="h-3.5 w-3.5 text-[var(--nh-signal)]" />
              )}
              <span>{shortCityLabel}</span>
            </button>
          </div>
        </section>

        {/* ── 2. Centered Spotlight AI & Search Bar ── */}
        <section
          aria-label={isEn ? 'Ask ONE AI or Search' : 'AI 对话与全站搜索'}
          ref={commandBoxRef}
          className="relative mt-9 sm:mt-11 w-full max-w-[600px]"
        >
          <form
            onSubmit={handleCommandSubmit}
            className="flex items-center gap-2.5 rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-surface)] px-4 py-2.5 shadow-[0_8px_28px_rgba(0,0,0,0.05)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.42)] transition-all duration-200 focus-within:border-[var(--nh-signal)] focus-within:ring-4 focus-within:ring-[var(--nh-signal-soft)]"
          >
            <Search className="h-[18px] w-[18px] shrink-0 text-[var(--nh-ink-subtle)]" />
            <input
              ref={commandInputRef}
              type="text"
              value={commandInput}
              onFocus={() => setCommandFocused(true)}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder={
                isAr
                  ? 'اسأل ONE AI أو ابحث في الكتب والمفردات والمهام…'
                  : isEn
                    ? 'Ask ONE AI, or search books, vocabulary & tasks…'
                    : '向 ONE AI 提问，或搜索书库、词卡与日程…'
              }
              className="min-w-0 flex-1 bg-transparent py-1 text-[15px] text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('one-open-command-palette'))}
              className="hidden sm:inline-flex h-7 items-center rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] px-2 nh-mono text-[11px] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
              title={isEn ? 'Command Palette (Cmd/Ctrl+K)' : '全站命令面板 (⌘K)'}
            >
              ⌘K
            </button>
            <button
              type="submit"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--nh-signal)] px-3.5 text-[13px] font-medium text-white hover:bg-[var(--nh-signal-strong)] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{isEn ? 'Ask' : '提问'}</span>
            </button>
          </form>

          {commandFocused && commandInput.trim() && (
            <div className="absolute inset-x-0 top-[64px] z-40 rounded-2xl border border-[var(--nh-border-strong)] bg-[var(--nh-surface)] p-2 shadow-[0_20px_50px_rgba(0,0,0,0.14)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.6)] space-y-1">
              <button
                type="button"
                onClick={() => dispatchPromptToAi(commandInput)}
                className="flex w-full items-center justify-between gap-2 rounded-xl bg-[var(--nh-signal-soft)] px-3.5 py-2.5 text-left text-[13px] text-[var(--nh-signal)] hover:brightness-95 dark:hover:brightness-110 transition cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0 font-medium">
                  <Cpu className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    {isEn ? `Ask ONE AI: "${commandInput.trim()}"` : `发送给 ONE AI：「${commandInput.trim()}」`}
                  </span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </button>

              {searching ? (
                <div className="flex items-center gap-2 px-3.5 py-2 text-xs text-[var(--nh-ink-subtle)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--nh-signal)]" />
                  <span>{isEn ? 'Searching workspace…' : '正在搜索站内内容…'}</span>
                </div>
              ) : searchResults.length > 0 ? (
                <div className="divide-y divide-[var(--nh-border)] pt-1">
                  {searchResults.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => handleSelectSearchHit(hit)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[13px] hover:bg-[var(--nh-surface-muted)] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--nh-ink)] truncate">{hit.title}</div>
                        {(hit.subtitle || hit.snippet) && (
                          <div className="text-[11.5px] text-[var(--nh-ink-muted)] truncate">
                            {hit.subtitle || hit.snippet}
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 text-[11px] font-medium text-[var(--nh-ink-subtle)]">
                        {hit.type}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </section>

        {/* ── 3. Centered Minimal Module Icon Dock ── */}
        <nav
          aria-label={isEn ? 'Workspace Applications' : '功能模块'}
          className="mt-11 sm:mt-14 flex w-full max-w-[720px] flex-wrap items-start justify-center gap-5 sm:gap-7"
        >
          {dockApps.map((app) => {
            const Icon = app.icon;
            return (
              <button
                key={app.id}
                type="button"
                onClick={app.onClick}
                className="group flex w-[72px] sm:w-[78px] flex-col items-center gap-2 focus:outline-none cursor-pointer"
              >
                <div
                  className={`relative flex h-14 w-14 sm:h-[60px] sm:w-[60px] items-center justify-center rounded-[18px] border shadow-[0_2px_10px_rgba(0,0,0,0.03)] dark:shadow-[0_4px_14px_rgba(0,0,0,0.28)] transition-all duration-200 ease-out group-hover:-translate-y-1 group-hover:shadow-[0_8px_20px_rgba(0,0,0,0.08)] dark:group-hover:shadow-[0_10px_24px_rgba(0,0,0,0.45)] group-active:scale-95 group-focus-visible:ring-2 group-focus-visible:ring-[var(--nh-signal)] ${app.tileClass}`}
                >
                  <Icon className={`h-6 w-6 sm:h-[26px] sm:w-[26px] stroke-[1.75] transition-transform duration-200 group-hover:scale-105 ${app.iconClass}`} />
                  {typeof app.badge === 'number' && app.badge > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 flex min-w-[20px] h-5 items-center justify-center rounded-full bg-[#FF3B30] px-1.5 text-[11px] font-semibold text-white tabular-nums shadow-sm">
                      {app.badge > 99 ? '99+' : app.badge}
                    </span>
                  )}
                </div>
                <span className="text-[12px] sm:text-[12.5px] font-medium text-[var(--nh-ink-muted)] group-hover:text-[var(--nh-ink)] transition-colors whitespace-nowrap">
                  {app.label}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* ── 4. Quiet Single-Line Daily Arabic Axiom Footer Strip ── */}
      <div className="mx-auto w-full max-w-[780px] px-5 sm:px-8 pt-2">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 border-t border-[var(--nh-border)] pt-3.5 text-center sm:text-left">
          <div className="flex flex-col sm:flex-row items-center gap-1.5 sm:gap-3 min-w-0">
            <span
              dir="rtl"
              className="font-arabic text-[15px] text-[var(--nh-ink)] truncate max-w-full"
            >
              {activeProverb.ar}
            </span>
            <span aria-hidden="true" className="hidden sm:inline text-[var(--nh-border-strong)]">·</span>
            <span className="text-[12.5px] text-[var(--nh-ink-muted)] truncate max-w-full">
              {isEn ? activeProverb.en : activeProverb.zh}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleSpeakProverb}
              title={isEn ? 'Listen' : '朗读阿语箴言'}
              aria-label={isEn ? 'Speak proverb' : '朗读'}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nh-ink-subtle)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length)}
              title={isEn ? 'Next proverb' : '换一句'}
              aria-label={isEn ? 'Next proverb' : '换一句'}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nh-ink-subtle)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleCopyProverb}
              title={isEn ? 'Copy' : '复制'}
              aria-label={isEn ? 'Copy proverb' : '复制'}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nh-ink-subtle)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
            >
              {copiedProverb ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
