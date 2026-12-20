import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  ClipboardList,
  Globe,
  GraduationCap,
  Languages,
  MessageCircle,
  Mic,
  Search,
  Sparkles,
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
import { DailyStudyPlaque } from './DailyStudyPlaque.tsx';
import { DonationBanner } from './DonationBanner.tsx';
const DailyWordsStage = lazy(() =>
  import('./DailyWordsStage.tsx').then((m) => ({ default: m.DailyWordsStage })),
);
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { TextReveal, SegmentedControl } from '../ui/interactions.tsx';
import { useConsistentCompanionEdition } from '../ai/companionEditions.ts';
import {
  BRIDGE_UPDATED_EVENT,
  carryPhraseToAi,
  openLanguageCenterWithTarget,
  readStudyBridgeSnapshot,
} from '../../services/oneStudyBridge.ts';
import { NAV_GROUPS, isNavItemVisible, navLabel } from '../layout/navConfig.ts';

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
};

export const OneHome: React.FC<Props> = ({
  lang,
  currentUser,
  conversations,
  onSelectTab,
  onOpenBook,
  onOpenConversation,
  unreadCommCount,
  onSelectLang,
}) => {
  const pinkTheme = currentUser?.memberNumber === '00002';
  const canUseBrowser = currentUser?.memberNumber === '00001' || currentUser?.memberNumber === '00002';
  const [studyBoardOpen, setStudyBoardOpen] = useState(false);
  const [recentLoading, setRecentLoading] = useState(true);
  const [bridgeSnap, setBridgeSnap] = useState(() => readStudyBridgeSnapshot());

  useEffect(() => {
    const refreshBridge = () => setBridgeSnap(readStudyBridgeSnapshot());
    refreshBridge();
    window.addEventListener(BRIDGE_UPDATED_EVENT, refreshBridge);
    window.addEventListener('earthone-srs-updated', refreshBridge);
    return () => {
      window.removeEventListener(BRIDGE_UPDATED_EVENT, refreshBridge);
      window.removeEventListener('earthone-srs-updated', refreshBridge);
    };
  }, []);

  useEffect(() => {
    if (conversations.length > 0) {
      setRecentLoading(false);
      return;
    }
    const t = window.setTimeout(() => setRecentLoading(false), 1200);
    return () => window.clearTimeout(t);
  }, [conversations.length]);

  const convUnread = conversations.reduce((s, c) => s + Number(c.unreadCount || 0), 0);
  const badgeCount = Math.max(convUnread, Number(unreadCommCount || 0));

  const isZh = lang !== 'en' && lang !== 'ar';
  const isAr = lang === 'ar';

  const [companionEdition] = useConsistentCompanionEdition(
    currentUser?.memberNumber,
    Boolean(currentUser?.isBoss),
  );
  const [webSearchQuery, setWebSearchQuery] = useState('');
  const homeChatOpenedRef = React.useRef(false);

  const openAiChat = (text: string, withVoice = false) => {
    if (homeChatOpenedRef.current) return;
    homeChatOpenedRef.current = true;
    try {
      sessionStorage.setItem('eo-aihub-prefill', text);
    } catch {}
    onSelectTab('aihub');
    if (withVoice) {
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('one-open-live-companion-voice'));
      }, 350);
    }
    window.setTimeout(() => {
      homeChatOpenedRef.current = false;
    }, 600);
  };

  const openWebSearch = (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    const isUrl = /^https?:\/\//i.test(value)
      || (/^[^\s]+\.[^\s]{2,}(\/\S*)?$/.test(value) && !value.includes(' '));
    const targetUrl = isUrl
      ? (/^https?:\/\//i.test(value) ? value : `https://${value}`)
      : `https://www.bing.com/search?q=${encodeURIComponent(value)}&setlang=zh-Hans`;
    try {
      sessionStorage.setItem('one-web-prefill', targetUrl);
    } catch {
      window.location.assign(`/web?url=${encodeURIComponent(targetUrl)}`);
      return;
    }
    onSelectTab('one-web');
  };

  // Weather (/api/environment/weather)
  const [weatherLine, setWeatherLine] = useState<string | null>(null);
  const [weatherDaily, setWeatherDaily] = useState<
    { date: string; conditionZh: string; conditionEn: string; tempMaxC: number; tempMinC: number; precipProbMaxPct: number | null }[]
  >([]);
  const [weatherLoc, setWeatherLoc] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 9000);
    (async () => {
      try {
        const params = new URLSearchParams();
        try {
          const raw = localStorage.getItem('earthone_live_location_v2');
          if (raw) {
            const saved = JSON.parse(raw);
            if (saved?.city) params.set('city', String(saved.city));
            else if (saved?.lat && saved?.lon) {
              params.set('lat', String(saved.lat));
              params.set('lon', String(saved.lon));
            }
          }
        } catch {}
        if (!params.has('city') && !params.has('lat')) {
          try {
            params.set('tz', Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Amman');
          } catch {}
        }
        params.set('lang', lang === 'ar' ? 'en' : lang);
        const res = await fetch(`/api/environment/weather?${params.toString()}`, { signal: ctrl.signal });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data || cancelled) return;
        const temp = Math.round(Number(data.temperatureC));
        if (!Number.isFinite(temp)) return;
        const loc = String(data.locationName || '');
        if (Array.isArray(data.daily) && data.daily.length > 0) {
          setWeatherDaily(data.daily.slice(0, 7));
          setWeatherLoc(loc);
        }
        if (isZh) {
          const city = loc.split(' · ').pop()?.trim() || loc;
          const cond = String(data.conditionZh || '').trim();
          setWeatherLine(cond ? `${city} · ${cond} · ${temp}°C` : `${city} · ${temp}°C`);
        } else if (lang === 'ar') {
          const city = loc.split(',')[0]?.trim() || loc;
          setWeatherLine(`${city} · ${temp}°C`);
        } else {
          const city = loc.split(',')[0]?.trim() || loc;
          const cond = String(data.conditionEn || '').trim();
          setWeatherLine(cond ? `${city} · ${cond} · ${temp}°C` : `${city} · ${temp}°C`);
        }
      } catch {
        // Silent fallback
      } finally {
        window.clearTimeout(timer);
      }
    })();
    return () => {
      cancelled = true;
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [lang, isZh]);

  const recentConversations = useMemo(
    () => [...conversations].slice(0, 3),
    [conversations],
  );

  const accent = pinkTheme ? 'var(--i2-pink-strong)' : 'var(--i2-seal, #B8381F)';
  const accentSoft = pinkTheme ? 'var(--i2-pink-soft)' : 'var(--i2-seal-soft)';
  const secondaryText = pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)';
  const tertiaryText = pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-tertiary)';

  // Live clock synced to minute boundary
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const msToNextMinute = 60_000 - (Date.now() % 60_000);
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(() => {
      tick();
      interval = setInterval(tick, 60_000);
    }, msToNextMinute);
    return () => {
      clearTimeout(timeout);
      if (interval) clearInterval(interval);
    };
  }, []);

  const weekdayZh = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][now.getDay()];
  const weekdayEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][now.getDay()];
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const dateSmall = isZh
    ? `${weekdayZh} · ${clock}`
    : isAr
      ? `${clock}`
      : `${weekdayEn} · ${clock}`;

  // 5-min rotating Arabic proverb
  const [verseIdx, setVerseIdx] = useState(() => Math.floor(Math.random() * HOME_PROVERBS.length));
  const [verseFading, setVerseFading] = useState(false);
  useEffect(() => {
    let fadeTimeout: ReturnType<typeof setTimeout> | undefined;
    const interval = setInterval(() => {
      setVerseFading(true);
      fadeTimeout = setTimeout(() => {
        setVerseIdx((prev) => {
          let next = prev;
          while (next === prev) next = Math.floor(Math.random() * HOME_PROVERBS.length);
          return next;
        });
        setVerseFading(false);
      }, 400);
    }, 5 * 60_000);
    return () => {
      clearInterval(interval);
      if (fadeTimeout) clearTimeout(fadeTimeout);
    };
  }, []);

  const verse = HOME_PROVERBS[verseIdx];
  const interpSnap = bridgeSnap.interpreter;
  const aiSnap = bridgeSnap.ai;
  const srsStats = bridgeSnap.srs;

  return (
    <main
      className="relative min-h-[100dvh] w-full overflow-x-clip"
      style={{
        background: pinkTheme ? 'var(--i2-pink-bg)' : 'transparent',
        color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)',
      }}
    >
      <div
        className="mx-auto w-full max-w-[1080px] px-4 sm:px-6 lg:px-8"
        style={{
          paddingTop: 'calc(var(--one-topbar-h, 58px) + var(--one-safe-top, 0px) + 0.75rem)',
          paddingBottom: 'calc(7.25rem + var(--one-safe-bottom, 0px))',
        }}
      >
        <DonationBanner />

        {/* ── 00. Precision Acoustic Masthead Metadata Line ── */}
        <div className="qh-meta i2-enter pa-mono">
          <span>ONE · 独一</span>
          <span>{weatherLine || (isZh ? '安曼 AMMAN' : 'AMMAN')}</span>
          <span className="tabular-nums">{clock}</span>
        </div>

        {/* ── FOCUSED HERO STAGE: Date + Arabic Proverb + Curated Daily Words & Quick Actions ── */}
        <section className="i2-enter border-b border-[var(--i2-separator)] py-6 sm:py-8" style={{ animationDelay: '60ms' }}>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-5">
              <div className="qh-bignum pa-mono" style={{ color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}>
                {String(now.getDate()).padStart(2, '0')}
                <span className="qh-outline-num">.{String(now.getMonth() + 1).padStart(2, '0')}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs pa-mono" style={{ color: tertiaryText }}>
                <span>{dateSmall}</span>
              </div>
            </div>

            <div className="lg:col-span-7" style={{ opacity: verseFading ? 0 : 1, transition: 'opacity 400ms ease' }}>
              <p className="qh-arabic text-[1.45rem] sm:text-[1.7rem] leading-[1.85]" style={{ color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}>
                <TextReveal key={verseIdx} text={verse.ar} />
              </p>
              {!isAr && (
                <p className="qh-serif mt-1.5 text-[13.5px] leading-relaxed" style={{ color: secondaryText }}>
                  {isZh ? verse.zh : verse.en}
                </p>
              )}
            </div>
          </div>

          {/* Curated Daily Words Workbench + Single Focused Entry Trio */}
          <div
            className="pa-surface mt-6 rounded-2xl p-4 sm:p-5"
            style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => openAiChat('', true)}
                aria-label={isZh ? '和 ONE AI 说话' : 'Talk to ONE AI'}
                className="group relative flex h-[84px] w-[84px] shrink-0 items-center justify-center rounded-full border border-[var(--i2-border-strong)] cursor-pointer transition-transform duration-150 hover:scale-[1.03] active:scale-[0.97]"
              >
                <CompanionAvatar edition={companionEdition} size={78} phase="idle" livePortrait />
              </button>

              <div className="min-w-0 flex-1">
                <Suspense fallback={<div className="min-h-[108px] w-full" aria-hidden="true" />}>
                  <DailyWordsStage pinkTheme={pinkTheme} lang={lang} />
                </Suspense>
              </div>
            </div>

            {/* Single-Row Precision Quick Launch Bar */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--i2-separator)] pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectTab('interpreter')}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[13px] font-medium text-white transition-opacity hover:opacity-90 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                  style={{ background: accent }}
                >
                  <Mic className="h-4 w-4 shrink-0" />
                  <span>{isZh ? '开始实时同传' : isAr ? 'بدء الترجمة الفورية' : 'Start Live Translate'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => openAiChat('', false)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--i2-border-strong)] bg-[var(--i2-bg)] px-4 text-[13px] font-medium text-[var(--i2-text)] transition-colors hover:bg-[var(--i2-fill-secondary)] active:scale-[0.98] cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="h-4 w-4 shrink-0" style={{ color: accent }} />
                  <span>{isZh ? '问 ONE AI' : isAr ? 'اسأل ONE AI' : 'Ask ONE AI'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => openLanguageCenterWithTarget({ targetTab: 'flashcards' })}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--i2-border)] px-3.5 text-[13px] font-medium text-[var(--i2-text-secondary)] transition-colors hover:border-[var(--i2-border-strong)] hover:text-[var(--i2-text)] active:scale-[0.98] cursor-pointer whitespace-nowrap"
                >
                  <GraduationCap className="h-4 w-4 shrink-0" />
                  <span>
                    {isZh ? '今日词卡' : isAr ? 'بطاقات اليوم' : 'Daily Cards'}
                    {srsStats.dueCount > 0 ? ` · ${srsStats.dueCount}` : ''}
                  </span>
                </button>
              </div>

              {onSelectLang && (
                <div role="group" aria-label={isZh ? '语言切换' : 'Language'}>
                  <SegmentedControl
                    value={lang}
                    onChange={(v) => onSelectLang(v as typeof lang)}
                    options={[
                      { value: 'zh', label: '中文' },
                      { value: 'ar', label: 'العربية' },
                      { value: 'en', label: 'English' },
                    ]}
                  />
                </div>
              )}
            </div>
          </div>

          {/* 001 / 002 Private Web Search Bar (Clean Single-Line Strip) */}
          {canUseBrowser && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                openWebSearch(webSearchQuery);
              }}
              aria-label={isZh ? '搜索互联网' : 'Search the web'}
              className="pa-surface mt-4 flex items-center gap-2 rounded-xl px-3 py-1.5"
              style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
            >
              <Search className="h-4 w-4 shrink-0" style={{ color: tertiaryText }} aria-hidden="true" />
              <input
                type="search"
                value={webSearchQuery}
                onChange={(e) => setWebSearchQuery(e.target.value)}
                placeholder={isZh ? '搜索互联网，或直接输入网址…' : isAr ? 'ابحث في الويب أو أدخل رابطاً…' : 'Search the web or enter a URL…'}
                aria-label={isZh ? '搜索互联网或输入网址' : 'Search the web or enter a URL'}
                className="min-h-[44px] min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--i2-text-tertiary)]"
                style={{ color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}
                autoComplete="off"
                enterKeyHint="search"
              />
              <button
                type="button"
                onClick={() => onSelectTab('one-web')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--i2-border)] px-3 text-xs font-medium transition-colors hover:bg-[var(--i2-fill-secondary)] cursor-pointer whitespace-nowrap"
                style={{ color: secondaryText }}
              >
                <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{isZh ? '浏览器' : 'Browser'}</span>
              </button>
              <button
                type="submit"
                disabled={!webSearchQuery.trim()}
                className="min-h-[38px] shrink-0 rounded-lg px-3.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer whitespace-nowrap"
                style={{ background: accent }}
              >
                {isZh ? '访问' : isAr ? 'انتقال' : 'Go'}
              </button>
            </form>
          )}
        </section>

        {/* ── 01. THREE-MODULE LIVE CONTINUITY WORKBENCH (Asymmetric Precision Grid) ── */}
        <section className="i2-enter pt-7" style={{ animationDelay: '120ms' }} aria-label={isZh ? '三大核心工作台' : 'Core Workbenches'}>
          <div className="mb-3.5 flex items-baseline gap-2.5">
            <span className="qh-index-no pa-mono">01</span>
            <h2 className="qh-serif text-base tracking-[0.06em]">
              {isZh ? '核心工作台 · 实时接续' : isAr ? 'مساحات العمل الأساسية' : 'Core Workbenches'}
            </h2>
            <span className="qh-en-label ml-auto pa-mono">LIVE CONTINUITY</span>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Module 1: Live Translate (5 cols) */}
            <button
              type="button"
              onClick={() => onSelectTab('interpreter')}
              className="pa-surface pa-surface-interactive group flex min-h-[168px] flex-col justify-between rounded-2xl p-5 text-left cursor-pointer lg:col-span-5"
              style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
            >
              <div className="w-full">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: accent }}>
                    <Languages className="h-4 w-4" aria-hidden="true" />
                    <span>{isZh ? '实时翻译 · 声学工作台' : isAr ? 'الترجمة الفورية' : 'Live Translate'}</span>
                  </span>
                  <span className="pa-mono text-[11px]" style={{ color: tertiaryText }}>
                    {interpSnap ? `${interpSnap.myLanguage.toUpperCase()} ⇄ ${interpSnap.otherLanguage.toUpperCase()}` : '74 LANGS'}
                  </span>
                </div>

                {interpSnap && (interpSnap.lastTranslated || interpSnap.lastSource) ? (
                  <div className="mt-3 space-y-1">
                    <div className="truncate text-[13.5px] font-semibold text-[var(--i2-text)]">
                      {interpSnap.sessionTitle || (isZh ? '最近同传会话' : 'Latest session')}
                    </div>
                    <p className="line-clamp-2 text-[12.5px] leading-relaxed" style={{ color: secondaryText }}>
                      “{interpSnap.lastTranslated || interpSnap.lastSource}”
                    </p>
                  </div>
                ) : (
                  <div className="mt-3 space-y-1">
                    <div className="text-[13.5px] font-semibold text-[var(--i2-text)]">
                      {isZh ? '双向自动识语 · 零掉帧双语流' : 'Instant Bidirectional Voice & Subtitles'}
                    </div>
                    <p className="text-[12.5px] leading-relaxed" style={{ color: secondaryText }}>
                      {isZh ? '开口即出双语对照字幕，生词可一键存入语言中心或交由 AI 精讲。' : 'Sub-second bilingual streaming with one-tap phrase saving and AI breakdown.'}
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 flex w-full items-center justify-between border-t border-[var(--i2-separator)] pt-3 text-xs font-medium">
                <span style={{ color: secondaryText }}>
                  {interpSnap ? `${interpSnap.segmentsCount} ${isZh ? '条字幕实录' : 'segments'}` : (isZh ? '面对面 · 课堂 · 会议 · 远程' : 'Face-to-Face · Meeting · Remote')}
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--i2-text)] transition-transform group-hover:translate-x-0.5">
                  <span>{interpSnap ? (isZh ? '继续同传' : 'Resume') : (isZh ? '进入同传' : 'Open')}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </button>

            {/* Module 2: ONE AI Center (4 cols) */}
            <button
              type="button"
              onClick={() => openAiChat('', false)}
              className="pa-surface pa-surface-interactive group flex min-h-[168px] flex-col justify-between rounded-2xl p-5 text-left cursor-pointer lg:col-span-4"
              style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
            >
              <div className="w-full">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--i2-text)]">
                    <Sparkles className="h-4 w-4" style={{ color: accent }} aria-hidden="true" />
                    <span>ONE AI</span>
                  </span>
                  <span className="pa-mono text-[11px]" style={{ color: tertiaryText }}>
                    {aiSnap && aiSnap.spacesCount > 0 ? `${aiSnap.spacesCount} SPACES` : 'STUDIO'}
                  </span>
                </div>

                {aiSnap && (aiSnap.lastSnippet || aiSnap.threadTitle) ? (
                  <div className="mt-3 space-y-1">
                    <div className="truncate text-[13.5px] font-semibold text-[var(--i2-text)]">
                      {aiSnap.threadTitle || (isZh ? '当前对话' : 'Current thread')}
                    </div>
                    <p className="line-clamp-2 text-[12.5px] leading-relaxed" style={{ color: secondaryText }}>
                      {aiSnap.lastSnippet}
                    </p>
                  </div>
                ) : (
                  <div className="mt-3 space-y-1">
                    <div className="text-[13.5px] font-semibold text-[var(--i2-text)]">
                      {isZh ? '无遮挡写作、深思与实时伴侣' : 'Deep Reasoning, Voice & Spaces'}
                    </div>
                    <p className="text-[12.5px] leading-relaxed" style={{ color: secondaryText }}>
                      {isZh ? '多模态问答、个人微空间定制、语音陪伴与云端工作区。' : 'Editorial reading stream, custom micro-spaces, and live voice companion.'}
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 flex w-full items-center justify-between border-t border-[var(--i2-separator)] pt-3 text-xs font-medium">
                <span style={{ color: secondaryText }}>
                  {isZh ? '即时 · 深度 · 检索 · 空间' : 'Instant · Deep · Research · Spaces'}
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--i2-text)] transition-transform group-hover:translate-x-0.5">
                  <span>{aiSnap ? (isZh ? '回到对话' : 'Continue') : (isZh ? '开启对话' : 'Open')}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </button>

            {/* Module 3: Language Studio (3 cols) */}
            <button
              type="button"
              onClick={() => onSelectTab('arabic-learning')}
              className="pa-surface pa-surface-interactive group flex min-h-[168px] flex-col justify-between rounded-2xl p-5 text-left cursor-pointer lg:col-span-3"
              style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
            >
              <div className="w-full">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--i2-text)]">
                    <GraduationCap className="h-4 w-4" style={{ color: accent }} aria-hidden="true" />
                    <span>{isZh ? '语言中心' : isAr ? 'مركز اللغات' : 'Language'}</span>
                  </span>
                  <span className="pa-mono text-[11px]" style={{ color: tertiaryText }}>
                    SRS
                  </span>
                </div>

                <div className="mt-3.5 grid grid-cols-3 gap-2 border-y border-[var(--i2-separator)] py-2.5">
                  <div>
                    <div className="text-[11px]" style={{ color: tertiaryText }}>{isZh ? '待复习' : 'Due'}</div>
                    <div className="pa-mono text-base font-semibold text-[var(--i2-text)]">{srsStats.dueCount}</div>
                  </div>
                  <div>
                    <div className="text-[11px]" style={{ color: tertiaryText }}>{isZh ? '今日' : 'Today'}</div>
                    <div className="pa-mono text-base font-semibold text-[var(--i2-text)]">{srsStats.reviewedToday}</div>
                  </div>
                  <div>
                    <div className="text-[11px]" style={{ color: tertiaryText }}>{isZh ? '已掌握' : 'Mastered'}</div>
                    <div className="pa-mono text-base font-semibold text-[var(--i2-text)]">{srsStats.masteredCount}</div>
                  </div>
                </div>
              </div>

              <div className="mt-3 flex w-full items-center justify-between text-xs font-medium">
                <span style={{ color: secondaryText }}>
                  {isZh ? '词典 · 闪卡 · 口语 · 考试' : 'Dictionary · Cards · Exam'}
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--i2-text)] transition-transform group-hover:translate-x-0.5">
                  <span>{srsStats.dueCount > 0 ? (isZh ? '去复习' : 'Review') : (isZh ? '进入' : 'Open')}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </button>
          </div>

          {/* Quiet Secondary Hairline Access Strip (Library + Communications if signed in) */}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onSelectTab('library')}
              className="pa-surface pa-surface-interactive flex min-h-[52px] items-center justify-between rounded-xl px-4 py-2.5 text-left cursor-pointer"
              style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
            >
              <span className="flex items-center gap-3 min-w-0">
                <BookOpen className="h-4 w-4 shrink-0" style={{ color: accent }} aria-hidden="true" />
                <span className="truncate text-[13.5px] font-medium text-[var(--i2-text)]">
                  {isZh ? '图书馆' : isAr ? 'المكتبة' : 'Library'}
                </span>
                <span className="truncate text-xs" style={{ color: tertiaryText }}>
                  {isZh ? '双语精读 · 知识库' : 'Reading · Knowledge'}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0" style={{ color: tertiaryText }} />
            </button>

            {currentUser && (
              <button
                type="button"
                onClick={() => onSelectTab('chat')}
                className="pa-surface pa-surface-interactive flex min-h-[52px] items-center justify-between rounded-xl px-4 py-2.5 text-left cursor-pointer"
                style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <MessageCircle className="h-4 w-4 shrink-0" style={{ color: accent }} aria-hidden="true" />
                  <span className="truncate text-[13.5px] font-medium text-[var(--i2-text)]">
                    {isZh ? '通讯中心' : isAr ? 'التواصل' : 'Messages'}
                  </span>
                  <span className="truncate text-xs pa-mono" style={{ color: badgeCount > 0 ? accent : tertiaryText }}>
                    {badgeCount > 0
                      ? isZh ? `${badgeCount} 条未读` : `${badgeCount} unread`
                      : isZh ? '消息 · 通话' : 'Messages · Calls'}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0" style={{ color: tertiaryText }} />
              </button>
            )}
          </div>
        </section>

        {/* ── Saved Phrases Bridge Strip (only shown when real phrases were saved from Live Translate / AI) ── */}
        {bridgeSnap.savedPhrases.length > 0 && (
          <section className="i2-enter pt-7" style={{ animationDelay: '150ms' }} aria-label={isZh ? '同传生词接续' : 'Saved Live Phrases'}>
            <div className="mb-3 flex items-baseline gap-2.5">
              <span className="qh-index-no pa-mono">02</span>
              <h2 className="qh-serif text-base tracking-[0.06em]">
                {isZh ? '跨区收藏词句 · 一键复习或精讲' : 'Saved Phrases · Ready to Review'}
              </h2>
              <button
                type="button"
                onClick={() => openLanguageCenterWithTarget({ targetTab: 'flashcards' })}
                className="ml-auto text-xs font-medium hover:underline cursor-pointer whitespace-nowrap"
                style={{ color: accent }}
              >
                {isZh ? '打开语言中心 →' : 'Open Language →'}
              </button>
            </div>
            <div className="pa-surface divide-y divide-[var(--i2-separator)] rounded-2xl overflow-hidden">
              {bridgeSnap.savedPhrases.slice(0, 3).map((item) => (
                <div key={item.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-semibold text-[var(--i2-text)]">{item.sourceText}</div>
                    <div className="truncate text-xs mt-0.5" style={{ color: secondaryText }}>{item.translatedText}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        openLanguageCenterWithTarget({
                          word: item.sourceText,
                          translation: item.translatedText,
                          lang: item.sourceLanguage,
                          targetTab: 'flashcards',
                        })
                      }
                      className="min-h-[36px] rounded-lg border border-[var(--i2-border)] px-3 text-xs font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer whitespace-nowrap"
                    >
                      {isZh ? '进词卡' : 'Flashcard'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        carryPhraseToAi({
                          origin: 'home',
                          sourceText: item.sourceText,
                          translatedText: item.translatedText,
                          sourceLanguage: item.sourceLanguage,
                          targetLanguage: item.targetLanguage,
                          isZh,
                        })
                      }
                      className="min-h-[36px] rounded-lg px-3 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
                      style={{ background: accent }}
                    >
                      {isZh ? 'AI 精讲' : 'Ask AI'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ── Weather + Study Summary ── */}
        <section className="i2-enter pt-7 space-y-3" style={{ animationDelay: '180ms' }}>
          <button
            type="button"
            onClick={() => setStudyBoardOpen(true)}
            className="pa-surface pa-surface-interactive flex min-h-[60px] w-full items-center gap-3.5 rounded-2xl px-4 py-3.5 text-left cursor-pointer"
            style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
          >
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--i2-border)]"
              style={{ color: accent }}
            >
              <ClipboardList className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold">{isZh ? '学习总结与日历档案' : isAr ? 'ملخص الدراسة' : 'Study Summary & Archive'}</span>
              <span className="block text-xs mt-0.5" style={{ color: secondaryText }}>
                {isZh ? '今日进度 · 阅读 · 语言复习记录' : 'Today · Reading · Language Log'}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0" style={{ color: tertiaryText }} />
          </button>

          {weatherDaily.length > 0 && (
            <div
              className="pa-surface rounded-2xl p-4 sm:p-5"
              style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
              aria-label={isZh ? '天气预报' : 'Weather forecast'}
            >
              <div className="flex items-baseline justify-between gap-3 border-b border-[var(--i2-separator)] pb-2.5">
                <span className="text-[13.5px] font-semibold">
                  {isZh ? (weatherLoc.split(' · ').pop()?.trim() || weatherLoc) : (weatherLoc.split(',')[0]?.trim() || weatherLoc)}
                </span>
                {weatherLine && (
                  <span className="pa-mono text-xs" style={{ color: secondaryText }}>
                    {weatherLine}
                  </span>
                )}
              </div>
              <div className="mt-3 grid grid-cols-7 gap-1">
                {weatherDaily.map((d, i) => {
                  const dt = new Date(`${d.date}T12:00:00`);
                  const wdZh = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dt.getDay()];
                  const wdEn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getDay()];
                  const dayLabel = i === 0 ? (isZh ? '今天' : 'Today') : isZh ? wdZh : wdEn;
                  return (
                    <div
                      key={d.date}
                      className="flex flex-col items-center gap-1 rounded-xl py-2"
                      style={i === 0 ? { background: accentSoft } : undefined}
                    >
                      <span className="text-[11px] font-medium" style={{ color: secondaryText }}>{dayLabel}</span>
                      <span className="pa-mono text-[10px]" style={{ color: tertiaryText }}>{`${dt.getMonth() + 1}/${dt.getDate()}`}</span>
                      <span className="text-[11px] text-center leading-tight px-0.5">{isZh || isAr ? d.conditionZh : d.conditionEn}</span>
                      <span className="pa-mono text-xs font-semibold">{Math.round(d.tempMaxC)}°</span>
                      <span className="pa-mono text-[11px]" style={{ color: secondaryText }}>{Math.round(d.tempMinC)}°</span>
                      <span className="pa-mono text-[10px] min-h-[1em]" style={{ color: tertiaryText }}>
                        {d.precipProbMaxPct != null && d.precipProbMaxPct > 0 ? `${d.precipProbMaxPct}%` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* ── Recent Activity ── */}
        <section className="i2-enter pt-7" style={{ animationDelay: '220ms' }} aria-label={isZh ? '最近活动' : 'Recent activity'}>
          <div className="mb-3 flex items-baseline gap-2.5">
            <span className="qh-index-no pa-mono">{bridgeSnap.savedPhrases.length > 0 ? '03' : '02'}</span>
            <h2 className="qh-serif text-base tracking-[0.06em]">{isZh ? '最近活动' : isAr ? 'النشاط الأخير' : 'Recent Activity'}</h2>
          </div>

          {recentLoading && recentConversations.length === 0 ? (
            <div className="pa-surface divide-y divide-[var(--i2-separator)] overflow-hidden rounded-2xl" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3.5">
                  <span className="i2-skeleton h-8 w-8 shrink-0 rounded-lg" />
                  <span className="i2-skeleton h-4 flex-1" />
                  <span className="i2-skeleton h-4 w-10 shrink-0" />
                </div>
              ))}
            </div>
          ) : recentConversations.length > 0 ? (
            <div className="pa-surface divide-y divide-[var(--i2-separator)] overflow-hidden rounded-2xl">
              {recentConversations.map((c, i) => {
                const name = (c as { title?: string }).title || (c as { name?: string }).name || (isZh ? '会话' : 'Conversation');
                const unread = Number(c.unreadCount || 0);
                return (
                  <button
                    key={c.id ?? i}
                    type="button"
                    onClick={() => (onOpenConversation && c.id ? onOpenConversation(String(c.id)) : onSelectTab('chat'))}
                    className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left cursor-pointer transition-colors hover:bg-[var(--i2-fill-secondary)]"
                  >
                    <MessageCircle className="h-4 w-4 shrink-0" style={{ color: accent }} />
                    <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-[var(--i2-text)]">{name}</span>
                    {unread > 0 && (
                      <span className="pa-mono text-xs font-semibold" style={{ color: accent }}>
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                    <ChevronRight className="h-4 w-4 shrink-0" style={{ color: tertiaryText }} />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="pa-surface rounded-2xl p-5 text-center">
              <p className="text-[13px]" style={{ color: secondaryText }}>
                {isZh ? '暂无最近会话，可以从上方开启一次实时同传或与 ONE AI 对话。' : isAr ? 'لا يوجد نشاط أخير بعد.' : 'No recent conversations yet — launch Live Translate or talk to ONE AI above.'}
              </p>
            </div>
          )}
        </section>

        {/* ── Unified Scenario Explorer (all remaining modules from single navConfig source) ── */}
        <section className="i2-enter pt-7" style={{ animationDelay: '240ms' }} aria-label={isZh ? '更多工作台空间' : 'More Spaces'}>
          <div className="mb-3 flex items-baseline gap-2.5">
            <span className="qh-index-no pa-mono">{bridgeSnap.savedPhrases.length > 0 ? '04' : '03'}</span>
            <h2 className="qh-serif text-base tracking-[0.06em]">
              {isZh ? '探索与创作空间' : isAr ? 'الاستكشاف والإبداع' : 'Explore & Create'}
            </h2>
          </div>
          <div className="pa-surface rounded-2xl p-4 sm:p-5 space-y-4">
            {NAV_GROUPS.filter((g) => g.id === 'explore' || g.id === 'more').map((group, gi) => {
              const items = group.items.filter((item) =>
                isNavItemVisible(item, {
                  hideCommunication: !currentUser,
                  hideBrowser: !canUseBrowser,
                }) && item.tab !== 'chat',
              );
              if (items.length === 0) return null;
              return (
                <div key={group.id} className={gi > 0 ? 'border-t border-[var(--i2-separator)] pt-4' : ''}>
                  <div className="mb-2.5 text-[11px] font-medium tracking-wide" style={{ color: tertiaryText }}>
                    {navLabel(group, lang)}
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                    {items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onSelectTab(item.tab)}
                          className="group flex min-h-[44px] items-center gap-2.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/60 px-3 py-2 text-left text-[13px] font-medium text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                        >
                          <Icon className="h-4 w-4 shrink-0 text-[var(--i2-text-tertiary)] group-hover:text-[var(--i2-seal,var(--i2-brand))]" />
                          <span className="truncate">{navLabel(item, lang)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <DailyStudyPlaque
        open={studyBoardOpen}
        onClose={() => setStudyBoardOpen(false)}
        lang={lang}
        onSelectTab={onSelectTab}
        onOpenBook={onOpenBook}
        chatMode={false}
      />
    </main>
  );
};
