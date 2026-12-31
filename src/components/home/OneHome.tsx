import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Cpu,
  Globe2,
  GraduationCap,
  Languages,
  Loader2,
  Search,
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

interface GeoSnapshot {
  locationName: string;
  timezone: string;
  temperatureC: number;
  conditionZh: string;
  conditionEn: string;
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
  conditionZh: '晴',
  conditionEn: 'Clear',
  gpsPending: false,
};

const RETIRED_TABS = new Set(['console', 'research', 'media', 'venus', 'saturn']);

function formatClockParts(
  date: Date,
  lang: Language,
  timeZone?: string,
): { hhmm: string; dateLine: string } {
  try {
    const timeStr = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: timeZone || undefined,
    }).format(date);
    const locale = lang === 'ar' ? 'ar-SA' : lang === 'en' ? 'en-US' : 'zh-CN';
    const dateLine = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      weekday: 'short',
      timeZone: timeZone || undefined,
    }).format(date);
    return { hhmm: timeStr, dateLine };
  } catch {
    return {
      hhmm: date.toTimeString().slice(0, 5),
      dateLine: date.toLocaleDateString(),
    };
  }
}

/** Isolated 15s-ticking sculptural glass timepiece (minimalist, zero clutter) */
const LiquidTimepiece: React.FC<{
  lang: Language;
  timezone: string;
  cityLabel: string;
  temperatureC: number;
  gpsPending: boolean;
  onLocate: () => void;
}> = React.memo(({ lang, timezone, cityLabel, temperatureC, gpsPending, onLocate }) => {
  const [now, setNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);
  const clock = useMemo(() => formatClockParts(now, lang, timezone), [now, lang, timezone]);

  return (
    <div className="flex flex-col items-center select-none">
      <time
        dateTime={now.toISOString()}
        className="one-metallic-numerals text-[clamp(3.6rem,8.5vw,5.75rem)] font-extralight leading-none tracking-[-0.03em] tabular-nums"
        style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif' }}
      >
        {clock.hhmm}
      </time>
      <button
        type="button"
        onClick={onLocate}
        disabled={gpsPending}
        title={lang === 'en' ? 'Update location & weather' : '点击校准城市天气'}
        className="mt-3 inline-flex items-center gap-2 text-[12.5px] tracking-[0.06em] text-[var(--ink-stone)]/85 hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-50"
      >
        <span>{clock.dateLine}</span>
        <span className="opacity-40">·</span>
        <span>
          {cityLabel} {Math.round(temperatureC)}°
        </span>
        {gpsPending && <Loader2 className="h-3 w-3 animate-spin" />}
      </button>
    </div>
  );
});

export const OneHome: React.FC<Props> = ({
  lang,
  currentUser,
  onSelectTab,
  onOpenBook,
}) => {
  const isEn = lang === 'en';
  const isAr = lang === 'ar';

  const [geo, setGeo] = useState<GeoSnapshot>(DEFAULT_GEO);
  const [dueVocabCount, setDueVocabCount] = useState<number>(0);

  const [commandInput, setCommandInput] = useState('');
  const [commandFocused, setCommandFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<UnifiedSearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);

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
        conditionZh: String(d.conditionZh || '晴'),
        conditionEn: String(d.conditionEn || 'Clear'),
        gpsPending: false,
      });
    } catch {
      setGeo((prev) => ({ ...prev, gpsPending: false }));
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
        const res = await fetch(apiUrl(`/api/unified/search?q=${encodeURIComponent(q)}&limit=5`), {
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
            .slice(0, 5),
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

  const shortCityLabel = useMemo(() => {
    const raw = (geo.locationName || '').trim();
    if (!raw) return isEn ? 'Beijing' : '北京';
    if (raw.includes('·')) return raw.split('·')[0].trim();
    return raw;
  }, [geo.locationName, isEn]);

  const dispatchPromptToAi = useCallback(
    (rawPrompt: string) => {
      const trimmed = rawPrompt.trim();
      if (!trimmed) {
        onSelectTab('aihub');
        return;
      }

      // Direct URL -> True Browser
      if (/^(https?:\/\/|www\.)/i.test(trimmed) || /^[a-z0-9-]+(\.[a-z]{2,})(\/.*)?$/i.test(trimmed)) {
        const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        try {
          window.history.replaceState({}, '', `/web?url=${encodeURIComponent(url)}`);
        } catch {}
        setCommandInput('');
        setCommandFocused(false);
        onSelectTab('one-web');
        return;
      }

      if (trimmed.length <= 16) {
        if (/^(打开|进入|去)?(数字)?图书馆|书架|看书$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('library');
          return;
        }
        if (/^(打开|进入|去)?(实时)?(翻译|同声传译|同传)$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('interpreter');
          return;
        }
        if (/^(打开|进入|去)?(语言中心|阿语|阿拉伯语|学阿语)$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('arabic-learning');
          return;
        }
        if (/^(打开|进入|去)?(真)?浏览器|上网$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('one-web');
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
    [onSelectTab],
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

  const destinations = useMemo(
    () => [
      {
        id: 'aihub',
        title: isAr ? 'الذكاء' : isEn ? 'AI' : 'AI 中心',
        icon: Cpu,
        accent: 'from-[#E8CA96]/30 via-[#CFA666]/14 to-transparent',
        dot: false,
      },
      {
        id: 'interpreter',
        title: isAr ? 'الترجمة' : isEn ? 'Translate' : '实时翻译',
        icon: Languages,
        accent: 'from-[#E4886A]/26 via-[#D4AF6A]/12 to-transparent',
        dot: false,
      },
      {
        id: 'library',
        title: isAr ? 'المكتبة' : isEn ? 'Library' : '图书馆',
        icon: BookOpen,
        accent: 'from-[#C8B28E]/28 via-[#A88F68]/12 to-transparent',
        dot: false,
      },
      {
        id: 'arabic-learning',
        title: isAr ? 'اللغات' : isEn ? 'Language' : '语言中心',
        icon: GraduationCap,
        accent: 'from-[#A5C0DF]/24 via-[#D4AF6A]/12 to-transparent',
        dot: dueVocabCount > 0,
      },
      {
        id: 'one-web',
        title: isAr ? 'المتصفح' : isEn ? 'Browser' : '真浏览器',
        icon: Globe2,
        accent: 'from-[#B5C6E0]/26 via-[#D8B478]/12 to-transparent',
        dot: false,
      },
    ],
    [dueVocabCount, isAr, isEn],
  );

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative flex min-h-[100dvh] w-full flex-col items-center justify-center overflow-hidden bg-transparent text-[var(--ink-primary)] pt-[calc(var(--one-topbar-h,54px)+var(--one-safe-top,0px))] pb-14 px-5 sm:px-8"
    >
      {/* Pure Ambient Optical Refraction Stage — Luminous depth for Apple Liquid Glass */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        <div
          className="one-liquid-orb-a absolute top-[8%] left-1/2 -translate-x-1/2 h-[480px] w-[720px] rounded-full blur-[120px]"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(226, 189, 126, 0.24) 0%, rgba(196, 146, 86, 0.08) 48%, transparent 74%)',
          }}
        />
        <div
          className="one-liquid-orb-b absolute top-[38%] left-[12%] h-[420px] w-[420px] rounded-full blur-[125px]"
          style={{
            background:
              'radial-gradient(circle at center, rgba(132, 174, 226, 0.17) 0%, rgba(190, 210, 238, 0.04) 55%, transparent 75%)',
          }}
        />
        <div
          className="one-liquid-orb-c absolute bottom-[10%] right-[10%] h-[440px] w-[460px] rounded-full blur-[125px]"
          style={{
            background:
              'radial-gradient(circle at center, rgba(222, 168, 122, 0.18) 0%, rgba(198, 108, 78, 0.05) 52%, transparent 76%)',
          }}
        />
      </div>

      {/* Centered Ultra-Minimal Liquid Glass Sanctuary */}
      <main className="relative z-10 flex w-full max-w-[820px] flex-col items-center mt-2 sm:-mt-6">
        {/* 1. Sculptural Minimal Time & Quiet Location */}
        <LiquidTimepiece
          lang={lang}
          timezone={geo.timezone}
          cityLabel={shortCityLabel}
          temperatureC={geo.temperatureC}
          gpsPending={geo.gpsPending}
          onLocate={handleRequestGps}
        />

        {/* 2. Single Floating Liquid Glass Search Lens */}
        <div ref={commandBoxRef} className="relative mt-6 sm:mt-9 w-full max-w-[580px]">
          <form
            onSubmit={handleCommandSubmit}
            className="one-quantum-beam liquid-glass-omnibar flex h-[56px] items-center gap-3 rounded-full pl-5 pr-2 transition-all"
          >
            <Search className="h-[18px] w-[18px] shrink-0 text-[var(--accent-brass)]/90" aria-hidden="true" />
            <input
              ref={commandInputRef}
              type="text"
              value={commandInput}
              onFocus={() => setCommandFocused(true)}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder={
                isEn
                  ? 'Ask AI, search books, or enter URL…'
                  : isAr
                    ? 'اسأل الذكاء، ابحث، أو أدخل رابطاً…'
                    : '问 AI、搜书，或输入网址…'
              }
              className="min-w-0 flex-1 bg-transparent text-[15px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
            />
            <button
              type="submit"
              aria-label={isEn ? 'Submit' : '前往'}
              className="liquid-glass-cta inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full active:scale-95 cursor-pointer"
            >
              <ArrowRight className="h-4 w-4 stroke-[2.2]" />
            </button>
          </form>

          {commandFocused && commandInput.trim() && (
            <div className="liquid-glass-panel absolute inset-x-0 top-[66px] z-40 rounded-[22px] p-2 space-y-1 text-left">
              <button
                type="button"
                onClick={() => dispatchPromptToAi(commandInput)}
                className="flex w-full items-center justify-between gap-2 rounded-[14px] px-3.5 py-2.5 text-[13px] text-[var(--ink-primary)] bg-[var(--accent-brass-soft)] hover:opacity-90 transition cursor-pointer"
              >
                <span className="truncate font-medium">
                  {isEn ? `Ask ONE AI: "${commandInput.trim()}"` : `问 AI：「${commandInput.trim()}」`}
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brass)]" />
              </button>

              {searching ? (
                <div className="flex items-center gap-2 px-3.5 py-2 text-xs text-[var(--ink-archive)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{isEn ? 'Searching…' : '检索中…'}</span>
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
                      <span className="truncate font-medium text-[var(--ink-primary)]">{hit.title}</span>
                      <span className="shrink-0 atelier-mono text-[10px] uppercase text-[var(--accent-brass)]">
                        {hit.type}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* 3. Pure Floating Liquid Glass Spatial App Dock — 5 Iconic Lenses, Zero Clutter */}
        <nav
          aria-label={isEn ? 'Workspace' : '核心空间'}
          className="mt-7 sm:mt-10 grid w-full grid-cols-2 sm:grid-cols-5 gap-3 sm:gap-4"
        >
          {destinations.map((item, idx) => {
            const Icon = item.icon;
            const isLastOddMobile = idx === destinations.length - 1;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`one-quantum-card liquid-glass-panel liquid-glass-interactive group relative flex flex-col items-center justify-center gap-3 sm:gap-3.5 rounded-[26px] sm:rounded-[28px] py-5 sm:py-7 px-3 hover:-translate-y-1.5 hover:scale-[1.02] cursor-pointer ${
                  isLastOddMobile ? 'col-span-2 sm:col-span-1' : ''
                }`}
              >
                {/* Internal Soft Liquid Specular Glow */}
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 rounded-[28px] bg-gradient-to-b ${item.accent} opacity-55 group-hover:opacity-100 transition-opacity duration-300`}
                />

                {/* Floating Translucent Icon Medallion */}
                <div className="liquid-glass-pill relative z-10 flex h-14 w-14 items-center justify-center rounded-[20px] text-[var(--accent-brass)] transition-transform duration-300 group-hover:scale-108">
                  <Icon className="h-[24px] w-[24px] stroke-[1.55]" />
                  {item.dot && (
                    <span
                      aria-hidden="true"
                      className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[var(--accent-vermilion)] shadow-[0_0_8px_rgba(228,87,61,0.85)]"
                    />
                  )}
                </div>

                {/* Single Crisp Label */}
                <span className="relative z-10 text-[14px] font-medium tracking-[0.04em] text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {item.title}
                </span>
              </button>
            );
          })}
        </nav>
      </main>
    </div>
  );
};
