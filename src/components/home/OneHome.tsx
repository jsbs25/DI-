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
  // 实时翻译保留为快捷工具，不与四个核心空间争夺主页主视觉。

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
  const roomClasses = ['qh-room-lib', 'qh-room-lang', 'qh-room-mus', 'qh-room-com'];

  return (
    <main
      className="one-home-page relative min-h-[100dvh] w-full overflow-x-clip"
      style={{
        background: pinkTheme ? 'var(--i2-pink-bg)' : 'transparent',
        color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)',
      }}
    >
      <div className="one-home-container mx-auto w-full px-4 sm:px-6">
        <header className="one-home-masthead">
          <div className="one-home-masthead-meta">
            <span>{isZh ? '个人数字空间' : lang === 'ar' ? 'مساحتك الرقمية' : 'PERSONAL DIGITAL SPACE'}</span>
          </div>
          <div className="one-home-masthead-meta">
            <span>EST. 2026</span>
            <span>AMMAN · JORDAN</span>
          </div>
        </header>

        <section className="one-home-hero" aria-label={isZh ? '欢迎回到 ONE' : 'Welcome to ONE'}>
          <div className="one-home-hero-copy">
            <div className="one-home-eyebrow">
              <span className="one-home-eyebrow-rule" />
              <span>{isZh ? '一个属于你的数字空间' : lang === 'ar' ? 'مساحتك الرقمية الخاصة' : 'YOUR PERSONAL DIGITAL SPACE'}</span>
            </div>
            <h1 dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang === 'ar' ? 'ar' : undefined}>
              {isZh
                ? <>让阅读、学习与连接，<br className="hidden sm:block" />回到简单。</>
                : lang === 'ar'
                  ? 'مساحة هادئة للقراءة والتعلم والتواصل'
                  : 'A quieter space to read, learn and connect.'}
            </h1>
            <p className="one-home-hero-subtitle">
              {isZh
                ? '把时间留给值得的事情。'
                : lang === 'ar'
                  ? 'امنح وقتك لما يستحق.'
                  : 'Make room for what matters.'}
            </p>
            <div className="one-home-quote" dir="rtl">
              <p className="qh-arabic" lang="ar">{verse.ar}</p>
              <p dir={lang === 'ar' ? 'rtl' : 'ltr'} className="one-home-quote-translation">
                {isZh ? verse.zh : lang === 'ar' ? '' : verse.en}
              </p>
            </div>
          </div>

          <aside className="one-home-time-column" aria-label={isZh ? '时间与天气' : 'Time and weather'}>
            <div className="one-home-clock-panel">
              <div className="one-home-panel-label">
                <span>{isZh ? '当地时间' : lang === 'ar' ? 'الوقت المحلي' : 'LOCAL TIME'}</span>
                <span>AMM / 001</span>
              </div>
              <div className="one-home-clock-wrap">
                <HomeClockWidget dateLine={clockDateLine} weatherLine={clockWeather} pinkTheme={pinkTheme} />
              </div>
            </div>
            {weatherData && (
              <div className="one-home-weather-compact" aria-label={isZh ? '实时天气' : 'Live weather'}>
                <HomeWeatherCard data={weatherData} lang={lang} proverbAr="" proverbSub="" />
              </div>
            )}
          </aside>
        </section>

        <section className="one-home-spaces" aria-label={isZh ? '核心空间' : 'Core spaces'}>
          <div className="one-home-section-heading">
            <div>
              <span className="one-home-section-index">01 / SPACES</span>
              <h2>{isZh ? '你的空间' : lang === 'ar' ? 'مساحاتك' : 'Your spaces'}</h2>
            </div>
            <span className="one-home-section-note">{isZh ? '四个入口 · 一个空间' : 'FOUR ENTRANCES · ONE SPACE'}</span>
          </div>

          <div className="one-home-feature-grid">
            {features
              .filter((feature) => ['library', 'ai', 'language', 'communication'].includes(feature.id))
              .map((feature, index) => {
                const Icon = feature.icon;
                return (
                  <button
                    key={feature.id}
                    type="button"
                    onClick={feature.action}
                    className="one-home-feature-card"
                    aria-label={feature.title}
                  >
                    <span className="one-home-feature-topline">
                      <span>0{index + 1}</span>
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

        <section className="one-home-tools" aria-label={isZh ? '快捷工具' : 'Quick tools'}>
          <div className="one-home-tools-label">
            <span className="one-home-section-index">02 / TOOLS</span>
            <span>{isZh ? '快捷工具' : lang === 'ar' ? 'أدوات سريعة' : 'Quick tools'}</span>
          </div>
          {features.filter((feature) => feature.id === 'interpreter').map((feature) => {
            const Icon = feature.icon;
            return (
              <button key={feature.id} type="button" onClick={feature.action} className="one-home-tool-link">
                <Icon aria-hidden="true" />
                <span>{feature.title}</span>
                <ChevronRight aria-hidden="true" />
              </button>
            );
          })}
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

        <section className="one-home-reading-section">
          <div className="one-home-section-heading">
            <div>
              <span className="one-home-section-index">03 / READING</span>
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

        <footer className="one-home-footer">
          <span>ONE — ONE ORIGIN. BOUNDLESS CONNECTION.</span>
          <span>AMMAN · 2026</span>
        </footer>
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
