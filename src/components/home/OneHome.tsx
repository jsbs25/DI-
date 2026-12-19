import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Globe,
  GraduationCap,
  Languages,
  MessageCircle,
  Moon,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Volume2,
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
import { apiUrl } from '../../apiBase.ts';
import { CeramicInstrumentDials, type UnifiedGeoWeather } from './CeramicInstrumentDials.tsx';
import { PersonalOsPanel } from './PersonalOsPanel.tsx';

const HOME_PROVERBS: { ar: string; zh: string; en: string }[] = [
  { ar: 'مَنْ جَدَّ وَجَدَ، وَمَنْ زَرَعَ حَصَدَ', zh: '谁努力，谁就有收获；谁播种，谁就有收成。', en: 'Whoever strives will find, and whoever sows will reap.' },
  { ar: 'الْعِلْمُ نُورٌ، وَالْجَهْلُ ظُلْمَةٌ', zh: '知识是光，无知是黑暗。', en: 'Knowledge is light, and ignorance is darkness.' },
  { ar: 'الصَّبْرُ مِفْتَاحُ الْفَرَجِ', zh: '忍耐是打开困境的钥匙。', en: 'Patience is the key to relief.' },
  { ar: 'لَا تُؤَجِّلْ عَمَلَ الْيَوْمِ إِلَى الْغَدِ', zh: '今天的事，不要拖到明天。', en: 'Do not postpone today\u2019s work until tomorrow.' },
  { ar: 'الْوَقْتُ كَالسَّيْفِ، إِنْ لَمْ تَقْطَعْهُ قَطَعَكَ', zh: '时间像一把剑，你不驾驭它，它就会伤到你。', en: 'Time is like a sword: if you do not cut with it, it will cut you.' },
  { ar: 'خَيْرُ الْكَلَامِ مَا قَلَّ وَدَلَّ', zh: '最好的话，简短而有分量。', en: 'The best speech is brief and meaningful.' },
  { ar: 'الصَّدِيقُ وَقْتَ الضِّيقِ', zh: '朋友在困难的时候才见真情。', en: 'A friend in need is a friend indeed.' },
  { ar: 'الْكِتَابُ خَيْرُ جَلِيسٍ', zh: '书是最好的伙伴。', en: 'A book is the best companion.' },
  { ar: 'مَنْ حَفَرَ حُفْرَةً لِأَخِيهِ وَقَعَ فِيهَا', zh: '谁给别人挖坑，自己会掉进去。', en: 'Whoever digs a pit for his brother will fall into it.' },
  { ar: 'مَا كُلُّ مَا يَلْمَعُ ذَهَبًا', zh: '会发光的，不一定都是金子。', en: 'Not all that glitters is gold.' },
  { ar: 'الْعَقْلُ السَّلِيمُ فِي الْجِسْمِ السَّلِيمِ', zh: '健全的头脑，寓于健康的身体。', en: 'A sound mind in a sound body.' },
  { ar: 'لِكُلِّ مُجْتَهِدٍ نَصِيبٌ', zh: '每个努力的人，都会有自己的收获。', en: 'Every diligent person gets their share.' },
  { ar: 'الْجَارُ قَبْلَ الدَّارِ', zh: '先看邻居，再选房子。', en: 'Choose the neighbour before the house.' },
  { ar: 'قَلِيلٌ دَائِمٌ خَيْرٌ مِنْ كَثِيرٍ مُنْقَطِعٍ', zh: '一点一点坚持下去，胜过一下子很多、很快断掉。', en: 'A little that continues is better than a lot that stops.' },
];

interface ContinueBookItem {
  id: string;
  title: string;
  author?: string;
  coverUrl?: string;
  progressPct?: number;
}

interface VocabSnapshot {
  due: number;
  today: number;
  mastered: number;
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

const DEFAULT_GEO: UnifiedGeoWeather = {
  locationName: '北京',
  locationSource: 'default',
  latitude: 39.9042,
  longitude: 116.4074,
  elevationM: 47,
  timezone: 'Asia/Shanghai',
  utcOffsetSeconds: 28800,
  temperatureC: 16,
  humidityPct: 45,
  windSpeedKmh: 8,
  conditionZh: '晴朗',
  conditionEn: 'Clear',
  dailyMinC: null,
  dailyMaxC: null,
  loading: true,
  gpsPending: false,
};

function readContinueBooksFromStorage(): ContinueBookItem[] {
  try {
    const raw = window.localStorage.getItem('one_library_recent_books_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.slice(0, 6).map((b: any) => ({
          id: String(b.id || ''),
          title: String(b.title || 'Untitled'),
          author: b.author ? String(b.author) : undefined,
          coverUrl: b.coverUrl ? String(b.coverUrl) : undefined,
          progressPct: typeof b.progressPct === 'number' ? Math.max(0, Math.min(100, Math.round(b.progressPct))) : undefined,
        })).filter((b) => b.id);
      }
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function readDailyMinutesFromStorage(): number {
  try {
    const todayKey = new Date().toISOString().slice(0, 10);
    const raw = window.localStorage.getItem(`one_reading_minutes_${todayKey}`);
    const n = Number(raw || '0');
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
  } catch {
    return 0;
  }
}

export const OneHome: React.FC<Props> = ({
  lang,
  currentUser,
  onSelectTab,
  onOpenBook,
  unreadCommCount = 0,
  theme = 'light',
  onToggleTheme,
}) => {
  const canUseBrowser = currentUser?.memberNumber === '00001' || currentUser?.memberNumber === '00002';
  const isEn = lang === 'en';
  const isDark = theme === 'dark';

  const [geo, setGeo] = useState<UnifiedGeoWeather>(DEFAULT_GEO);
  const [proverbIdx, setProverbIdx] = useState<number>(() => Math.floor(Date.now() / (5 * 60 * 1000)) % HOME_PROVERBS.length);
  const [copiedProverb, setCopiedProverb] = useState(false);
  const [vocabStats, setVocabStats] = useState<VocabSnapshot>({ due: 0, today: 0, mastered: 0 });
  const [books, setBooks] = useState<ContinueBookItem[]>(() => readContinueBooksFromStorage());
  const [brokenCovers, setBrokenCovers] = useState<Record<string, boolean>>({});
  const [browserQuery, setBrowserQuery] = useState('');
  const [readingMinutes] = useState<number>(() => readDailyMinutesFromStorage());
  const audioSpeechRef = useRef<SpeechSynthesisUtterance | null>(null);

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
      const todayDaily = Array.isArray(d.daily) && d.daily.length > 0 ? d.daily[0] : null;
      setGeo({
        locationName: String(d.locationName || '北京'),
        locationSource: d.locationSource || 'default',
        latitude: Number(d.latitude ?? 39.9042),
        longitude: Number(d.longitude ?? 116.4074),
        elevationM: typeof d.elevationM === 'number' && Number.isFinite(d.elevationM) ? d.elevationM : null,
        timezone: String(d.timezone || 'Asia/Shanghai'),
        utcOffsetSeconds: typeof d.utcOffsetSeconds === 'number' && Number.isFinite(d.utcOffsetSeconds) ? d.utcOffsetSeconds : null,
        temperatureC: Number(d.temperatureC ?? 16),
        humidityPct: Number(d.humidityPct ?? 45),
        windSpeedKmh: Number(d.windSpeedKmh ?? 0),
        conditionZh: String(d.conditionZh || '晴朗'),
        conditionEn: String(d.conditionEn || 'Clear'),
        dailyMinC: todayDaily && Number.isFinite(Number(todayDaily.tempMinC)) ? Number(todayDaily.tempMinC) : null,
        dailyMaxC: todayDaily && Number.isFinite(Number(todayDaily.tempMaxC)) ? Number(todayDaily.tempMaxC) : null,
        loading: false,
        gpsPending: false,
      });
    } catch {
      setGeo((prev) => ({ ...prev, loading: false, gpsPending: false }));
    }
  }, []);

  useEffect(() => {
    void fetchWeatherSnapshot();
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

  // Rotate Arabic proverb every 5 minutes
  useEffect(() => {
    const id = window.setInterval(() => {
      setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);

  // Fetch live FSRS vocabulary summary
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [dueRes, listRes] = await Promise.all([
          fetch(apiUrl('/api/language-intel/vocabulary/due'), { credentials: 'include' }),
          fetch(apiUrl('/api/language-intel/vocabulary/list'), { credentials: 'include' }),
        ]);
        if (cancelled) return;
        const dueData = dueRes.ok ? await dueRes.json().catch(() => null) : null;
        const listData = listRes.ok ? await listRes.json().catch(() => null) : null;
        const dueArr = Array.isArray(dueData?.cards) ? dueData.cards : Array.isArray(dueData?.items) ? dueData.items : [];
        const allArr = Array.isArray(listData?.cards) ? listData.cards : Array.isArray(listData?.items) ? listData.items : [];
        const todayIso = new Date().toISOString().slice(0, 10);
        const todayCount = allArr.filter((c: any) => String(c?.createdAt || c?.updatedAt || '').startsWith(todayIso)).length;
        const masteredCount = allArr.filter((c: any) => Number(c?.reps || 0) >= 3 || Number(c?.stability || 0) >= 7).length;
        setVocabStats({
          due: dueArr.length,
          today: todayCount,
          mastered: masteredCount,
        });
      } catch {
        // leave zero defaults gracefully
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  // Hydrate Continue Reading shelf from live /api/library/books if local recent list is empty
  useEffect(() => {
    if (books.length > 0) return;
    let cancelled = false;
    fetch(apiUrl('/api/library/books'), { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !Array.isArray(d?.books) || d.books.length === 0) return;
        const picked: ContinueBookItem[] = d.books.slice(0, 4).map((b: any) => ({
          id: String(b.id),
          title: String(b.title || 'Untitled'),
          author: b.author ? String(b.author) : undefined,
          coverUrl: b.coverUrl ? String(b.coverUrl) : undefined,
          progressPct: typeof b.progressPct === 'number' ? Math.round(b.progressPct) : undefined,
        }));
        setBooks(picked);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [books.length]);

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
      // ignore speech errors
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
    return raw.split('·')[0].trim().slice(0, 12);
  }, [geo.locationName, isEn]);

  const moduleUnits = useMemo(
    () => [
      {
        code: '01 · LIB',
        tab: 'library',
        title: isEn ? 'Library' : '图书馆',
        desc: isEn ? 'Read · Collect · Explore knowledge' : '阅读 · 收藏 · 探索知识',
        Icon: BookOpen,
      },
      {
        code: '02 · AI',
        tab: 'aihub',
        title: isEn ? 'AI Center' : 'AI 中心',
        desc: isEn ? 'Research · Reason · Create' : '研究 · 思考 · 创造',
        Icon: Sparkles,
      },
      {
        code: '03 · LANG',
        tab: 'arabic-learning',
        title: isEn ? 'Language Hub' : '语言中心',
        desc: isEn ? 'Courses · Practice · Progress' : '课程 · 陪练 · 进步',
        Icon: GraduationCap,
      },
      {
        code: '04 · SYNC',
        tab: 'interpreter',
        title: isEn ? 'Live Translate' : '实时翻译',
        desc: isEn ? 'Live speech · Bilingual notes' : '实时口译 · 双语记录',
        Icon: Languages,
      },
    ],
    [isEn],
  );

  const dailyGoalTarget = 5;
  const remainingMinutes = Math.max(0, dailyGoalTarget - readingMinutes);
  const goalPct = Math.min(100, Math.round((readingMinutes / dailyGoalTarget) * 100));

  const handleBrowserSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = browserQuery.trim();
    if (q) {
      try {
        window.sessionStorage.setItem('one_browser_pending_query', q);
      } catch {
        // ignore
      }
    }
    onSelectTab('one-web');
  };

  return (
    <div className="one-ceramic-home w-full max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4 pb-10 space-y-5">
      {/* TOP INSTRUMENT HEADER: Desktop brand + mode pill; Mobile omits duplicate ONE logo (Navbar already renders it) */}
      <header className="flex items-center justify-between gap-3">
        <div className="hidden lg:flex items-center gap-2.5">
          <span
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--cer-border-strong)] bg-[var(--cer-surface-elev)]"
            aria-hidden="true"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--cer-accent)]" />
          </span>
          <span className="inline-flex items-center rounded-[3px] bg-[var(--cer-accent)] px-1.5 py-0.5 font-sans text-[11px] font-semibold tracking-[0.06em] text-white">
            独一
          </span>
          <span className="font-mono text-[13px] font-bold tracking-[0.22em] text-[var(--cer-ink)]">
            ONE
          </span>
        </div>

        {/* Mobile compact city readout (zero duplicate brand logo) */}
        <div className="flex lg:hidden items-center gap-2 font-sans text-[13px] font-medium text-[var(--cer-muted)]">
          <span>{shortCityLabel}</span>
        </div>

        <div className="flex items-center gap-2">
          {currentUser && (
            <button
              type="button"
              onClick={() => onSelectTab('chat')}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] px-2.5 py-1.5 font-mono text-[10px] font-semibold tracking-[0.12em] uppercase text-[var(--cer-ink)] transition-colors hover:border-[var(--cer-border-strong)] cursor-pointer whitespace-nowrap"
            >
              <MessageCircle className="h-3.5 w-3.5 text-[var(--cer-accent)]" />
              <span>{isEn ? 'COMM' : '通讯'}</span>
              {unreadCommCount > 0 && (
                <span className="ml-0.5 rounded-[3px] bg-[var(--cer-accent)] px-1 py-px text-[9px] text-white tabular-nums">
                  {unreadCommCount > 99 ? '99+' : unreadCommCount}
                </span>
              )}
            </button>
          )}

          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] px-3 py-1.5 font-mono text-[10px] font-semibold tracking-[0.18em] uppercase text-[var(--cer-ink)] transition-colors hover:border-[var(--cer-border-strong)] cursor-pointer whitespace-nowrap"
              aria-label={isDark ? 'Switch to Ceramic Light' : 'Switch to Obsidian Dark'}
            >
              {isDark ? (
                <>
                  <Moon className="h-3.5 w-3.5 text-[var(--cer-accent)]" />
                  <span>OBSIDIAN</span>
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5 text-[var(--cer-accent)]" />
                  <span>CERAMIC</span>
                </>
              )}
            </button>
          )}
        </div>
      </header>

      {/* 1. TWIN INSTRUMENT DIALS (CHRONO + ATMOS) */}
      <CeramicInstrumentDials lang={lang} geo={geo} onRequestGps={handleRequestGps} />

      {/* 2. 00 · DAILY AXIOM — ARABIC PROVERB BAR */}
      <section
        aria-label={isEn ? 'Daily Arabic Proverb' : '每日阿拉伯谚语'}
        className="ceramic-crosshair relative border border-[var(--cer-border)] bg-[var(--cer-surface)] px-5 py-4"
      >
        <span className="ceramic-crosshair-tl" aria-hidden="true">+</span>
        <span className="ceramic-crosshair-tr" aria-hidden="true">+</span>
        <span className="ceramic-crosshair-bl" aria-hidden="true">+</span>
        <span className="ceramic-crosshair-br" aria-hidden="true">+</span>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 font-mono text-[10px] tracking-[0.18em] uppercase">
              <span className="font-semibold text-[var(--cer-accent)]">00 · DAILY AXIOM</span>
              <span className="text-[var(--cer-muted)]">—</span>
              <span className="font-sans tracking-[0.04em] normal-case text-[var(--cer-muted)]">
                {isEn ? 'Arabic Proverb' : '阿拉伯谚语'}
              </span>
            </div>
            <p
              dir="rtl"
              lang="ar"
              className="text-right sm:text-left font-arabic text-[22px] sm:text-[26px] leading-[1.6] text-[var(--cer-ink)]"
              style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
            >
              {activeProverb.ar}
            </p>
            <p className="font-sans text-[13px] text-[var(--cer-muted)] leading-relaxed">
              {isEn ? activeProverb.en : activeProverb.zh}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <button
              type="button"
              onClick={() => setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[5px] border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] text-[var(--cer-muted)] transition-colors hover:border-[var(--cer-border-strong)] hover:text-[var(--cer-ink)] cursor-pointer"
              title={isEn ? 'Next proverb' : '换一句'}
              aria-label={isEn ? 'Next proverb' : '换一句'}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleSpeakProverb}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[5px] border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] text-[var(--cer-muted)] transition-colors hover:border-[var(--cer-border-strong)] hover:text-[var(--cer-ink)] cursor-pointer"
              title={isEn ? 'Listen in Arabic' : '朗读阿拉伯语'}
              aria-label={isEn ? 'Listen in Arabic' : '朗读阿拉伯语'}
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleCopyProverb}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[5px] border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] text-[var(--cer-muted)] transition-colors hover:border-[var(--cer-border-strong)] hover:text-[var(--cer-ink)] cursor-pointer"
              title={isEn ? 'Copy proverb' : '复制谚语'}
              aria-label={isEn ? 'Copy proverb' : '复制谚语'}
            >
              {copiedProverb ? <Check className="h-3.5 w-3.5 text-[var(--cer-accent)]" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </section>

      {/* 2.5. ONE 3.0 PERSONAL OS: UNIFIED SEARCH, ALARMS, TASKS, SCHEDULE, HISTORY & DIRECT RESEARCH/MEDIA PORTALS */}
      <PersonalOsPanel
        lang={lang}
        authenticated={Boolean(currentUser)}
        onSelectTab={onSelectTab}
        onOpenBook={onOpenBook}
      />

      {/* 3. YOUR SPACE · MODULES (2x2 PRECISION GRID) */}
      <section aria-label={isEn ? 'Your Space Modules' : '你的空间模块'} className="space-y-2.5">
        <div className="flex items-baseline justify-between gap-2 px-0.5">
          <div className="flex items-baseline gap-2">
            <h2 className="font-sans text-[14px] font-semibold text-[var(--cer-ink)]">
              {isEn ? 'Your Space' : '你的空间'}
            </h2>
            <span className="font-mono text-[10px] tracking-[0.18em] uppercase text-[var(--cer-muted)]">
              · MODULES
            </span>
          </div>
          <span className="font-mono text-[10px] tracking-[0.16em] uppercase tabular-nums text-[var(--cer-muted)]">
            04 UNITS
          </span>
        </div>

        <div className="ceramic-crosshair relative border border-[var(--cer-border)] bg-[var(--cer-surface)]">
          <span className="ceramic-crosshair-tl" aria-hidden="true">+</span>
          <span className="ceramic-crosshair-tr" aria-hidden="true">+</span>
          <span className="ceramic-crosshair-bl" aria-hidden="true">+</span>
          <span className="ceramic-crosshair-br" aria-hidden="true">+</span>

          <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 border-collapse">
            {moduleUnits.map((unit, idx) => {
              const Icon = unit.Icon;
              const borderClass =
                idx === 0
                  ? 'sm:border-r sm:border-b border-[var(--cer-border)]'
                  : idx === 1
                    ? 'sm:border-b border-[var(--cer-border)]'
                    : idx === 2
                      ? 'sm:border-r border-[var(--cer-border)]'
                      : '';
              return (
                <button
                  key={unit.tab}
                  type="button"
                  onClick={() => onSelectTab(unit.tab)}
                  className={`group flex flex-col justify-between text-left px-5 py-4.5 min-h-[108px] transition-colors hover:bg-[var(--cer-surface-elev)] cursor-pointer ${borderClass}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold tracking-[0.18em] uppercase text-[var(--cer-accent)]">
                      {unit.code}
                    </span>
                    <Icon className="h-4 w-4 text-[var(--cer-muted)] transition-colors group-hover:text-[var(--cer-ink)]" />
                  </div>
                  <div className="mt-2.5">
                    <div className="font-sans text-[16px] font-semibold tracking-tight text-[var(--cer-ink)]">
                      {unit.title}
                    </div>
                    <div className="mt-0.5 font-sans text-[12px] text-[var(--cer-muted)]">
                      {unit.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 001 / 002 Private ONE Browser Quick Bar */}
        {canUseBrowser && (
          <form
            onSubmit={handleBrowserSubmit}
            className="flex items-center gap-2.5 border border-[var(--cer-border)] bg-[var(--cer-surface)] px-4 py-2.5"
          >
            <Globe className="h-4 w-4 shrink-0 text-[var(--cer-accent)]" />
            <input
              type="text"
              value={browserQuery}
              onChange={(e) => setBrowserQuery(e.target.value)}
              placeholder={isEn ? 'ONE Browser · Enter URL or search…' : 'ONE 浏览器 · 输入网址或检索词…'}
              className="min-w-0 flex-1 bg-transparent font-sans text-[13px] text-[var(--cer-ink)] outline-none placeholder:text-[var(--cer-muted)]"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--cer-ink)] hover:border-[var(--cer-border-strong)] cursor-pointer whitespace-nowrap"
            >
              <Search className="h-3 w-3" />
              <span>GO</span>
            </button>
          </form>
        )}
      </section>

      {/* 4. TRI-ZONE WORKBENCH (LIVE TRANSLATE / ONE AI / FSRS) */}
      <section aria-label={isEn ? 'Tri-Zone Workbench' : '三区联动工作台'} className="space-y-2.5 pt-1">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="font-sans text-[13px] font-medium text-[var(--cer-muted)]">
            {isEn ? 'Tri-Zone Workbench' : '三区联动工作台'}
          </h2>
          <button
            type="button"
            onClick={() => onSelectTab('arabic-learning')}
            className="inline-flex items-center gap-0.5 font-sans text-[12px] font-medium text-[var(--cer-muted)] hover:text-[var(--cer-ink)] cursor-pointer"
          >
            <span>{isEn ? 'Today\u2019s Progress' : '今日进度'}</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {/* Card 1: Live Translate */}
          <div className="flex flex-col justify-between rounded-[12px] border border-[var(--cer-border)] bg-[var(--cer-surface)] p-5 min-h-[158px]">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[12px] font-medium text-[var(--cer-muted)]">
                  {isEn ? 'Live Translate' : '实时翻译'}
                </span>
                <span className="font-mono text-[10px] tracking-[0.12em] text-[var(--cer-muted)]">
                  {isEn ? 'STANDBY' : '待命'}
                </span>
              </div>
              <p className="font-sans text-[13px] leading-relaxed text-[var(--cer-ink)]">
                {isEn
                  ? 'Start live interpretation, capture words to flashcards, and route complex lines to ONE AI.'
                  : '开启同声传译，生词一键入词卡，难句直接转交 ONE AI 精讲。'}
              </p>
            </div>
            <div className="pt-4">
              <button
                type="button"
                onClick={() => onSelectTab('interpreter')}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] px-3.5 py-1.5 font-sans text-[12px] font-medium text-[var(--cer-ink)] transition-colors hover:border-[var(--cer-border-strong)] cursor-pointer whitespace-nowrap"
              >
                <Languages className="h-3.5 w-3.5 text-[var(--cer-muted)] shrink-0" />
                <span>{isEn ? 'Open Interpreter' : '进入同传'}</span>
              </button>
            </div>
          </div>

          {/* Card 2: ONE AI */}
          <div className="flex flex-col justify-between rounded-[12px] border border-[var(--cer-border)] bg-[var(--cer-surface)] p-5 min-h-[158px]">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[12px] font-medium tracking-[0.06em] text-[var(--cer-muted)]">
                  ONE AI
                </span>
                <span className="font-sans text-[11px] text-[var(--cer-muted)]">
                  {isEn ? 'Workspace' : '工作区'}
                </span>
              </div>
              <p className="font-sans text-[13px] leading-relaxed text-[var(--cer-ink)]">
                {isEn
                  ? 'High-density reasoning and multilingual analysis for deep reading and real-time study.'
                  : '开始高密度推理与语言精讲，支持多语解析、长文研读与实时伴学。'}
              </p>
            </div>
            <div className="pt-4">
              <button
                type="button"
                onClick={() => onSelectTab('aihub')}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] px-3.5 py-1.5 font-sans text-[12px] font-medium tracking-[0.01em] text-[var(--cer-ink)] transition-colors hover:border-[var(--cer-border-strong)] cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--cer-accent)] shrink-0" />
                <span>{isEn ? 'Open AI Center' : '进入 AI 中心'}</span>
              </button>
            </div>
          </div>

          {/* Card 3: Language Hub FSRS */}
          <div className="flex flex-col justify-between rounded-[12px] border border-[var(--cer-border)] bg-[var(--cer-surface)] p-5 min-h-[158px]">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[12px] font-medium text-[var(--cer-muted)]">
                  {isEn ? 'Language Hub' : '语言中心'}
                </span>
                <span className="font-mono text-[10px] font-semibold tracking-[0.14em] text-[var(--cer-muted)]">
                  FSRS
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { value: vocabStats.due, label: isEn ? 'Due' : '待复习' },
                  { value: vocabStats.today, label: isEn ? 'Today' : '今日' },
                  { value: vocabStats.mastered, label: isEn ? 'Mastered' : '掌握' },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-[8px] border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] px-2 py-2.5 text-center"
                  >
                    <div className="font-mono text-[16px] font-bold tabular-nums text-[var(--cer-ink)]">
                      {stat.value}
                    </div>
                    <div className="mt-0.5 font-sans text-[10px] text-[var(--cer-muted)]">
                      {stat.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="pt-3.5">
              <button
                type="button"
                onClick={() => onSelectTab('arabic-learning')}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-full border border-[var(--cer-border)] bg-[var(--cer-surface-elev)] px-3.5 py-1.5 font-sans text-[12px] font-medium text-[var(--cer-ink)] transition-colors hover:border-[var(--cer-border-strong)] cursor-pointer whitespace-nowrap"
              >
                <GraduationCap className="h-3.5 w-3.5 text-[var(--cer-muted)] shrink-0" />
                <span>{isEn ? 'Start Review' : '开始复习'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 5. CONTINUE READING + DAILY GOAL RING */}
      <section aria-label={isEn ? 'Continue Reading' : '继续阅读'} className="space-y-3 pt-1">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="font-serif text-[18px] font-semibold tracking-tight text-[var(--cer-ink)]">
            {isEn ? 'Continue Reading' : '继续阅读'}
          </h2>
          <button
            type="button"
            onClick={() => onSelectTab('library')}
            className="inline-flex items-center gap-0.5 font-sans text-[12px] font-medium text-[var(--cer-muted)] hover:text-[var(--cer-ink)] cursor-pointer"
          >
            <span>{isEn ? 'Open Library' : '打开图书馆'}</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {books.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
            {books.map((book, idx) => {
              const showImg = Boolean(book.coverUrl) && !brokenCovers[book.id];
              return (
                <button
                  key={book.id}
                  type="button"
                  onClick={() => (onOpenBook ? onOpenBook(book.id) : onSelectTab('library'))}
                  className="group flex flex-col text-left rounded-[10px] border border-[var(--cer-border)] bg-[var(--cer-surface)] overflow-hidden transition-colors hover:border-[var(--cer-border-strong)] cursor-pointer"
                >
                  <div className="relative aspect-[3/4] w-full bg-[var(--cer-surface-elev)] overflow-hidden flex items-center justify-center">
                    {showImg ? (
                      <img
                        src={book.coverUrl}
                        alt={book.title}
                        onError={() => setBrokenCovers((prev) => ({ ...prev, [book.id]: true }))}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col justify-between p-4 bg-gradient-to-br from-[#E6E1D7] to-[#D4CEC2] dark:from-[#222228] dark:to-[#17171B]">
                        <span className="font-mono text-[10px] tracking-[0.18em] text-[var(--cer-muted)]">
                          ONE · ARCHIVE
                        </span>
                        <div className="font-serif text-[15px] font-semibold leading-snug text-[var(--cer-ink)] line-clamp-3">
                          {book.title}
                        </div>
                        <span className="font-sans text-[11px] text-[var(--cer-muted)] truncate">
                          {book.author || (isEn ? 'Library Edition' : '馆藏精校版')}
                        </span>
                      </div>
                    )}
                    <span className="absolute top-2.5 left-2.5 rounded-[3px] bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.1em] text-white tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <div className="p-3 space-y-1">
                    <div className="font-sans text-[13px] font-semibold text-[var(--cer-ink)] truncate">
                      {book.title}
                    </div>
                    {book.author && (
                      <div className="font-sans text-[11px] text-[var(--cer-muted)] truncate">
                        {book.author}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onSelectTab('library')}
            className="w-full flex items-center justify-between gap-4 rounded-[12px] border border-[var(--cer-border)] bg-[var(--cer-surface)] px-5 py-4 text-left transition-colors hover:border-[var(--cer-border-strong)] cursor-pointer"
          >
            <div>
              <div className="font-sans text-[14px] font-semibold text-[var(--cer-ink)]">
                {isEn ? 'No active books on your desk yet' : '书架还没有正在读的书'}
              </div>
              <div className="mt-0.5 font-sans text-[12px] text-[var(--cer-muted)]">
                {isEn
                  ? 'Pick a volume from the Library to start today\u2019s reading session.'
                  : '前往图书馆挑一本藏书开始今日阅读。'}
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--cer-muted)]" />
          </button>
        )}

        {/* Daily Reading Goal Ring */}
        <div className="flex items-center gap-2.5 px-0.5 pt-1 text-[12px] text-[var(--cer-muted)]">
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 -rotate-90" aria-hidden="true">
            <circle
              cx="12"
              cy="12"
              r="9"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.18"
              strokeWidth="2.4"
            />
            <circle
              cx="12"
              cy="12"
              r="9"
              fill="none"
              stroke="var(--cer-accent)"
              strokeWidth="2.4"
              strokeDasharray={`${(goalPct / 100) * 56.55} 56.55`}
              strokeLinecap="round"
            />
          </svg>
          <span className="font-sans tabular-nums">
            {remainingMinutes > 0
              ? isEn
                ? `${remainingMinutes} min remaining to today\u2019s reading goal`
                : `距离今日阅读目标还有 ${remainingMinutes} 分钟`
              : isEn
                ? 'Daily reading goal achieved'
                : '今日阅读目标已达成'}
          </span>
        </div>
      </section>
    </div>
  );
};

export default OneHome;
