import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  GraduationCap,
  Languages,
  MessageCircle,
  Terminal,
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
import { DonationBanner } from './DonationBanner.tsx';
// 每日单词舞台（含 240 词词库）懒加载拆出首屏主包：入口包体积不增，舞台 chunk 到达后无缝替换占位
const DailyWordsStage = lazy(() =>
  import('./DailyWordsStage.tsx').then((m) => ({ default: m.DailyWordsStage })),
);
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { TextReveal, SegmentedControl, BreathOrb, TiltCard } from '../ui/interactions.tsx';
import { useConsistentCompanionEdition } from '../ai/companionEditions.ts';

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
  const [companionEdition] = useConsistentCompanionEdition(
    currentUser?.memberNumber,
    Boolean(currentUser?.isBoss),
  );
  const [homeChatText, setHomeChatText] = useState('');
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
  };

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
  // 一周天气预报卡（2026-12-03 Boss 定版）：同一接口的 daily 7 天数据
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

  // 五大功能卡：真实入口直达现有模块（页签 id 与 HomeBottomNav/App 一致）
  const features = [
    {
      id: 'library',
      icon: BookOpen,
      title: isZh ? '书库' : lang === 'ar' ? 'المكتبة' : 'Our Library',
      sub: isZh ? '阅读 · 知识' : lang === 'ar' ? 'القراءة والمعرفة' : 'Read · Knowledge',
      action: () => onSelectTab('library'),
    },
    {
      id: 'language',
      icon: GraduationCap,
      title: isZh ? '语言中心' : lang === 'ar' ? 'اللغات' : 'Language',
      sub: isZh ? '课程 · 陪练 · 考试' : lang === 'ar' ? 'دروس وتدريب وامتحان' : 'Learn · Practice · Exam',
      action: () => onSelectTab('arabic-learning'),
    },
    {
      id: 'garden',
      icon: MessageCircle,
      title: isZh ? '通讯中心' : lang === 'ar' ? 'التواصل' : 'Garden',
      sub: badgeCount > 0 ? (isZh ? `${badgeCount} 条未读` : `${badgeCount} unread`) : isZh ? '消息 · 通话' : 'Messages · Calls',
      action: () => onSelectTab('chat'),
    },
    {
      id: 'ai',
      icon: Terminal,
      title: 'One AI',
      sub: isZh ? '陪你学' : lang === 'ar' ? 'رفيق الدراسة' : 'Your companion',
      action: () => onSelectTab('aihub'),
    },
    {
      id: 'interpreter',
      icon: Languages,
      title: isZh ? '实时翻译' : lang === 'ar' ? 'الترجمة الفورية' : 'Live Translate',
      sub: isZh ? '实时口译 · 双语 PDF' : lang === 'ar' ? 'ترجمة فورية و PDF' : 'Real-Time · Bilingual PDF',
      action: () => onSelectTab('interpreter'),
    },
  ].filter((f) => !(f.id === 'garden' && !currentUser));
  // 2026-12-11 游客藏通讯：游客不显示庭院通讯中心卡（登录后恢复）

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
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const dateSmall = isZh
    ? `${weekdayZh} · ${clock}`
    : lang === 'ar'
      ? `${clock}`
      : `${weekdayEn} · ${clock}`;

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
      className="relative min-h-[100dvh] w-full overflow-x-clip"
      style={{
        background: pinkTheme ? 'var(--i2-pink-bg)' : 'transparent',
        color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)',
      }}
    >
      <div
        className="mx-auto w-full max-w-[720px] md:max-w-[860px] lg:max-w-[920px] px-4 sm:px-6"
        style={{
          paddingTop: 'calc(4.25rem + var(--one-safe-top, 0px))',
          paddingBottom: 'calc(7.5rem + var(--one-safe-bottom, 0px))',
        }}
      >
        {/* ── 赞赏横幅：顶栏下方，全站唯一一处 ── */}
        <DonationBanner />
        {/* ── 晨光：瑞士元信息条 + 大号轻字日期（描边月）+ 天气行 + 阿文书法（与定版预览一致） ── */}
        <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-[var(--i2-text-tertiary)]">
          <span>ONE 独一</span>
          <span>EST. 2026</span>
          <span>安曼 AMMAN</span>
        </div>
        <section className="i2-enter pt-5 pb-2" style={{ animationDelay: '100ms' }}>
          <div className="qh-bignum" style={{ color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}>
            {now.getDate()}
            <span className="font-mono text-[var(--i2-text-tertiary)]">.{now.getMonth() + 1}</span>
            <small style={{ fontSize: '1rem', letterSpacing: '0.08em', marginLeft: '0.5rem', color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-tertiary)' }}>{dateSmall}</small>
          </div>
          {weatherLine && <div className="qh-weather">{weatherLine}</div>}
          <div style={{ opacity: verseFading ? 0 : 1, transition: 'opacity 400ms ease' }}>
            <p className="qh-arabic mt-4" style={{ fontSize: '1.6rem', color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}>
              {/* Interactions 36 · 12 Text Reveal：谚语轮换时逐词揭示（key 随谚语变重播） */}
              {verse.ar}
            </p>
            <p className="mt-1" style={{ fontSize: '0.8125rem', letterSpacing: '0.08em', textAlign: 'right', color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>
              {isZh ? verse.zh : lang === 'ar' ? '' : verse.en}
            </p>
          </div>
        </section>

        {/* ── 主人卡：活体伙伴旁是每日单词舞台（Boss 2026-11-30 定版，去问候废话换 20 词轮播） ── */}
        <section className="i2-enter pt-4 pb-6" style={{ animationDelay: '200ms' }}>
          <div className="i2-glass flex items-center gap-4 p-4" style={{ borderRadius: '12px' }}>
            <button
              type="button"
              onClick={() => openAiChat('', true)}
              aria-label={isZh ? '和 ONE AI 说话' : 'Talk to ONE AI'}
              className="i2-pressable shrink-0 cursor-pointer rounded-full"
              style={{ position: 'relative' }}
            >
              <CompanionAvatar edition={companionEdition} size={88} phase="idle" livePortrait />
              {/* Interactions 36 · 04 Breath Orb：伙伴在线呼吸核心点 */}
              <span className="absolute bottom-0.5 right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--i2-surface)] bg-emerald-500" aria-hidden="true" />
            </button>
            <Suspense fallback={<div className="min-w-0 flex-1" style={{ minHeight: 118 }} aria-hidden="true" />}>
              <DailyWordsStage pinkTheme={pinkTheme} lang={lang} />
            </Suspense>
          </div>
          {/* 笔锋分隔线 + 语言切换三颗药丸（切语言整套字体随之切换） */}
          <div className="my-3 h-px bg-[var(--i2-border)]" aria-hidden="true" />
          {onSelectLang && (
            /* Interactions 36 · 09 Segmented：语言切换滑移胶囊（切语言整套字体随之切换） */
            <div role="group" aria-label={isZh ? '语言切换' : 'Language'} style={{ display: 'flex', justifyContent: 'center' }}>
              <SegmentedControl
                value={lang}
                onChange={(v) => onSelectLang(v as typeof lang)}
                options={[{ value: 'zh', label: '中文' }, { value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]}
              />
            </div>
          )}
          {/* 唯一指令输入框（定版预览）：一点/一打字就顺滑变成 AI 中心聊天框，内容带过去 */}
          {/* 2026-12-03 Boss 定版：主页指令输入卡摘渲染（代码保留不删，AI 中心自己的输入框不受影响） */}
          {false && (
          <div
            className="i2-glass mt-3 px-4 py-3.5"
            style={{ borderRadius: '12px' }}
          >
            <div className="flex items-center gap-2.5">
              <Terminal className="h-4 w-4 shrink-0" style={{ color: 'var(--i2-text-secondary)' }} />
              <input
                type="text"
                value={homeChatText}
                onFocus={() => openAiChat(homeChatText)}
                onChange={(e) => {
                  setHomeChatText(e.target.value);
                  if (e.target.value) openAiChat(e.target.value);
                }}
                placeholder={isZh ? '说一句话，剩下的交给我…' : lang === 'ar' ? 'قل جملة واحدة، والباقي عليّ…' : 'Say one thing — leave the rest to me…'}
                aria-label={isZh ? '和 AI 伙伴聊天' : 'Chat with your AI companion'}
                className="i2-text-subheadline min-w-0 flex-1 bg-transparent outline-none"
                style={{ color: 'var(--i2-text)' }}
              />
            </div>
            <div className="qh-command-acts">
              <button type="button" onClick={() => openAiChat('')}>{isZh ? '查资料' : lang === 'ar' ? 'ابحث' : 'Research'}</button>
              <button type="button" onClick={() => onSelectTab('arabic-learning')}>{isZh ? '学阿拉伯语' : lang === 'ar' ? 'تعلّم العربية' : 'Learn Arabic'}</button>
              <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('one-open-command-palette'))}>{isZh ? '找本书' : lang === 'ar' ? 'ابحث عن كتاب' : 'Find a book'}</button>
              <button type="button" onClick={() => (onOpenCallCenter ? onOpenCallCenter() : onSelectTab('chat'))}>{isZh ? '打电话' : lang === 'ar' ? 'اتصل' : 'Call'}</button>
            </div>
          </div>
          )}
        </section>

        {/* ── ONE Search：主页统一互联网入口，只对 001/002 显示 ── */}
        {canUseBrowser && (
        <section className="i2-enter mt-1" style={{ animationDelay: '250ms' }} aria-label={isZh ? '搜索互联网' : 'Search the web'}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              openWebSearch(webSearchQuery);
            }}
            className="i2-glass flex items-center gap-3 p-2.5"
            style={{ borderRadius: '10px' }}
          >
            <Search className="h-5 w-5 shrink-0" style={{ color: 'var(--i2-text-secondary)' }} aria-hidden="true" />
            <input
              type="search"
              value={webSearchQuery}
              onChange={(e) => setWebSearchQuery(e.target.value)}
              placeholder={isZh ? '搜索互联网，或输入网址…' : lang === 'ar' ? 'ابحث في الإنترنت أو أدخل عنوان موقع…' : 'Search the web or enter a website…'}
              aria-label={isZh ? '搜索互联网或输入网址' : 'Search the web or enter a website'}
              className="i2-text-body min-w-0 flex-1 bg-transparent outline-none"
              style={{ color: 'var(--i2-text)', minHeight: 42 }}
              autoComplete="off"
              enterKeyHint="search"
            />
            <button
              type="submit"
              disabled={!webSearchQuery.trim()}
              className="i2-pressable shrink-0 rounded-full px-4 py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40"
              style={{ background: accent, color: 'var(--i2-on-brand, #fff)' }}
            >
              {isZh ? '搜索' : lang === 'ar' ? 'بحث' : 'Search'}
            </button>
          </form>
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={openOneWeb}
              className="i2-pressable inline-flex min-h-9 items-center gap-2 rounded-full px-3 text-xs font-medium"
              style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}
            >
              <Globe className="h-4 w-4" aria-hidden="true" />
              {isZh ? '打开 ONE 浏览器' : lang === 'ar' ? 'افتح متصفح ONE' : 'Open ONE Browser'}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </section>
        )}

        {/* ONE Browser：主入口，只对 001/002 显示 */}
        {canUseBrowser && (
        <button
          type="button"
          onClick={openOneWeb}
          className="i2-card i2-pressable mt-3 flex w-full items-center gap-3.5 rounded-xl p-4 text-left cursor-pointer"
          aria-label={isZh ? '打开 ONE 浏览器' : 'Open ONE Browser'}
        >
          <span className="i2-glass flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl" style={{ color: accent }}>
            <Globe className="h-6 w-6" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="i2-text-headline block font-semibold">{isZh ? 'ONE 浏览器' : lang === 'ar' ? 'متصفح ONE' : 'ONE Browser'}</span>
            <span className="i2-text-footnote mt-0.5 block" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>
              {isZh ? '直接打开网址 · 多标签浏览 · 原网页优先' : lang === 'ar' ? 'افتح المواقع وتصفح بعلامات متعددة' : 'Open websites · Tabs · Original pages'}
            </span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0" style={{ color: 'var(--i2-text-tertiary)' }} />
        </button>
        )}

        {/* 首页常用空间：核心功能必须真实可见，不依赖隐藏的旧卡片区 */}
        <section className="i2-enter mt-6" style={{ animationDelay: '300ms' }} aria-label={isZh ? '常用空间' : 'Core spaces'}>
          <div className="mb-3 flex items-baseline gap-2.5">
            <h2 className="font-semibold text-[var(--i2-text)]" style={{ fontSize: '1.05rem', letterSpacing: '0.1em' }}>{isZh ? '常用空间' : lang === 'ar' ? 'المساحات' : 'Your Spaces'}</h2>
            <span className="ml-auto font-mono text-[11px] uppercase tracking-wider text-[var(--i2-text-tertiary)]">{isZh ? 'SPACES' : 'ONE'}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {features.map((feature) => {
              const Icon = feature.icon;
              return (
                <button
                  key={feature.id}
                  type="button"
                  onClick={feature.action}
                  className="i2-card i2-pressable group flex min-h-[124px] flex-col items-start justify-between gap-3 rounded-xl p-3.5 text-left cursor-pointer transition-colors hover:bg-[var(--i2-fill-secondary)] sm:min-h-[136px] sm:p-4"
                  style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
                >
                  <span className="i2-glass flex h-9 w-9 items-center justify-center rounded-xl" style={{ color: accent }}>
                    <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <span className="block min-w-0 w-full">
                    <span className="i2-text-body block truncate font-semibold">{feature.title}</span>
                    <span className="i2-text-caption1 mt-1 block truncate" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>{feature.sub}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 天气仅在真实数据可用时显示，不留下空版块 */}
        {weatherDaily.length > 0 && (
        <section className="i2-enter mt-7" style={{ animationDelay: '350ms' }} aria-label={isZh ? '天气预报' : 'Weather forecast'}>
          <div className="flex items-baseline gap-2.5 mb-3">
            <h2 className="font-semibold text-[var(--i2-text)]" style={{ fontSize: '1.05rem', letterSpacing: '0.12em' }}>{isZh ? '天气预报' : lang === 'ar' ? 'الطقس' : 'Weather'}</h2>
            <span className="ml-auto font-mono text-[11px] uppercase tracking-wider text-[var(--i2-text-tertiary)]">Forecast</span>
          </div>
          
          {/* 一周天气预报卡：真实数据（/api/environment/weather 的 daily 7 天，Open-Meteo）；取不到就不显示，不编造 */}
          {weatherDaily.length > 0 && (
            <div className="i2-glass p-4" style={{ borderRadius: '12px' }}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="i2-text-headline" style={{ fontWeight: 500 }}>
                  {isZh ? (weatherLoc.split(' · ').pop()?.trim() || weatherLoc) : (weatherLoc.split(',')[0]?.trim() || weatherLoc)}
                </span>
                {weatherLine && (
                  <span className="i2-text-footnote" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>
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
                    <div key={d.date} className="flex flex-col items-center gap-1 py-1.5" style={i === 0 ? { background: accentSoft, borderRadius: '12px' } : undefined}>
                      <span className="i2-text-caption1" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>{dayLabel}</span>
                      <span className="i2-text-caption1" style={{ color: pinkTheme ? 'var(--i2-pink-text-tertiary, var(--i2-text-tertiary))' : 'var(--i2-text-tertiary)' }}>{`${dt.getMonth() + 1}/${dt.getDate()}`}</span>
                      <span className="i2-text-footnote text-center" style={{ lineHeight: 1.25 }}>{isZh || lang === 'ar' ? d.conditionZh : d.conditionEn}</span>
                      <span className="i2-text-footnote" style={{ fontWeight: 600 }}>{Math.round(d.tempMaxC)}°</span>
                      <span className="i2-text-caption1" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>{Math.round(d.tempMinC)}°</span>
                      <span className="i2-text-caption1" style={{ color: 'var(--i2-text-tertiary)', minHeight: '1em' }}>
                        {d.precipProbMaxPct != null && d.precipProbMaxPct > 0 ? `${d.precipProbMaxPct}%` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {false && (
          <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {features.slice(0, 4).map((f, i) => {
              const Icon = f.icon;
              return (
                /* Interactions 36 · 13 Tilt Card：房间卡指针倾斜 */
                <div key={f.id}>
                <button
                  type="button"
                  onClick={f.action}
                  className={`qh-room i2-pressable ${roomClasses[i]} flex min-h-[128px] md:min-h-[148px] lg:min-h-[132px] w-full flex-col justify-between p-3.5 cursor-pointer`}
                >
                  <Icon className="h-5 w-5" style={{ position: 'relative', zIndex: 1, opacity: 0.9 }} />
                  <span className="qh-room-label">
                    <span className="i2-text-headline" style={{ fontWeight: 500, color: 'var(--i2-on-metal, #26292E)' }}>{f.title}</span>
                    <span className="i2-text-footnote" style={{ color: 'rgba(38, 41, 46, 0.78)' }}>{f.sub}</span>
                  </span>
                </button>
                </div>
              );
            })}
          </div>
          {/* 圆形玻璃快捷入口 */}
          <div className="mt-5 flex items-start justify-between px-1">
            {[
              { icon: BookOpen, label: isZh ? '晨读' : 'Read', action: () => onSelectTab('library') },
              { icon: GraduationCap, label: isZh ? '专注' : 'Focus', action: () => onSelectTab('arabic-learning') },
              { icon: Terminal, label: isZh ? '问 AI' : 'Ask AI', action: () => openAiChat('') },
              { icon: MessageCircle, label: isZh ? '晚安' : 'Chat', action: () => onSelectTab('chat') },
            ].map((q) => {
              const QIcon = q.icon;
              return (
                <button
                  key={q.label}
                  type="button"
                  onClick={q.action}
                  className="i2-pressable flex flex-col items-center gap-1.5 cursor-pointer"
                >
                  <span className="qh-quick-circle">
                    <QIcon className="h-5 w-5" />
                  </span>
                  <span className="i2-text-caption1" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>{q.label}</span>
                </button>
              );
            })}
          </div>
          </>
          )}
        </section>
        )}

        {/* ── 学习总结（现行定版玻璃牌入口，文字不变） ── */}
        <section className="i2-enter mt-5" style={{ animationDelay: '400ms' }}>
          <button
            type="button"
            onClick={() => setStudyBoardOpen(true)}
            className="i2-glass i2-pressable flex w-full items-center gap-3.5 p-4 text-left cursor-pointer"
            style={{ borderRadius: 'var(--i2-radius-card-lg)' }}
          >
            <span
              className="i2-glass flex h-10 w-10 shrink-0 items-center justify-center"
              style={{ borderRadius: '12px', color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}
            >
              <ClipboardList className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="i2-text-headline block" style={{ fontWeight: 500 }}>{isZh ? '学习总结' : lang === 'ar' ? 'ملخص الدراسة' : 'Study Summary'}</span>
              <span
                className="i2-text-footnote block"
                style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}
              >
                {isZh ? '今日进度 · 阅读 · 语言' : 'Today · Reading · Language'}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--i2-text-tertiary)' }} />
          </button>
        </section>

        {/* ── 最近活动：最近通信（真实数据）；无数据时空状态，不编造 ── */}
        <section className="i2-enter mt-8" style={{ animationDelay: '500ms' }} aria-label={isZh ? '最近活动' : 'Recent activity'}>
          <div className="flex items-baseline gap-2.5 mb-3">
            <h2 className="font-semibold text-[var(--i2-text)]" style={{ fontSize: '1.05rem', letterSpacing: '0.08em' }}>{isZh ? '最近活动' : lang === 'ar' ? 'النشاط الأخير' : 'Recent Activity'}</h2>
          </div>
          {recentLoading && recentConversations.length === 0 ? (
            <div className="i2-card-grouped overflow-hidden" aria-hidden="true" style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}>
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3" style={i > 0 ? { borderTop: '1px solid var(--i2-separator)' } : undefined}>
                  <span className="i2-skeleton h-9 w-9 shrink-0" style={{ borderRadius: '999px' }} />
                  <span className="i2-skeleton h-4 flex-1" />
                  <span className="i2-skeleton h-4 w-10 shrink-0" />
                </div>
              ))}
            </div>
          ) : recentConversations.length > 0 ? (
            <div className="i2-card-grouped overflow-hidden" style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}>
              {recentConversations.map((c, i) => {
                const name = (c as { title?: string }).title || (c as { name?: string }).name || (isZh ? '会话' : 'Conversation');
                const unread = Number(c.unreadCount || 0);
                return (
                  <button
                    key={c.id ?? i}
                    type="button"
                    onClick={() => (onOpenConversation && c.id ? onOpenConversation(String(c.id)) : onSelectTab('chat'))}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left cursor-pointer transition-colors duration-150 hover:bg-[var(--i2-fill-secondary)] active:bg-[var(--i2-fill)]"
                    style={i > 0 ? { borderTop: '1px solid var(--i2-separator)' } : undefined}
                  >
                    <span
                      className="i2-glass flex h-9 w-9 shrink-0 items-center justify-center"
                      style={{ borderRadius: '999px', color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}
                    >
                      <MessageCircle className="h-4.5 w-4.5" />
                    </span>
                    <span className="i2-text-body min-w-0 flex-1 truncate">{name}</span>
                    {unread > 0 && (
                      <span
                        className="i2-text-caption1 shrink-0 rounded-full px-2 py-0.5"
                        style={{ background: accent, color: 'var(--i2-on-brand, #fff)' }}
                      >
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                    <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--i2-text-tertiary)' }} />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="i2-card p-5 text-center" style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}>
              <p className="i2-text-subheadline" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>
                {isZh ? '还没有最近活动，去读一本书、学一课、听首歌吧。' : lang === 'ar' ? 'لا يوجد نشاط أخير بعد.' : 'No recent activity yet — read a book, take a lesson, or play a song.'}
              </p>
            </div>
          )}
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
      {/* 底部导航已提升为全站常驻（App 统一挂载 HomeBottomNav，阶段 3），主页不再单独渲染 */}
    </main>
  );
};
