import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Cpu,
  Globe,
  GraduationCap,
  Languages,
  MapPin,
  MessageCircle,
  Moon,
  RefreshCw,
  Search,
  Send,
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
import type { UnifiedSearchResultItem } from '../../core/unifiedCore.ts';
import { apiUrl } from '../../apiBase.ts';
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

interface NeuralNodeDef {
  id: string;
  tab: string;
  label: string;
  sublabel: string;
  metric: string;
  Icon: React.ComponentType<{ className?: string }>;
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

function readContinueBooksFromStorage(): ContinueBookItem[] {
  try {
    const raw = window.localStorage.getItem('one_library_recent_books_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .slice(0, 4)
          .map((b: any) => ({
            id: String(b.id || ''),
            title: String(b.title || 'Untitled'),
            author: b.author ? String(b.author) : undefined,
            coverUrl: b.coverUrl ? String(b.coverUrl) : undefined,
            progressPct:
              typeof b.progressPct === 'number'
                ? Math.max(0, Math.min(100, Math.round(b.progressPct)))
                : undefined,
          }))
          .filter((b) => b.id);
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

function formatClockTime(date: Date, timeZone?: string): { hhmmss: string; dateStr: string } {
  try {
    const hhmmss = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: timeZone || undefined,
    }).format(date);
    const dateStr = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: timeZone || undefined,
    }).format(date);
    return { hhmmss, dateStr };
  } catch {
    return {
      hhmmss: date.toTimeString().slice(0, 8),
      dateStr: date.toISOString().slice(0, 10),
    };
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
  const isAr = lang === 'ar';
  const isDark = theme === 'dark';

  const [now, setNow] = useState<Date>(() => new Date());
  const [geo, setGeo] = useState<GeoSnapshot>(DEFAULT_GEO);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [proverbIdx, setProverbIdx] = useState<number>(
    () => Math.floor(Date.now() / (5 * 60 * 1000)) % HOME_PROVERBS.length,
  );
  const [copiedProverb, setCopiedProverb] = useState(false);
  const [vocabStats, setVocabStats] = useState<VocabSnapshot>({ due: 0, today: 0, mastered: 0 });
  const [books, setBooks] = useState<ContinueBookItem[]>(() => readContinueBooksFromStorage());
  const [brokenCovers, setBrokenCovers] = useState<Record<string, boolean>>({});
  const [browserQuery, setBrowserQuery] = useState('');
  const [readingMinutes] = useState<number>(() => readDailyMinutesFromStorage());

  // Unified Neural Command Axis state (Search + Direct ONE AI dispatch)
  const [commandInput, setCommandInput] = useState('');
  const [commandFocused, setCommandFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<UnifiedSearchResultItem[]>([]);
  const [searchElapsedMs, setSearchElapsedMs] = useState<number | null>(null);
  const [searching, setSearching] = useState(false);

  const audioSpeechRef = useRef<SpeechSynthesisUtterance | null>(null);
  const commandBoxRef = useRef<HTMLDivElement | null>(null);

  // Live 1-second neural clock
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Close command dropdown on outside click
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (commandBoxRef.current && !commandBoxRef.current.contains(e.target as Node)) {
        setCommandFocused(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  // Debounced cross-module live search for the Command Axis
  useEffect(() => {
    const q = commandInput.trim();
    if (!q) {
      setSearchResults([]);
      setSearchElapsedMs(null);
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
        const raw = Array.isArray(data?.results) ? data.results : [];
        setSearchResults(raw.filter((item: UnifiedSearchResultItem) => !RETIRED_TABS.has(item.module)));
        setSearchElapsedMs(typeof data?.elapsedMs === 'number' ? data.elapsedMs : null);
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
        // leave defaults gracefully
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  // Hydrate Continue Reading shelf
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
    return raw.split('·')[0].trim().slice(0, 12);
  }, [geo.locationName, isEn]);

  const clockReadout = useMemo(() => formatClockTime(now, geo.timezone), [now, geo.timezone]);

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
    if (RETIRED_TABS.has(hit.module) || hit.module === 'personal-os') {
      onSelectTab('globe');
      return;
    }
    onSelectTab(hit.module);
  };

  // Active neural topology nodes (Media Space and Research Studio permanently removed)
  const neuralNodes = useMemo<NeuralNodeDef[]>(() => {
    const list: NeuralNodeDef[] = [
      {
        id: 'aihub',
        tab: 'aihub',
        label: isEn ? 'ONE AI' : 'AI 中心',
        sublabel: isEn ? 'Reasoning · Synthesis · Code' : '统一推理 · 跨模态分析',
        metric: isEn ? 'ONE CORE' : '推理就绪',
        Icon: Cpu,
      },
      {
        id: 'interpreter',
        tab: 'interpreter',
        label: isEn ? 'Live Translate' : '实时翻译',
        sublabel: isEn ? 'Simultaneous · Classroom · Call' : '同声传译 · 课堂 · 通话',
        metric: isEn ? 'Audio Relay' : '声学链路',
        Icon: Languages,
      },
      {
        id: 'arabic-learning',
        tab: 'arabic-learning',
        label: isEn ? 'Language Hub' : '语言中心',
        sublabel: isEn ? 'FSRS Memory · Speaking Drills' : 'FSRS 复习 · 语境精练',
        metric: isEn ? `${vocabStats.due} due · ${vocabStats.mastered} mastered` : `${vocabStats.due} 待复习 · ${vocabStats.mastered} 已掌握`,
        Icon: GraduationCap,
      },
      {
        id: 'library',
        tab: 'library',
        label: isEn ? 'Library' : '图书馆',
        sublabel: isEn ? 'Archive · Reader · Notes' : '数字馆藏 · 沉浸阅读',
        metric: books.length > 0 ? (isEn ? `${books.length} recent` : `${books.length} 本在读`) : isEn ? 'Archive' : '数字书库',
        Icon: BookOpen,
      },
    ];

    if (currentUser) {
      list.push({
        id: 'chat',
        tab: 'chat',
        label: isEn ? 'Communications' : '通讯中心',
        sublabel: isEn ? 'Direct Messages · Encrypted Relay' : '私密消息 · 实时联络',
        metric: unreadCommCount > 0 ? (isEn ? `${unreadCommCount} unread` : `${unreadCommCount} 条未读`) : isEn ? 'Synced' : '实时同步',
        Icon: MessageCircle,
      });
    }

    if (canUseBrowser) {
      list.push({
        id: 'one-web',
        tab: 'one-web',
        label: isEn ? 'ONE Browser' : '浏览器',
        sublabel: isEn ? 'Direct Web Gateway' : '直连检索网关',
        metric: isEn ? 'Private' : '专属通道',
        Icon: Globe,
      });
    }

    return list;
  }, [isEn, vocabStats.due, vocabStats.mastered, books.length, currentUser, unreadCommCount, canUseBrowser]);

  const leftNodes = useMemo(() => neuralNodes.filter((_, i) => i % 2 === 0), [neuralNodes]);
  const rightNodes = useMemo(() => neuralNodes.filter((_, i) => i % 2 === 1), [neuralNodes]);
  const hoveredNode = useMemo(
    () => neuralNodes.find((n) => n.id === hoveredNodeId) || null,
    [neuralNodes, hoveredNodeId],
  );

  // Compute balanced Y coordinates for desktop SVG neural bus (viewBox 0 0 1000 320)
  const getNodeY = (index: number, count: number): number => {
    if (count <= 1) return 160;
    if (count === 2) return index === 0 ? 86 : 234;
    return index === 0 ? 56 : index === 1 ? 160 : 264;
  };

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
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="w-full max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8 pt-3 sm:pt-5 pb-12 space-y-5"
    >
      {/* TOP BAR: Minimal Neural Hub Identity + Theme & Comm */}
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="hidden lg:inline-flex h-6 w-6 items-center justify-center rounded-md border border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)]"
            aria-hidden="true"
          >
            <span className="h-2 w-2 rounded-full bg-[var(--nh-signal)]" />
          </span>
          <h1 className="text-[14px] font-semibold tracking-tight text-[var(--nh-ink)] truncate">
            {isEn ? 'ONE · Neural Command Core' : 'ONE · 神经中枢'}
          </h1>
          <span className="hidden sm:inline text-xs text-[var(--nh-ink-subtle)]">·</span>
          <span className="hidden sm:inline nh-mono text-[11px] text-[var(--nh-ink-muted)] truncate">
            {shortCityLabel} · {Math.round(geo.temperatureC)}°C
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {currentUser && (
            <button
              type="button"
              onClick={() => onSelectTab('chat')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] px-2.5 text-xs font-medium text-[var(--nh-ink)] transition-colors hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] cursor-pointer whitespace-nowrap"
            >
              <MessageCircle className="h-3.5 w-3.5 text-[var(--nh-signal)]" />
              <span>{isEn ? 'Comm' : '通讯'}</span>
              {unreadCommCount > 0 && (
                <span className="nh-mono text-[11px] font-semibold text-[var(--nh-signal)]">
                  {unreadCommCount > 99 ? '99+' : unreadCommCount}
                </span>
              )}
            </button>
          )}

          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] px-2.5 text-xs font-medium text-[var(--nh-ink-muted)] transition-colors hover:border-[var(--nh-border-strong)] hover:text-[var(--nh-ink)] cursor-pointer whitespace-nowrap"
              aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {isDark ? (
                <>
                  <Moon className="h-3.5 w-3.5 text-[var(--nh-signal)]" />
                  <span>{isEn ? 'Dark' : '深灰'}</span>
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5 text-[var(--nh-signal)]" />
                  <span>{isEn ? 'Light' : '冷白'}</span>
                </>
              )}
            </button>
          )}
        </div>
      </header>

      {/* 1. TOP UNIFIED NEURAL COMMAND & SEARCH AXIS */}
      <section aria-label={isEn ? 'Unified Command Axis' : '统一神经指令轴'} ref={commandBoxRef} className="relative">
        <form
          onSubmit={handleCommandSubmit}
          className="flex items-center gap-2 rounded-xl border border-[var(--nh-border-strong)] bg-[var(--nh-surface)] px-3.5 py-2 transition-colors focus-within:border-[var(--nh-signal)]"
        >
          <Search className="h-4 w-4 shrink-0 text-[var(--nh-signal)]" />
          <input
            type="text"
            value={commandInput}
            onFocus={() => setCommandFocused(true)}
            onChange={(e) => setCommandInput(e.target.value)}
            placeholder={
              isEn
                ? 'Issue an instruction to ONE AI, or search books, tasks, and messages…'
                : '输入指令直达 ONE AI，或跨模块检索书库、任务与消息…'
            }
            className="min-w-0 flex-1 bg-transparent py-1 text-[14px] text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] focus:outline-none"
          />

          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('one-open-command-palette'))}
            className="hidden sm:inline-flex h-7 items-center rounded-md border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] px-2 nh-mono text-[10.5px] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
            title={isEn ? 'Command Palette (Cmd/Ctrl+K)' : '打开命令面板 (⌘K)'}
          >
            ⌘K
          </button>

          <button
            type="submit"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--nh-signal)] px-3 text-xs font-medium text-white transition-colors hover:bg-[var(--nh-signal-strong)] cursor-pointer whitespace-nowrap"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{isEn ? 'Dispatch' : '下发指令'}</span>
          </button>
        </form>

        {/* Live Search + Direct AI Dispatch Dropdown */}
        {commandFocused && commandInput.trim() && (
          <div className="absolute inset-x-0 top-[54px] z-30 rounded-xl border border-[var(--nh-border-strong)] bg-[var(--nh-surface)] p-2 shadow-lg space-y-1">
            <button
              type="button"
              onClick={() => dispatchPromptToAi(commandInput)}
              className="flex w-full items-center justify-between gap-2 rounded-lg bg-[var(--nh-signal-soft)] px-3 py-2 text-left text-xs text-[var(--nh-signal)] hover:opacity-90 cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0 font-medium">
                <Cpu className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {isEn ? `Send to ONE AI: "${commandInput.trim()}"` : `发送给 ONE AI 处理：「${commandInput.trim()}」`}
                </span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" />
            </button>

            <div className="flex items-center justify-between px-3 pt-1.5 pb-1 text-[11px] text-[var(--nh-ink-muted)]">
              <span>
                {searching
                  ? isEn
                    ? 'Searching workspace…'
                    : '正在检索全站索引…'
                  : isEn
                    ? `${searchResults.length} workspace matches`
                    : `${searchResults.length} 条全站索引命中`}
              </span>
              {searchElapsedMs !== null && <span className="nh-mono">{searchElapsedMs}ms</span>}
            </div>

            {searchResults.length > 0 && (
              <div className="divide-y divide-[var(--nh-border)]">
                {searchResults.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    onClick={() => handleSelectSearchHit(hit)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--nh-surface-muted)] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--nh-ink)] truncate">{hit.title}</div>
                      {(hit.subtitle || hit.snippet) && (
                        <div className="text-[11px] text-[var(--nh-ink-muted)] truncate">
                          {hit.subtitle || hit.snippet}
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 nh-mono text-[10.5px] text-[var(--nh-signal)]">{hit.type}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. CENTRAL NEURAL TOPOLOGY STAGE */}
      <section
        aria-label={isEn ? 'Neural Node Topology' : '中枢节点拓扑'}
        className="nh-grid-surface relative overflow-hidden rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 sm:p-6"
      >
        {/* Desktop Interactive SVG Neural Bus (behind the 3-column grid) */}
        <svg
          viewBox="0 0 1000 320"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="pointer-events-none hidden lg:block absolute inset-0 h-full w-full"
        >
          {leftNodes.map((node, idx) => {
            const y = getNodeY(idx, leftNodes.length);
            const active = hoveredNodeId === node.id;
            const d = `M 318 ${y} C 382 ${y}, 396 160, 444 160`;
            return (
              <g key={node.id}>
                <path
                  d={d}
                  fill="none"
                  stroke={active ? 'var(--nh-signal)' : 'var(--nh-border-strong)'}
                  strokeWidth={active ? 1.8 : 1}
                  strokeOpacity={active ? 0.95 : 0.7}
                  className={active ? 'nh-signal-line-active' : undefined}
                />
                <circle
                  cx={318}
                  cy={y}
                  r={active ? 3.5 : 2.5}
                  fill={active ? 'var(--nh-signal)' : 'var(--nh-border-strong)'}
                />
                <circle
                  cx={444}
                  cy={160}
                  r={active ? 3.5 : 2}
                  fill={active ? 'var(--nh-signal)' : 'var(--nh-border-strong)'}
                />
              </g>
            );
          })}

          {rightNodes.map((node, idx) => {
            const y = getNodeY(idx, rightNodes.length);
            const active = hoveredNodeId === node.id;
            const d = `M 682 ${y} C 618 ${y}, 604 160, 556 160`;
            return (
              <g key={node.id}>
                <path
                  d={d}
                  fill="none"
                  stroke={active ? 'var(--nh-signal)' : 'var(--nh-border-strong)'}
                  strokeWidth={active ? 1.8 : 1}
                  strokeOpacity={active ? 0.95 : 0.7}
                  className={active ? 'nh-signal-line-active' : undefined}
                />
                <circle
                  cx={682}
                  cy={y}
                  r={active ? 3.5 : 2.5}
                  fill={active ? 'var(--nh-signal)' : 'var(--nh-border-strong)'}
                />
                <circle
                  cx={556}
                  cy={160}
                  r={active ? 3.5 : 2}
                  fill={active ? 'var(--nh-signal)' : 'var(--nh-border-strong)'}
                />
              </g>
            );
          })}
        </svg>

        {/* Responsive Topology Grid: Mobile Core Top + Node Grid | Desktop Left-Core-Right */}
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_248px_minmax(0,1fr)] items-center gap-4 lg:gap-6 lg:min-h-[272px]">
          {/* Left Column Nodes (Desktop) */}
          <div className="order-2 lg:order-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
            {leftNodes.map((node) => {
              const Icon = node.Icon;
              const isActive = hoveredNodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => onSelectTab(node.tab)}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId((cur) => (cur === node.id ? null : cur))}
                  onFocus={() => setHoveredNodeId(node.id)}
                  onBlur={() => setHoveredNodeId((cur) => (cur === node.id ? null : cur))}
                  className={`group flex items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-left transition-colors cursor-pointer ${
                    isActive
                      ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)]'
                      : 'border-[var(--nh-border)] bg-[var(--nh-surface)] hover:border-[var(--nh-signal-border)]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                        isActive
                          ? 'border-[var(--nh-signal-border)] bg-[var(--nh-surface)] text-[var(--nh-signal)]'
                          : 'border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)] group-hover:text-[var(--nh-signal)]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold tracking-tight text-[var(--nh-ink)] truncate">
                        {node.label}
                      </div>
                      <div className="text-[11.5px] text-[var(--nh-ink-muted)] truncate">
                        {node.sublabel}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="nh-mono text-[11px] font-medium text-[var(--nh-signal)]">
                      {node.metric}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Central Neural Core Hub */}
          <div className="order-1 lg:order-2 flex flex-col items-center justify-center">
            <div className="w-full max-w-[248px] rounded-xl border border-[var(--nh-border-strong)] bg-[var(--nh-surface)] px-5 py-5 text-center space-y-2.5">
              <div className="nh-mono text-[10.5px] font-medium tracking-[0.14em] uppercase text-[var(--nh-signal)]">
                {hoveredNode ? hoveredNode.label : 'ONE CORE'}
              </div>

              <div className="nh-mono text-[30px] font-semibold tracking-tight text-[var(--nh-ink)] leading-none">
                {clockReadout.hhmmss}
              </div>

              <div className="nh-mono text-[11px] text-[var(--nh-ink-muted)]">
                {clockReadout.dateStr}
              </div>

              <div className="pt-1 border-t border-[var(--nh-border)] flex items-center justify-center gap-2 text-[11.5px] text-[var(--nh-ink-muted)]">
                <button
                  type="button"
                  onClick={handleRequestGps}
                  disabled={geo.gpsPending}
                  className="inline-flex items-center gap-1 hover:text-[var(--nh-signal)] transition-colors cursor-pointer disabled:opacity-50"
                  title={isEn ? 'Calibrate local weather' : '校准当前位置与气象'}
                >
                  <MapPin className="h-3 w-3 text-[var(--nh-signal)]" />
                  <span>{shortCityLabel}</span>
                </button>
                <span className="text-[var(--nh-ink-subtle)]">·</span>
                <span className="nh-mono text-[var(--nh-ink)] font-medium">
                  {Math.round(geo.temperatureC)}°C
                </span>
                <span className="text-[var(--nh-ink-subtle)]">·</span>
                <span>{isEn ? geo.conditionEn : geo.conditionZh}</span>
              </div>

              <div className="text-[11px] text-[var(--nh-ink-subtle)] truncate">
                {hoveredNode
                  ? hoveredNode.sublabel
                  : isEn
                    ? `${neuralNodes.length} active neural channels`
                    : `${neuralNodes.length} 个功能节点已连接`}
              </div>
            </div>
          </div>

          {/* Right Column Nodes (Desktop) */}
          <div className="order-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
            {rightNodes.map((node) => {
              const Icon = node.Icon;
              const isActive = hoveredNodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => onSelectTab(node.tab)}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId((cur) => (cur === node.id ? null : cur))}
                  onFocus={() => setHoveredNodeId(node.id)}
                  onBlur={() => setHoveredNodeId((cur) => (cur === node.id ? null : cur))}
                  className={`group flex items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-left transition-colors cursor-pointer ${
                    isActive
                      ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)]'
                      : 'border-[var(--nh-border)] bg-[var(--nh-surface)] hover:border-[var(--nh-signal-border)]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                        isActive
                          ? 'border-[var(--nh-signal-border)] bg-[var(--nh-surface)] text-[var(--nh-signal)]'
                          : 'border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)] group-hover:text-[var(--nh-signal)]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold tracking-tight text-[var(--nh-ink)] truncate">
                        {node.label}
                      </div>
                      <div className="text-[11.5px] text-[var(--nh-ink-muted)] truncate">
                        {node.sublabel}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="nh-mono text-[11px] font-medium text-[var(--nh-signal)]">
                      {node.metric}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 001 / 002 Private ONE Browser Direct Bar */}
      {canUseBrowser && (
        <form
          onSubmit={handleBrowserSubmit}
          className="flex items-center gap-2.5 rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] px-4 py-2.5 focus-within:border-[var(--nh-signal)] transition-colors"
        >
          <Globe className="h-4 w-4 shrink-0 text-[var(--nh-signal)]" />
          <input
            type="text"
            value={browserQuery}
            onChange={(e) => setBrowserQuery(e.target.value)}
            placeholder={isEn ? 'ONE Browser · Enter URL or search query…' : 'ONE 浏览器 · 输入网址或直连检索词…'}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--nh-ink)] outline-none placeholder:text-[var(--nh-ink-subtle)]"
          />
          <button
            type="submit"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] px-2.5 nh-mono text-[10.5px] font-medium text-[var(--nh-ink)] hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] cursor-pointer whitespace-nowrap"
          >
            <span>GO</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        </form>
      )}

      {/* 3. DAILY ARABIC AXIOM STRIP */}
      <section
        aria-label={isEn ? 'Daily Arabic Proverb' : '每日阿拉伯谚语'}
        className="nh-panel px-5 py-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="text-[11px] font-medium text-[var(--nh-ink-muted)]">
              {isEn ? 'Daily Arabic Axiom' : '每日阿拉伯谚语'}
            </div>
            <p
              dir="rtl"
              lang="ar"
              className="text-right sm:text-left font-arabic text-[21px] sm:text-[24px] leading-[1.6] text-[var(--nh-ink)]"
              style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
            >
              {activeProverb.ar}
            </p>
            <p className="text-[13px] text-[var(--nh-ink-muted)] leading-relaxed">
              {isEn ? activeProverb.en : activeProverb.zh}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
            <button
              type="button"
              onClick={() => setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)] transition-colors hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] cursor-pointer"
              title={isEn ? 'Next proverb' : '换一句'}
              aria-label={isEn ? 'Next proverb' : '换一句'}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleSpeakProverb}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)] transition-colors hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] cursor-pointer"
              title={isEn ? 'Listen in Arabic' : '朗读阿拉伯语'}
              aria-label={isEn ? 'Listen in Arabic' : '朗读阿拉伯语'}
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleCopyProverb}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)] transition-colors hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] cursor-pointer"
              title={isEn ? 'Copy proverb' : '复制谚语'}
              aria-label={isEn ? 'Copy proverb' : '复制谚语'}
            >
              {copiedProverb ? <Check className="h-3.5 w-3.5 text-[var(--nh-signal)]" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </section>

      {/* 4. PERSONAL OS WORKBENCH (Tasks, Alarms, Schedule, History — Unified Search handled by Top Command Axis) */}
      <PersonalOsPanel
        lang={lang}
        authenticated={Boolean(currentUser)}
        onSelectTab={onSelectTab}
        onOpenBook={onOpenBook}
        hideSearchBar
      />

      {/* 5. CONTINUE READING SHELF + DAILY GOAL */}
      <section aria-label={isEn ? 'Continue Reading' : '继续阅读'} className="space-y-3 pt-1">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-[14px] font-semibold tracking-tight text-[var(--nh-ink)]">
            {isEn ? 'Continue Reading' : '继续阅读'}
          </h2>
          <button
            type="button"
            onClick={() => onSelectTab('library')}
            className="inline-flex items-center gap-0.5 text-xs font-medium text-[var(--nh-ink-muted)] hover:text-[var(--nh-signal)] cursor-pointer"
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
                  className="group flex flex-col text-left rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] overflow-hidden transition-colors hover:border-[var(--nh-signal-border)] cursor-pointer"
                >
                  <div className="relative aspect-[3/4] w-full bg-[var(--nh-surface-muted)] overflow-hidden flex items-center justify-center">
                    {showImg ? (
                      <img
                        src={book.coverUrl}
                        alt={book.title}
                        onError={() => setBrokenCovers((prev) => ({ ...prev, [book.id]: true }))}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col justify-between p-4 bg-[var(--nh-surface-subtle)]">
                        <span className="nh-mono text-[10px] tracking-[0.14em] text-[var(--nh-ink-subtle)]">
                          LIBRARY
                        </span>
                        <div className="text-[14px] font-semibold leading-snug text-[var(--nh-ink)] line-clamp-3">
                          {book.title}
                        </div>
                        <span className="text-[11px] text-[var(--nh-ink-muted)] truncate">
                          {book.author || (isEn ? 'Library Edition' : '数字馆藏')}
                        </span>
                      </div>
                    )}
                    <span className="absolute top-2.5 left-2.5 rounded bg-[var(--nh-ink)]/80 px-1.5 py-0.5 nh-mono text-[10px] font-semibold text-white">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <div className="p-3 space-y-1">
                    <div className="text-[13px] font-semibold text-[var(--nh-ink)] truncate">
                      {book.title}
                    </div>
                    {book.author && (
                      <div className="text-[11px] text-[var(--nh-ink-muted)] truncate">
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
            className="w-full flex items-center justify-between gap-4 rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] px-5 py-4 text-left transition-colors hover:border-[var(--nh-signal-border)] cursor-pointer"
          >
            <div>
              <div className="text-[13.5px] font-semibold text-[var(--nh-ink)]">
                {isEn ? 'No active books on your desk yet' : '书架还没有正在读的书'}
              </div>
              <div className="mt-0.5 text-xs text-[var(--nh-ink-muted)]">
                {isEn
                  ? 'Pick a volume from the Library to start today\u2019s reading session.'
                  : '前往图书馆挑一本藏书开始今日阅读。'}
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--nh-ink-muted)]" />
          </button>
        )}

        {/* Daily Reading Goal Strip */}
        <div className="flex items-center gap-2.5 px-0.5 pt-1 text-[12px] text-[var(--nh-ink-muted)]">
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
              stroke="var(--nh-signal)"
              strokeWidth="2.4"
              strokeDasharray={`${(goalPct / 100) * 56.55} 56.55`}
              strokeLinecap="round"
            />
          </svg>
          <span className="nh-mono text-xs">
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
