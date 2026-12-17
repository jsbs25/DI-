import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  GraduationCap,
  Languages,
  MessageCircle,
  Sparkles,
  ClipboardList,
  ChevronRight,
  Search,
  Globe,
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
import { HomeClockWidget } from './HomeClockWidget.tsx';
import { HomeContinueWidget } from './HomeContinueWidget.tsx';
import { HomeWeatherCard, type WeatherData } from './HomeWeatherCard.tsx';
import { TextReveal, TiltCard } from '../ui/interactions.tsx';
import {
  BRIDGE_UPDATED_EVENT,
  carryPhraseToAi,
  openLanguageCenterWithTarget,
  readStudyBridgeSnapshot,
  requestWorkspaceNavigate,
  type StudyBridgeSnapshot,
} from '../../services/oneStudyBridge.ts';

// One Interface 2.0 阶段 2：主页去 3D（不再挂载 ParadiseWorld3D），
// 改为二维干净界面五区：问候/欢迎 → 五大功能卡 → 最近活动 → 学习总结 → 底部导航。
// 入口全部复用现有页签切换（onSelectTab）与既有事件，只换皮不换芯。

// 主页谚语轮换库（Boss 2026-12-11 定版：不再用经文，改用阿拉伯谚语/日常句，
// 阿拉伯语原文标全符号 + 中文译文 + 英文译文，三语译文里都不出现宗教词汇），
// 每 5 分钟随机换一句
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
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
};

export const OneHome: React.FC<Props> = ({
  lang,
  currentUser,
  conversations,
  onSelectTab,
  onOpenBook,
  onOpenConversation,
  onOpenCallCenter,
  unreadCommCount,
  onSelectLang,
}) => {
  // 粉色跟账号走（妻子 002），不跟伴侣形象走
  const pinkTheme = currentUser?.memberNumber === '00002';
  // 2026-12-13 用户下令：浏览器入口从普通人界面撤下，只留 001/002 私人空间
  const canUseBrowser = currentUser?.memberNumber === '00001' || currentUser?.memberNumber === '00002';
  const [studyBoardOpen, setStudyBoardOpen] = useState(false);
  // 最近活动骨架屏：会话数据到达前先占位，超时后落到空状态（不编造数据）
  const [recentLoading, setRecentLoading] = useState(true);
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

  // 主页问候区就是聊天入口（Boss 2026-11-29 定版）：活体伙伴站在问候语旁，
  // 点伙伴/点输入框/一开始打字 → 顺滑进入 AI 中心对话，输入内容带过去。
  const [homeChatText, setHomeChatText] = useState('');
  const [webSearchQuery, setWebSearchQuery] = useState('');

  // 首页搜索入口（Boss 2026-12-13 定版）：像 Chrome 一样——网址直接打开原网页，
  // 关键词在通用浏览器里打开搜索引擎结果页，点结果在同一浏览器里打开目标页。
  // 搜索引擎选 Bing：VPS 出口实测 Google 弹机器人验证、DuckDuckGo 拦截，Bing 稳定出结果。
  // ONE SEARCH 自有搜索保留在 /search，不删；首页框默认走浏览器搜索。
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

  const openOneWeb = () => onSelectTab('one-web');

  // 天气行（Boss 定版预览）：真实天气 /api/environment/weather（Open-Meteo），
  // 定位优先已保存位置（与 3D 庭院同一 localStorage 键），否则浏览器时区（服务端按时区映射城市）。
  const [weatherLine, setWeatherLine] = useState<string | null>(null);
  // 时钟小组件天气行：城市 温度 状况（同一接口数据，取不到不显示）
  const [clockWeather, setClockWeather] = useState<string | null>(null);
  // 一周天气预报卡（2026-12-03 Boss 定版）：同一接口的 daily 7 天数据
  const [weatherDaily, setWeatherDaily] = useState<
    { date: string; conditionZh: string; conditionEn: string; tempMaxC: number; tempMinC: number; precipProbMaxPct: number | null }[]
  >([]);
  const [weatherLoc, setWeatherLoc] = useState<string>('');
  const [weatherData, setWeatherData] = useState<WeatherData | null>(null);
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
        setWeatherData({
          city: (loc.split(' · ').pop()?.trim() || loc.split(',')[0]?.trim() || loc),
          tempC: Number(data.temperatureC), conditionZh: String(data.conditionZh || ''),
          conditionEn: String(data.conditionEn || ''), weatherCode: Number(data.weatherCode ?? 0),
          isDay: Boolean(data.isDay), cloudCoverPct: Number(data.cloudCoverPct ?? 0),
          hourly: Array.isArray(data.hourly) ? data.hourly : [],
          daily: Array.isArray(data.daily) ? data.daily.slice(0, 7) : [],
        });
        if (isZh) {
          const city = loc.split(' · ').pop()?.trim() || loc;
          const cond = String(data.conditionZh || '').trim();
          setWeatherLine(cond ? `${city} · ${cond} · ${temp}°C` : `${city} · ${temp}°C`);
          setClockWeather(cond ? `${city} ${temp}° ${cond}` : `${city} ${temp}°`);
        } else if (lang === 'ar') {
          const city = loc.split(',')[0]?.trim() || loc;
          setWeatherLine(`${city} · ${temp}°C`);
          setClockWeather(`${city} ${temp}°`);
        } else {
          const city = loc.split(',')[0]?.trim() || loc;
          const cond = String(data.conditionEn || '').trim();
          setWeatherLine(cond ? `${city} · ${cond} · ${temp}°C` : `${city} · ${temp}°C`);
          setClockWeather(cond ? `${city} ${temp}° ${cond}` : `${city} ${temp}°`);
        }
      } catch {
        // 天气取不到就不显示这一行，不编造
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

  // 四个核心空间：主页只负责入口，具体工作在独立空间内完成。
  const features = [
    {
      id: 'library',
      icon: BookOpen,
      title: isZh ? '图书馆' : lang === 'ar' ? 'المكتبة' : 'Library',
      sub: isZh ? '阅读 · 收藏 · 探索知识' : lang === 'ar' ? 'اقرأ واكتشف المعرفة' : 'Read · collect · discover',
      action: () => onSelectTab('library'),
    },
    {
      id: 'ai',
      icon: Sparkles,
      title: isZh ? 'AI 中心' : lang === 'ar' ? 'مركز الذكاء' : 'AI Center',
      sub: isZh ? '研究 · 思考 · 创造' : lang === 'ar' ? 'بحث · تفكير · إبداع' : 'Research · think · create',
      action: () => onSelectTab('aihub'),
    },
    {
      id: 'language',
      icon: GraduationCap,
      title: isZh ? '语言中心' : lang === 'ar' ? 'مركز اللغات' : 'Language',
      sub: isZh ? '课程 · 陪练 · 进步' : lang === 'ar' ? 'دروس · تدريب · تقدم' : 'Lessons · practice · progress',
      action: () => onSelectTab('arabic-learning'),
    },
    {
      id: 'communication',
      icon: MessageCircle,
      title: isZh ? '通讯中心' : lang === 'ar' ? 'التواصل' : 'Communication',
      sub: badgeCount > 0 ? (isZh ? `${badgeCount} 条未读` : `${badgeCount} unread`) : isZh ? '消息 · 语音 · 通话' : 'Messages · voice · calls',
      action: () => onSelectTab('chat'),
    },
    {
      id: 'interpreter',
      icon: Languages,
      title: isZh ? '实时翻译' : lang === 'ar' ? 'الترجمة الفورية' : 'Live Translate',
      sub: isZh ? '实时口译 · 双语记录' : lang === 'ar' ? 'ترجمة فورية · سجل ثنائي اللغة' : 'Live interpretation · bilingual notes',
      action: () => onSelectTab('interpreter'),
    },
  ].filter((f) => !(f.id === 'communication' && !currentUser));
  // 实时翻译与图书馆/AI中心/语言中心同列主入口，纯文字无卡片。

  const recentConversations = useMemo(
    () => [...conversations].slice(0, 3),
    [conversations],
  );

  const accent = pinkTheme ? 'var(--i2-pink-strong)' : 'var(--i2-brand)';
  const accentSoft = pinkTheme ? 'var(--i2-pink-soft)' : 'var(--i2-brand-soft)';

  // 晨光庭院日期（大号轻字 + 等宽数字）；实时时钟每分钟更新（无秒针，保持安静）
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    // 对齐到下一分钟边界，之后每分钟更新一次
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
  // 时钟小组件上方日期行（2026-12-15 定版，替掉大日期块）
  const clockDateLine = isZh
    ? `${now.getMonth() + 1}月${now.getDate()}日 ${weekdayZh}`
    : lang === 'ar'
      ? new Intl.DateTimeFormat('ar', { month: 'long', day: 'numeric', weekday: 'long' }).format(now)
      : `${weekdayEn} ${now.getMonth() + 1}/${now.getDate()}`;

  // 主页谚语轮换：打开时随机一句，之后每 5 分钟随机换一句（不与上一句重复），淡入淡出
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
  const [bridge, setBridge] = useState<StudyBridgeSnapshot>(() => readStudyBridgeSnapshot());
  useEffect(() => {
    const syncBridge = () => setBridge(readStudyBridgeSnapshot());
    window.addEventListener(BRIDGE_UPDATED_EVENT, syncBridge);
    window.addEventListener('earthone-srs-updated', syncBridge);
    window.addEventListener('storage', syncBridge);
    return () => {
      window.removeEventListener(BRIDGE_UPDATED_EVENT, syncBridge);
      window.removeEventListener('earthone-srs-updated', syncBridge);
      window.removeEventListener('storage', syncBridge);
    };
  }, []);
  const roomClasses = ['qh-room-lib', 'qh-room-lang', 'qh-room-mus', 'qh-room-com'];

  return (
    <div
      className="one-home-page relative min-h-[100dvh] w-full overflow-x-clip"
      style={{
        background: pinkTheme ? 'var(--i2-pink-bg)' : 'transparent',
        color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)',
      }}
    >
      <div className="one-home-container mx-auto w-full px-4 sm:px-6">
        

        <section className="one-home-hero" aria-label={isZh ? '时间、名言与天气' : 'Time, proverb and weather'}>
          <div className="one-home-clock-open">
            <HomeClockWidget dateLine={clockDateLine} weatherLine={null} pinkTheme={pinkTheme} />
          </div>
          <div className="one-home-quote" dir="rtl" style={{ opacity: verseFading ? 0 : 1, transition: 'opacity 400ms ease' }}>
            <p className="qh-arabic" lang="ar">{verse.ar}</p>
            <p dir={lang === 'ar' ? 'rtl' : 'ltr'} className="one-home-quote-translation">{isZh ? verse.zh : lang === 'ar' ? '' : verse.en}</p>
          </div>
          {weatherData && (
            <div className="one-home-weather-compact" aria-label={isZh ? '实时天气' : 'Live weather'}>
              <HomeWeatherCard data={weatherData} lang={lang} proverbAr="" proverbSub="" />
            </div>
          )}
        </section>

        <section className="one-home-spaces" aria-label={isZh ? '核心空间' : 'Core spaces'}>
          <div className="one-home-section-heading">
            <div>
              
              <h2>{isZh ? '你的空间' : lang === 'ar' ? 'مساحاتك' : 'Your spaces'}</h2>
            </div>
            
          </div>

          <div className="one-home-feature-grid">
            {features
              .filter((feature) => ['library', 'ai', 'language', 'interpreter', 'communication'].includes(feature.id))
              .map((feature, index) => {
                const Icon = feature.icon;
                return (
                  <button
                    key={feature.id}
                    type="button"
                    onClick={feature.action}
                    className="one-home-feature-card"
                  >
                    <span className="one-home-feature-topline">
                      <span />
                      <Icon aria-hidden="true" />
                    </span>
                    <span className="one-home-feature-name">{feature.title}</span>
                    <span className="one-home-feature-description">{feature.sub}</span>
                    <span className="one-home-feature-open" aria-hidden="true">
                      <ChevronRight />
                    </span>
                  </button>
                );
              })}
          </div>
        </section>

        {/* Precision Acoustic Continuity Bench — Three-Way Live Workspace Bridge */}
        <section className="mt-8 sm:mt-10" aria-label={isZh ? '学习与工作流衔接' : 'Study & workflow continuity'}>
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--i2-text-tertiary)] pa-mono">
                {isZh ? '三区联动工作台' : 'CONTINUITY BENCH'}
              </span>
              {bridge.savedPhrases.length > 0 && (
                <span className="rounded border border-[var(--i2-border)] px-1.5 py-0.5 text-[10.5px] text-[var(--i2-text-secondary)] pa-mono">
                  {bridge.savedPhrases.length} {isZh ? '句生词已同步' : 'saved'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setStudyBoardOpen(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <span>{isZh ? '今日进度' : 'Progress'}</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            {/* Live Interpreter Continuity (5 cols) */}
            <div className="pa-surface rounded-2xl p-4 md:col-span-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium tracking-wider uppercase text-[var(--i2-text-tertiary)] pa-mono">
                  {isZh ? '实时翻译' : 'LIVE TRANSLATE'}
                </span>
                <span className="text-[11px] text-[var(--i2-text-tertiary)] pa-mono">
                  {bridge.interpreter ? `${bridge.interpreter.segmentsCount} ${isZh ? '段' : 'seg'}` : (isZh ? '待命' : 'Ready')}
                </span>
              </div>
              {bridge.interpreter?.lastSource || bridge.interpreter?.lastTranslated ? (
                <div className="space-y-1">
                  <p className="line-clamp-2 text-[14px] font-medium leading-snug text-[var(--i2-text)]">
                    {bridge.interpreter.lastTranslated || bridge.interpreter.lastSource}
                  </p>
                  {bridge.interpreter.lastTranslated && bridge.interpreter.lastSource && (
                    <p className="line-clamp-1 text-[12px] text-[var(--i2-text-secondary)]">
                      {bridge.interpreter.lastSource}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-[13px] leading-relaxed text-[var(--i2-text-secondary)]">
                  {isZh ? '开启同声传译，生词一键入词卡，难句直接转交 ONE AI 精讲。' : 'Start live captions, save phrases to flashcards, or explain with ONE AI.'}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onSelectTab('interpreter')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--i2-border-strong)] px-3 text-xs font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                >
                  <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isZh ? '进入同传' : 'Open Live'}</span>
                </button>
                {bridge.interpreter?.lastSource && (
                  <button
                    type="button"
                    onClick={() =>
                      carryPhraseToAi({
                        origin: 'home',
                        sourceText: bridge.interpreter!.lastSource,
                        translatedText: bridge.interpreter!.lastTranslated,
                        sourceLanguage: bridge.interpreter!.otherLanguage,
                        targetLanguage: bridge.interpreter!.myLanguage,
                        isZh,
                      })
                    }
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[var(--i2-border)] px-2.5 text-xs text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isZh ? 'AI 精讲' : 'Ask AI'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* ONE AI Continuity (4 cols) */}
            <div className="pa-surface rounded-2xl p-4 md:col-span-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium tracking-wider uppercase text-[var(--i2-text-tertiary)] pa-mono">
                  ONE AI
                </span>
                <span className="text-[11px] text-[var(--i2-text-tertiary)] pa-mono">
                  {bridge.ai ? (isZh ? '最近对话' : 'Active') : (isZh ? '工作区' : 'Studio')}
                </span>
              </div>
              <div className="space-y-1">
                <p className="truncate text-[13.5px] font-medium text-[var(--i2-text)]">
                  {bridge.ai?.threadTitle || (isZh ? '开始高密度推理与语言精讲' : 'Deep reasoning & phrase study')}
                </p>
                {bridge.ai?.lastSnippet && (
                  <p className="line-clamp-2 text-[12px] leading-relaxed text-[var(--i2-text-secondary)]">
                    {bridge.ai.lastSnippet}
                  </p>
                )}
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => requestWorkspaceNavigate('aihub')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--i2-border-strong)] px-3 text-xs font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{bridge.ai ? (isZh ? '继续对话' : 'Resume') : (isZh ? '进入 AI 中心' : 'Open AI')}</span>
                </button>
              </div>
            </div>

            {/* Language Center Continuity (3 cols) */}
            <div className="pa-surface rounded-2xl p-4 md:col-span-3 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium tracking-wider uppercase text-[var(--i2-text-tertiary)] pa-mono">
                  {isZh ? '语言中心' : 'LANGUAGE'}
                </span>
                <span className="text-[11px] text-[var(--i2-text-tertiary)] pa-mono">
                  FSRS
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="rounded-lg border border-[var(--i2-border)] px-1.5 py-1.5">
                  <div className="text-[15px] font-semibold text-[var(--i2-text)] pa-mono">{bridge.srs.dueCount}</div>
                  <div className="text-[10px] text-[var(--i2-text-tertiary)]">{isZh ? '待复习' : 'Due'}</div>
                </div>
                <div className="rounded-lg border border-[var(--i2-border)] px-1.5 py-1.5">
                  <div className="text-[15px] font-semibold text-[var(--i2-text)] pa-mono">{bridge.srs.reviewedToday}</div>
                  <div className="text-[10px] text-[var(--i2-text-tertiary)]">{isZh ? '今日' : 'Today'}</div>
                </div>
                <div className="rounded-lg border border-[var(--i2-border)] px-1.5 py-1.5">
                  <div className="text-[15px] font-semibold text-[var(--i2-text)] pa-mono">{bridge.srs.masteredCount}</div>
                  <div className="text-[10px] text-[var(--i2-text-tertiary)]">{isZh ? '掌握' : 'Known'}</div>
                </div>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => openLanguageCenterWithTarget({ targetTab: 'flashcards' })}
                  className="inline-flex w-full min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-[var(--i2-border-strong)] px-3 text-xs font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                >
                  <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isZh ? '开始复习' : 'Practice'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Saved Phrases Quick Strip */}
          {bridge.savedPhrases.length > 0 && (
            <div className="mt-3 pa-surface rounded-2xl p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-medium tracking-wider uppercase text-[var(--i2-text-tertiary)] pa-mono">
                  {isZh ? '最近捕获生词与地道表达' : 'RECENT CAPTURED PHRASES'}
                </span>
                <button
                  type="button"
                  onClick={() => openLanguageCenterWithTarget({ targetTab: 'flashcards' })}
                  className="text-xs text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                >
                  {isZh ? '全部词卡 →' : 'All cards →'}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {bridge.savedPhrases.slice(0, 3).map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--i2-border)] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-[var(--i2-text)]">{p.sourceText}</div>
                      <div className="truncate text-[11.5px] text-[var(--i2-text-secondary)]">{p.translatedText}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          carryPhraseToAi({
                            origin: 'home',
                            sourceText: p.sourceText,
                            translatedText: p.translatedText,
                            sourceLanguage: p.sourceLanguage,
                            targetLanguage: p.targetLanguage,
                            isZh,
                          })
                        }
                        className="rounded-lg border border-[var(--i2-border)] px-2 py-1 text-[11px] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                      >
                        {isZh ? '精讲' : 'AI'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openLanguageCenterWithTarget({
                            word: p.sourceText,
                            translation: p.translatedText,
                            lang: p.sourceLanguage,
                            targetTab: 'flashcards',
                          })
                        }
                        className="rounded-lg border border-[var(--i2-border)] px-2 py-1 text-[11px] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                      >
                        {isZh ? '复习' : 'Card'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {canUseBrowser && (
        <section className="one-home-tools" aria-label={isZh ? '快捷工具' : 'Quick tools'}>
          <div className="one-home-tools-label">
            
            <span>{isZh ? '快捷工具' : lang === 'ar' ? 'أدوات سريعة' : 'Quick tools'}</span>
          </div>
          {canUseBrowser && (
            <>
              <button type="button" onClick={openOneWeb} className="one-home-tool-link">
                <Globe aria-hidden="true" />
                <span>{isZh ? 'ONE 浏览器' : lang === 'ar' ? 'متصفح ONE' : 'ONE Browser'}</span>
                <ChevronRight aria-hidden="true" />
              </button>
              <form
                className="one-home-web-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  openWebSearch(webSearchQuery);
                }}
                aria-label={isZh ? '搜索互联网' : 'Search the web'}
              >
                <Search aria-hidden="true" />
                <input
                  type="search"
                  value={webSearchQuery}
                  onChange={(e) => setWebSearchQuery(e.target.value)}
                  placeholder={isZh ? '搜索互联网或输入网址' : lang === 'ar' ? 'ابحث أو أدخل عنوان موقع' : 'Search the web or enter a URL'}
                  aria-label={isZh ? '搜索互联网或输入网址' : 'Search the web or enter a URL'}
                  autoComplete="off"
                  enterKeyHint="search"
                />
                <button type="submit" disabled={!webSearchQuery.trim()}>
                  {isZh ? '搜索' : lang === 'ar' ? 'بحث' : 'Search'}
                </button>
              </form>
            </>
          )}
        </section>
        )}

        <section className="one-home-reading-section">
          <div className="one-home-section-heading">
            <div>
              
              <h2>{isZh ? '继续阅读' : lang === 'ar' ? 'متابعة القراءة' : 'Continue reading'}</h2>
            </div>
            <button type="button" className="one-home-section-link" onClick={() => onSelectTab('library')}>
              {isZh ? '打开图书馆' : lang === 'ar' ? 'افتح المكتبة' : 'Open library'}
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
          <div className="one-home-reading-shelf">
            <HomeContinueWidget
              lang={lang}
              ownerId={currentUser?.id || 'guest'}
              pinkTheme={pinkTheme}
              onOpenBook={onOpenBook}
              onSelectTab={onSelectTab}
            />
          </div>
        </section>

        
      </div>
      <h1 className="sr-only">ONE 独一</h1>
      <DailyStudyPlaque
        open={studyBoardOpen}
        onClose={() => setStudyBoardOpen(false)}
        lang={lang}
        onSelectTab={onSelectTab}
        onOpenBook={onOpenBook}
        chatMode={false}
      />
    </div>
  );
};
