import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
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
  Monitor,
  RefreshCw,
  Search,
  Square,
  Sun,
  Volume2,
  Wind,
  X,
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
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  onClick: () => void;
};

const LiveHomeClock: React.FC<{ lang: Language; timezone: string }> = React.memo(({ lang, timezone }) => {
  const [now, setNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const clock = useMemo(() => formatClockParts(now, lang, timezone), [now, lang, timezone]);
  return (
    <>
      <div className="flex items-baseline justify-center gap-1.5 sm:gap-2">
        <time
          dateTime={now.toISOString()}
          className="atelier-serif atelier-clock-numerals text-[clamp(3.35rem,11vw,5.05rem)] [@media(max-height:790px)]:text-[clamp(2.9rem,8.5vw,4.15rem)] font-normal leading-[0.98] tracking-[0.02em] text-[var(--ink-primary)]"
        >
          {clock.hhmm}
        </time>
        <span className="atelier-mono text-[clamp(0.95rem,2vw,1.2rem)] font-normal text-[var(--ink-archive)] tabular-nums">
          :{clock.seconds}
        </span>
      </div>

      <p className="mt-2 [@media(max-height:790px)]:mt-1.5 atelier-serif-zh text-[14px] sm:text-[15px] tracking-[0.05em] text-[var(--ink-stone)]">
        {clock.dateLine}
      </p>
    </>
  );
});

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
  const [isMobileWidth, setIsMobileWidth] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobileWidth(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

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

      // Site-wide natural-language intent dispatch: speak or type what you want, hidden tools execute directly
      if (trimmed.length <= 32) {
        if (/^(帮我|我要|打开|进入|去)?(实时翻译|同声传译|双语翻译|中阿互译|阿中互译|中英互译|英中互译)/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('interpreter');
          if (/中阿/.test(trimmed)) {
            window.setTimeout(() => window.dispatchEvent(new CustomEvent('one-interpreter-command', { detail: { sourceLang: 'zh', targetLang: 'ar' } })), 180);
          } else if (/阿中/.test(trimmed)) {
            window.setTimeout(() => window.dispatchEvent(new CustomEvent('one-interpreter-command', { detail: { sourceLang: 'ar', targetLang: 'zh' } })), 180);
          } else if (/中英/.test(trimmed)) {
            window.setTimeout(() => window.dispatchEvent(new CustomEvent('one-interpreter-command', { detail: { sourceLang: 'zh', targetLang: 'en' } })), 180);
          } else if (/英中/.test(trimmed)) {
            window.setTimeout(() => window.dispatchEvent(new CustomEvent('one-interpreter-command', { detail: { sourceLang: 'en', targetLang: 'zh' } })), 180);
          }
          return;
        }
        if (/^(帮我|我要|打开|进入|去)?(复习单词|记忆卡片|背单词|权威词典|查词典|模拟考试|词根变位|语言基础|学英语|多语课程|语言中心|学阿语)/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('arabic-learning');
          const tab =
            /复习|记忆卡|背单词/.test(trimmed)
              ? 'flashcards'
              : /词典/.test(trimmed)
                ? 'dictionary'
                : /考试/.test(trimmed)
                  ? 'exam'
                  : /词根/.test(trimmed)
                    ? 'roots_plan'
                    : /基础/.test(trimmed)
                      ? 'basics'
                      : /英语/.test(trimmed)
                        ? 'english_engine'
                        : /多语|课程/.test(trimmed)
                          ? 'duolingo_platform'
                          : 'arabic_live';
          window.setTimeout(() => window.dispatchEvent(new CustomEvent('one:language-intent', { detail: { tab } })), 200);
          return;
        }
        if (/^(帮我|我要|打开|进入|去)?(图书馆|数字图书馆|书架|看书)$/.test(trimmed)) {
          setCommandInput('');
          setCommandFocused(false);
          onSelectTab('library');
          return;
        }
        if (/^(帮我|我要|打开|进入|去)?(控机台|控制台|连接我的mac|连接mac)$/i.test(trimmed)) {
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

      // Operator-Class One-Sentence Direct Computer Control right from the Homepage Bar!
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
        label: isAr ? 'الذكاء' : isEn ? 'AI Center' : 'AI 中心',
        subtitle: isEn ? 'Reasoning, code & drawing' : '对话、代码与绘图',
        icon: Cpu,
        onClick: () => onSelectTab('aihub'),
      },
      {
        id: 'interpreter',
        label: isAr ? 'الترجمة الفورية' : isEn ? 'Live Translate' : '实时翻译',
        subtitle: isEn ? 'Real-time bilingual speech' : '双语同声传译',
        icon: Languages,
        onClick: () => onSelectTab('interpreter'),
      },
      {
        id: 'language',
        label: isAr ? 'مركز اللغات' : isEn ? 'Language Center' : '语言中心',
        subtitle: isEn ? 'Arabic study & review' : '阿语学习与词库复习',
        icon: GraduationCap,
        badge: dueVocabCount > 0 ? dueVocabCount : undefined,
        onClick: () => onSelectTab('arabic-learning'),
      },
      {
        id: 'library',
        label: isAr ? 'المكتبة' : isEn ? 'Library' : '数字图书馆',
        subtitle: isEn ? 'Bookshelf & reader' : '书架与阅读器',
        icon: BookOpen,
        onClick: () => onSelectTab('library'),
      },
      {
        id: 'console',
        label: isAr ? 'لوحة التحكم' : isEn ? 'Mac Console' : '控机台',
        subtitle: isEn ? 'Connect Mac · 1-line control' : '连接我的 Mac · 一句话控机',
        icon: Monitor,
        onClick: () => onSelectTab('console'),
      },
    ];

    if (currentUser) {
      items.push({
        id: 'chat',
        label: isAr ? 'التواصل' : isEn ? 'Messages' : '通讯中心',
        subtitle: isEn ? 'Messages & calls' : '消息与音视频通话',
        icon: MessageCircle,
        badge: unreadCommCount > 0 ? unreadCommCount : undefined,
        onClick: () => onSelectTab('chat'),
      });
    }

    items.push({
      id: 'schedule',
      label: isAr ? 'الجدول' : isEn ? 'Schedule' : '个人日程',
      subtitle: isEn ? 'Tasks & calendar' : '待办与日程',
      icon: CalendarCheck2,
      onClick: () => window.dispatchEvent(new Event('one:open-personal-os')),
    });

    if (canUseBrowser) {
      items.push({
        id: 'browser',
        label: isAr ? 'المتصفح' : isEn ? 'Browser' : '浏览器',
        subtitle: isEn ? 'Focused web reading' : '纯净站内浏览',
        icon: Globe2,
        onClick: () => onSelectTab('one-web'),
      });
    }

    return items;
  }, [canUseBrowser, currentUser, dueVocabCount, isAr, isEn, onSelectTab, unreadCommCount]);

  const gridColsClass =
    indexApps.length === 7
      ? 'grid grid-cols-2 sm:grid-cols-12 gap-px bg-[var(--hairline)] border border-[var(--hairline)] rounded-[12px] overflow-hidden'
      : 'grid grid-cols-2 sm:grid-cols-6 gap-px bg-[var(--hairline)] border border-[var(--hairline)] rounded-[12px] overflow-hidden';

  const getCellSpanClass = (idx: number, total: number): string => {
    const mobileSpan = total % 2 === 1 && idx === 0 ? 'col-span-2' : 'col-span-1';
    if (total === 5) return `${mobileSpan} ${idx < 2 ? 'sm:col-span-3' : 'sm:col-span-2'}`;
    if (total === 6) return `${mobileSpan} sm:col-span-2`;
    if (total === 7) return `${mobileSpan} ${idx < 3 ? 'sm:col-span-4' : 'sm:col-span-3'}`;
    return `${mobileSpan} sm:col-span-2`;
  };

  const promptPlaceholder = isAr
    ? isMobileWidth
      ? 'اسأل ONE أو ابحث…'
      : 'اسأل ONE أو ابحث في الكتب والمفردات…'
    : isEn
      ? isMobileWidth
        ? 'Ask ONE or search…'
        : 'Ask ONE, or search books, vocabulary & tasks…'
      : isMobileWidth
        ? '向 ONE 提问或搜索…'
        : '向 ONE 提问，或检索书库、词卡与日程…';

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative flex min-h-[100dvh] w-full flex-col justify-between bg-transparent text-[var(--ink-primary)] pt-[calc(var(--one-topbar-h,54px)+var(--one-safe-top,0px))] pb-[104px] sm:pb-[110px] [@media(max-height:790px)]:pb-[92px]"
    >
      {/* Main Centered Editorial Workspace */}
      <div className="mx-auto flex w-full max-w-[740px] flex-1 flex-col items-center justify-center px-4 sm:px-8 pt-4 sm:pt-6 pb-3 [@media(max-height:790px)]:pt-2 [@media(max-height:790px)]:pb-2">
        {/* 1. Optical Clock, Date & Live Weather Masthead */}
        <section
          aria-label={isEn ? 'Current Time and Weather' : '当前时间与天气'}
          className="flex flex-col items-center text-center select-none"
        >
          <LiveHomeClock lang={lang} timezone={geo.timezone} />

          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--ink-stone)]">
            <span className="inline-flex items-center gap-1.5 text-[var(--ink-primary)]">
              <WeatherIcon className="h-3.5 w-3.5 stroke-[1.5] shrink-0 text-[var(--ink-stone)]" />
              <span className="atelier-mono tabular-nums tracking-[0.02em]">{Math.round(geo.temperatureC)}°C</span>
              <span>{isEn ? geo.conditionEn : geo.conditionZh}</span>
            </span>

            <span aria-hidden="true" className="text-[var(--hairline-strong)]">·</span>

            <span className="tabular-nums text-[12px] text-[var(--ink-stone)]/85">
              {isEn ? `Humidity ${Math.round(geo.humidityPct)}%` : `湿度 ${Math.round(geo.humidityPct)}%`}
            </span>

            <span aria-hidden="true" className="text-[var(--hairline-strong)]">·</span>

            <button
              type="button"
              onClick={handleRequestGps}
              disabled={geo.gpsPending}
              title={isEn ? 'Update weather using current GPS location' : '点击校准当前城市与实时天气'}
              className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[12px] text-[var(--ink-stone)] hover:bg-[#141413]/[0.04] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-55"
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

        {/* 2. Tactile Cotton-Paper Prompt & Unified Search Bar */}
        <section
          aria-label={isEn ? 'Ask ONE AI or Search' : 'AI 对话与全站搜索'}
          ref={commandBoxRef}
          className="relative mt-6 sm:mt-7 [@media(max-height:790px)]:mt-4 w-full max-w-[600px]"
        >
          <form
            onSubmit={handleCommandSubmit}
            className="flex items-center gap-2 sm:gap-2.5 rounded-[10px] border border-[var(--hairline-strong)] bg-[#FAF9F5]/95 pl-3.5 pr-1.5 py-1.5 shadow-[0_1px_2px_rgba(20,20,19,0.03)] focus-within:border-[var(--ink-primary)] focus-within:bg-[#FCFBF8] transition-all"
          >
            <Search className="h-4 w-4 shrink-0 stroke-[1.5] text-[var(--ink-archive)]" aria-hidden="true" />
            <input
              ref={commandInputRef}
              type="text"
              value={commandInput}
              onFocus={() => setCommandFocused(true)}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder={promptPlaceholder}
              className="min-w-0 flex-1 bg-transparent py-1.5 text-[14.5px] sm:text-[15px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex h-9 items-center gap-1.5 rounded-[7px] bg-[var(--ink-primary)] px-3.5 sm:px-4 text-[13px] font-normal tracking-[0.03em] text-[var(--bg-paper)] hover:bg-[#2A2926] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>{isEn ? 'Ask' : '发问'}</span>
              <ArrowRight className="h-3.5 w-3.5 stroke-[1.6]" />
            </button>
          </form>

          {computerRun && (
            <div className="mt-2.5 flex items-center justify-between gap-2.5 rounded-[9px] border border-[var(--hairline-strong)] bg-[#FAF9F5]/95 px-3.5 py-2.5 text-[12.5px] shadow-[0_2px_10px_rgba(20,20,19,0.04)]">
              <div className="flex min-w-0 items-center gap-2">
                {computerRun.running ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--ink-primary)]" />
                ) : (
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      computerRun.ok ? 'bg-emerald-600' : 'bg-[var(--accent-vermilion)]'
                    }`}
                  />
                )}
                <span className="truncate text-[var(--ink-primary)]">{computerRun.status}</span>
              </div>
              {computerRun.running ? (
                <button
                  type="button"
                  onClick={() => computerAbortRef.current?.abort()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-[5px] border border-[var(--hairline-strong)] px-2 py-0.5 text-[11px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>{isEn ? 'Stop' : '停止'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setComputerRun(null)}
                  aria-label={isEn ? 'Dismiss' : '关闭'}
                  className="shrink-0 rounded-[5px] p-1 text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {commandFocused && commandInput.trim() && (
            <div className="absolute inset-x-0 top-[56px] z-40 rounded-[10px] border border-[var(--hairline-strong)] bg-[#FAF9F5] p-1.5 shadow-[0_14px_36px_rgba(20,20,19,0.1)] space-y-1">
              <button
                type="button"
                onClick={() => dispatchPromptToAi(commandInput)}
                className="flex w-full items-center justify-between gap-2 rounded-[7px] px-3 py-2.5 text-left text-[13px] text-[var(--ink-primary)] bg-[#141413]/[0.045] hover:bg-[#141413]/[0.08] transition cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0 font-medium">
                  {isComputerControlCommand(commandInput) ? (
                    <Monitor className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
                  ) : (
                    <Cpu className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
                  )}
                  <span className="truncate">
                    {isComputerControlCommand(commandInput)
                      ? isEn
                        ? `Control Mac directly: "${commandInput.trim()}"`
                        : `一句话直接操控电脑：「${commandInput.trim()}」`
                      : isEn
                        ? `Ask ONE: "${commandInput.trim()}"`
                        : `发送给 ONE：「${commandInput.trim()}」`}
                  </span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
              </button>

              {searching ? (
                <div className="flex items-center gap-2 px-3 py-2 text-xs text-[var(--ink-archive)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{isEn ? 'Searching workspace…' : '正在检索站内内容…'}</span>
                </div>
              ) : searchResults.length > 0 ? (
                <div className="divide-y divide-[var(--hairline)] pt-0.5">
                  {searchResults.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => handleSelectSearchHit(hit)}
                      className="flex w-full items-center justify-between gap-2 rounded-[6px] px-3 py-2 text-left text-[13px] hover:bg-[#141413]/[0.035] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--ink-primary)] truncate">{hit.title}</div>
                        {(hit.subtitle || hit.snippet) && (
                          <div className="text-[11.5px] text-[var(--ink-stone)] truncate">
                            {hit.subtitle || hit.snippet}
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 atelier-mono text-[10px] uppercase tracking-[0.04em] text-[var(--ink-archive)]">
                        {hit.type}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </section>

        {/* 3. Balanced Flush Workspace Grid (zero orphan holes across 5, 6, or 7 modules) */}
        <nav
          aria-label={isEn ? 'Workspace Applications' : '功能模块'}
          className="mt-6 sm:mt-7 [@media(max-height:790px)]:mt-4 w-full max-w-[680px]"
        >
          <div className={gridColsClass}>
            {indexApps.map((app, idx) => {
              const Icon = app.icon;
              const isMobileLead = indexApps.length % 2 === 1 && idx === 0;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={app.onClick}
                  className={`${getCellSpanClass(idx, indexApps.length)} group relative flex ${
                    isMobileLead
                      ? 'flex-row items-center justify-between gap-3 sm:flex-col sm:items-stretch sm:justify-between'
                      : 'flex-col justify-between gap-3 [@media(max-height:790px)]:gap-2'
                  } bg-[#FAF9F5]/95 hover:bg-[#EFECE3]/85 active:bg-[#E9E5DA] px-4 py-3.5 sm:px-5 sm:py-4 [@media(max-height:790px)]:py-3 text-left transition-colors duration-150 cursor-pointer focus-visible:outline-none`}
                >
                  {isMobileLead ? (
                    <>
                      <div className="flex items-center gap-3 sm:w-full sm:items-center sm:justify-between min-w-0">
                        <span className="flex h-9 w-9 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--hairline)] bg-[#F4F3EE]/80 text-[var(--ink-stone)] group-hover:border-[var(--hairline-strong)] group-hover:text-[var(--ink-primary)] transition-colors">
                          <Icon className="h-[17px] w-[17px] stroke-[1.5]" />
                        </span>
                        <div className="min-w-0 sm:hidden">
                          <div className="atelier-serif-zh text-[15px] font-medium text-[var(--ink-primary)] tracking-[0.015em]">
                            {app.label}
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-[var(--ink-stone)]/80 line-clamp-1">
                            {app.subtitle}
                          </div>
                        </div>
                        <div className="hidden sm:flex items-center gap-2">
                          {typeof app.badge === 'number' && app.badge > 0 && (
                            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--accent-vermilion)]/10 px-1.5 text-[11px] font-medium text-[var(--accent-vermilion)] tabular-nums">
                              {app.badge > 99 ? '99+' : app.badge}
                            </span>
                          )}
                          <ArrowUpRight className="h-3.5 w-3.5 stroke-[1.5] text-[var(--ink-archive)] opacity-0 -translate-x-0.5 translate-y-0.5 group-hover:opacity-100 group-hover:translate-x-0 group-hover:translate-y-0 transition-all duration-150" />
                        </div>
                      </div>
                      <ArrowUpRight className="h-4 w-4 shrink-0 stroke-[1.5] text-[var(--ink-archive)] sm:hidden" />
                      <div className="hidden sm:block mt-3">
                        <div className="atelier-serif-zh text-[15.5px] font-medium text-[var(--ink-primary)] tracking-[0.015em]">
                          {app.label}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--ink-stone)]/80 line-clamp-1">
                          {app.subtitle}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--hairline)] bg-[#F4F3EE]/80 text-[var(--ink-stone)] group-hover:border-[var(--hairline-strong)] group-hover:text-[var(--ink-primary)] transition-colors">
                          <Icon className="h-[16px] w-[16px] stroke-[1.5]" />
                        </span>
                        <div className="flex items-center gap-1.5">
                          {typeof app.badge === 'number' && app.badge > 0 && (
                            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--accent-vermilion)]/10 px-1.5 text-[11px] font-medium text-[var(--accent-vermilion)] tabular-nums">
                              {app.badge > 99 ? '99+' : app.badge}
                            </span>
                          )}
                          <ArrowUpRight className="h-3.5 w-3.5 stroke-[1.5] text-[var(--ink-archive)] opacity-0 -translate-x-0.5 translate-y-0.5 group-hover:opacity-100 group-hover:translate-x-0 group-hover:translate-y-0 transition-all duration-150 hidden sm:block" />
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="atelier-serif-zh text-[15px] sm:text-[15.5px] font-medium text-[var(--ink-primary)] tracking-[0.015em] truncate">
                          {app.label}
                        </div>
                        <div className="mt-0.5 text-[11.5px] sm:text-[12px] text-[var(--ink-stone)]/80 line-clamp-1">
                          {app.subtitle}
                        </div>
                      </div>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        {/* 4. Quiet Daily Arabic-Chinese Proverb Strip (cleanly positioned above the lower ink pond) */}
        <section
          aria-label={isEn ? 'Daily Proverb' : '每日双语箴言'}
          className="mt-6 sm:mt-7 [@media(max-height:790px)]:mt-4 w-full max-w-[680px] border-t border-[var(--hairline)] pt-3.5 [@media(max-height:790px)]:pt-3 bg-[#F4F3EE]/95 sm:bg-transparent rounded-[8px] sm:rounded-none px-2 pb-2 sm:px-0 sm:pb-0"
        >
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2 sm:gap-4 text-center sm:text-left">
            <div className="flex flex-col sm:flex-row items-center gap-1 sm:gap-3 min-w-0">
              <span
                dir="rtl"
                className="atelier-arabic text-[16.5px] sm:text-[17.5px] leading-snug text-[var(--ink-primary)]"
              >
                {activeProverb.ar}
              </span>
              <span aria-hidden="true" className="hidden sm:inline text-[var(--hairline-strong)]">·</span>
              <span className="atelier-serif-zh text-[12.5px] sm:text-[13px] text-[var(--ink-stone)]">
                {isEn ? activeProverb.en : activeProverb.zh}
              </span>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={handleSpeakProverb}
                title={isEn ? 'Listen' : '朗读阿语箴言'}
                aria-label={isEn ? 'Speak proverb' : '朗读'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--ink-archive)] hover:bg-[#141413]/[0.05] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5 stroke-[1.5]" />
              </button>
              <button
                type="button"
                onClick={() => setProverbIdx((i) => (i + 1) % HOME_PROVERBS.length)}
                title={isEn ? 'Next proverb' : '换一句'}
                aria-label={isEn ? 'Next proverb' : '换一句'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--ink-archive)] hover:bg-[#141413]/[0.05] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
              </button>
              <button
                type="button"
                onClick={handleCopyProverb}
                title={isEn ? 'Copy' : '复制'}
                aria-label={isEn ? 'Copy proverb' : '复制'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--ink-archive)] hover:bg-[#141413]/[0.05] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                {copiedProverb ? (
                  <Check className="h-3.5 w-3.5 stroke-[1.6] text-[var(--ink-primary)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5 stroke-[1.5]" />
                )}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
