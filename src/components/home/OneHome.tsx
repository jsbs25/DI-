import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  GraduationCap,
  MessageCircle,
  Music,
  Sparkles,
  ClipboardList,
  ChevronRight,
} from 'lucide-react';
import type {
  Conversation,
  CreatorArticle,
  GlobeCountryStat,
  GlobeUserNode,
  Language,
  Post,
  User,
  VideoItem,
} from '../../types/index.ts';
import { DailyStudyPlaque } from './DailyStudyPlaque.tsx';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { useConsistentCompanionEdition } from '../ai/companionEditions.ts';

// One Interface 2.0 阶段 2：主页去 3D（不再挂载 ParadiseWorld3D），
// 改为二维干净界面五区：问候/欢迎 → 五大功能卡 → 最近活动 → 学习总结 → 底部导航。
// 入口全部复用现有页签切换（onSelectTab）与既有事件，只换皮不换芯。

// 主页经文轮换库：短经文（阿拉伯语原文 + 中文译文 + 英文译文），每 5 分钟随机换一句
const HOME_VERSES: { ar: string; zh: string; en: string }[] = [
  { ar: 'إِنَّ مَعَ الْعُسْرِ يُسْرًا', zh: '困难与容易，确实相伴。', en: 'Indeed, with hardship comes ease.' },
  { ar: 'أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ', zh: '真的，一切心境因记念真主而安静。', en: 'Verily, in the remembrance of Allah do hearts find rest.' },
  { ar: 'وَقُل رَّبِّ زِدْنِي عِلْمًا', zh: '你说：我的主啊，求你增加我的知识。', en: 'My Lord, increase me in knowledge.' },
  { ar: 'إِنَّ اللَّهَ مَعَ الصَّابِرِينَ', zh: '真主确是与坚忍者同在的。', en: 'Indeed, Allah is with the patient.' },
  { ar: 'فَاذْكُرُونِي أَذْكُرْكُمْ', zh: '故你们当记念我，我就记念你们。', en: 'So remember Me; I will remember you.' },
  { ar: 'وَهُوَ مَعَكُمْ أَيْنَ مَا كُنتُمْ', zh: '无论你们在哪里，他是与你们同在的。', en: 'And He is with you wherever you are.' },
  { ar: 'رَّبِّ اشْرَحْ لِي صَدْرِي', zh: '我的主啊！求你使我的心情舒畅。', en: 'My Lord, expand for me my chest.' },
  { ar: 'حَسْبُنَا اللَّهُ وَنِعْمَ الْوَكِيلُ', zh: '真主使我们满足，他是优美的监护者。', en: 'Sufficient for us is Allah, and He is the best Disposer of affairs.' },
  { ar: 'وَمَن يَتَّقِ اللَّهَ يَجْعَل لَّهُ مَخْرَجًا', zh: '谁敬畏真主，他将为谁开辟一条出路。', en: 'And whoever fears Allah — He will make for him a way out.' },
  { ar: 'فَإِنِّي قَرِيبٌ', zh: '我确是临近的。', en: 'Indeed I am near.' },
  { ar: 'لَا يُكَلِّفُ اللَّهُ نَفْسًا إِلَّا وُسْعَهَا', zh: '真主只依各人的能力而加以责成。', en: 'Allah does not charge a soul except with that within its capacity.' },
  { ar: 'وَقَالَ رَبُّكُمُ ادْعُونِي أَسْتَجِبْ لَكُمْ', zh: '你们的主说：你们要祈祷我，我就应答你们。', en: 'Your Lord says: Call upon Me; I will respond to you.' },
  { ar: 'إِنَّ رَحْمَتَ اللَّهِ قَرِيبٌ مِّنَ الْمُحْسِنِينَ', zh: '真主的恩惠确是临近行善者的。', en: 'Indeed, the mercy of Allah is near to the doers of good.' },
  { ar: 'هُوَ الَّذِي أَنزَلَ السَّكِينَةَ فِي قُلُوبِ الْمُؤْمِنِينَ', zh: '他曾将宁静降在信士们的心中。', en: 'It is He who sent down tranquility into the hearts of the believers.' },
];

type Props = {
  lang: Language;
  currentUser: User | null;
  nodes: GlobeUserNode[];
  countries: GlobeCountryStat[];
  posts: Post[];
  videos: VideoItem[];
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

function greetingForHour(hour: number, lang: Language): string {
  if (lang === 'en') {
    if (hour < 5) return 'Good night';
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }
  if (lang === 'ar') {
    if (hour < 5) return 'ليلة سعيدة';
    if (hour < 12) return 'صباح الخير';
    if (hour < 18) return 'طاب يومك';
    return 'مساء الخير';
  }
  if (hour < 5) return '夜深了';
  if (hour < 12) return '早上好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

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
  const greeting = useMemo(() => greetingForHour(new Date().getHours(), lang), [lang]);
  const displayName = currentUser?.displayName || currentUser?.username || '';

  // 主页问候区就是聊天入口（Boss 2026-11-29 定版）：活体伙伴站在问候语旁，
  // 点伙伴/点输入框/一开始打字 → 顺滑进入 AI 中心对话，输入内容带过去。
  const [companionEdition] = useConsistentCompanionEdition(
    currentUser?.memberNumber,
    Boolean(currentUser?.isBoss),
  );
  const companionName = isZh ? companionEdition.name : companionEdition.nameEn;
  const [homeChatText, setHomeChatText] = useState('');
  const homeChatOpenedRef = React.useRef(false);
  const openAiChat = (text: string, withVoice = false) => {
    if (homeChatOpenedRef.current) return;
    homeChatOpenedRef.current = true;
    try {
      sessionStorage.setItem('eo-aihub-prefill', text);
    } catch {}
    window.dispatchEvent(new CustomEvent('one-open-ai-chat'));
    if (withVoice) {
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('one-open-live-companion-voice'));
      }, 350);
    }
  };

  // 天气行（Boss 定版预览）：真实天气 /api/environment/weather（Open-Meteo），
  // 定位优先已保存位置（与 3D 庭院同一 localStorage 键），否则浏览器时区（服务端按时区映射城市）。
  const [weatherLine, setWeatherLine] = useState<string | null>(null);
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
      title: pinkTheme ? '小小的书库' : isZh ? '燃灯书库' : lang === 'ar' ? 'المكتبة' : 'Our Library',
      sub: isZh ? '阅读 · 知识' : lang === 'ar' ? 'القراءة والمعرفة' : 'Read · Knowledge',
      action: () => onSelectTab('library'),
    },
    {
      id: 'language',
      icon: GraduationCap,
      title: pinkTheme ? '小小的语言中心' : isZh ? '语言中心' : lang === 'ar' ? 'اللغات' : 'Language',
      sub: isZh ? '课程 · 陪练 · 考试' : lang === 'ar' ? 'دروس وتدريب وامتحان' : 'Learn · Practice · Exam',
      action: () => onSelectTab('arabic-learning'),
    },
    {
      id: 'music',
      icon: Music,
      title: pinkTheme ? '小小的音乐馆' : isZh ? '音乐馆' : lang === 'ar' ? 'الموسيقى' : 'Music',
      sub: isZh ? '聆听 · 歌单' : lang === 'ar' ? 'استمع واستمتع' : 'Listen · Playlists',
      action: () => onSelectTab('venus'),
    },
    {
      id: 'garden',
      icon: MessageCircle,
      title: pinkTheme ? '小小的电话厅' : isZh ? '通讯中心' : lang === 'ar' ? 'التواصل' : 'Garden',
      sub: badgeCount > 0 ? (isZh ? `${badgeCount} 条未读` : `${badgeCount} unread`) : isZh ? '消息 · 通话' : 'Messages · Calls',
      action: () => onSelectTab('chat'),
    },
    {
      id: 'ai',
      icon: Sparkles,
      title: 'One AI',
      sub: isZh ? '智能伙伴' : lang === 'ar' ? 'مساعد ذكي' : 'Your companion',
      action: () => window.dispatchEvent(new CustomEvent('one-open-ai-chat')),
    },
  ];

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

  // 主页经文轮换：打开时随机一句，之后每 5 分钟随机换一句（不与上一句重复），淡入淡出
  const [verseIdx, setVerseIdx] = useState(() => Math.floor(Math.random() * HOME_VERSES.length));
  const [verseFading, setVerseFading] = useState(false);
  useEffect(() => {
    let fadeTimeout: ReturnType<typeof setTimeout> | undefined;
    const interval = setInterval(() => {
      setVerseFading(true);
      fadeTimeout = setTimeout(() => {
        setVerseIdx((prev) => {
          let next = prev;
          while (next === prev) next = Math.floor(Math.random() * HOME_VERSES.length);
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
  const verse = HOME_VERSES[verseIdx];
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
        className="mx-auto w-full max-w-[720px] px-4 sm:px-6"
        style={{
          paddingTop: 'calc(4.25rem + var(--one-safe-top, 0px))',
          paddingBottom: 'calc(7.5rem + var(--one-safe-bottom, 0px))',
        }}
      >
        {/* ── 晨光：瑞士元信息条 + 大号轻字日期（描边月）+ 天气行 + 阿文书法（与定版预览一致） ── */}
        <div className="qh-meta i2-enter">
          <span>ONE 独一</span>
          <span>EST. 2026</span>
          <span>安曼 AMMAN</span>
        </div>
        <section className="i2-enter pt-5 pb-2" style={{ animationDelay: '100ms' }}>
          <div className="qh-bignum" style={{ color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}>
            {now.getDate()}
            <span className="qh-outline-num">.{now.getMonth() + 1}</span>
            <small style={{ fontSize: '1rem', letterSpacing: '0.08em', marginLeft: '0.5rem', color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-tertiary)' }}>{dateSmall}</small>
          </div>
          {weatherLine && <div className="qh-weather">{weatherLine}</div>}
          <div style={{ opacity: verseFading ? 0 : 1, transition: 'opacity 400ms ease' }}>
            <p className="qh-arabic mt-4" style={{ fontSize: '1.6rem', color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}>
              {verse.ar}
            </p>
            <p className="qh-serif mt-1" style={{ fontSize: '0.8125rem', letterSpacing: '0.08em', textAlign: 'right', color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>
              {isZh ? verse.zh : lang === 'ar' ? '' : verse.en}
            </p>
          </div>
        </section>

        {/* ── 主人卡：活体伙伴站在问候语旁，问候区即聊天入口（Boss 定版） ── */}
        <section className="i2-enter pt-4 pb-6" style={{ animationDelay: '200ms' }}>
          <div className="i2-glass flex items-center gap-4 p-4" style={{ borderRadius: '24px' }}>
            <button
              type="button"
              onClick={() => openAiChat('', true)}
              aria-label={isZh ? `和${companionName}说话` : `Talk to ${companionName}`}
              className="i2-pressable shrink-0 cursor-pointer rounded-full"
            >
              <CompanionAvatar edition={companionEdition} size={88} phase="idle" livePortrait />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="qh-serif" style={{ fontSize: '1.7rem', lineHeight: 1.3, color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}>
                {greeting}{displayName ? <>，<span style={{ color: accent }}>{displayName}</span>。</> : '。'}
              </h1>
              <p className="i2-text-subheadline mt-1.5" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>
                {isZh
                  ? `我是${companionName}。庭院里都给你备好了，想先从哪儿开始？`
                  : lang === 'ar'
                    ? `أنا ${companionName}. كل شيء جاهز في الحديقة، من أين نبدأ؟`
                    : `I'm ${companionName}. Everything's ready in the courtyard — where shall we start?`}
              </p>
            </div>
          </div>
          {/* 笔锋分隔线 + 语言切换三颗药丸（切语言整套字体随之切换） */}
          <div className="qh-brushline" aria-hidden="true" />
          {onSelectLang && (
            <div className="qh-langsw" role="group" aria-label={isZh ? '语言切换' : 'Language'}>
              <button type="button" className={lang === 'zh' ? 'on' : ''} onClick={() => onSelectLang('zh')}>中文</button>
              <button type="button" className={lang === 'ar' ? 'on' : ''} onClick={() => onSelectLang('ar')}>العربية</button>
              <button type="button" className={lang === 'en' ? 'on' : ''} onClick={() => onSelectLang('en')}>English</button>
            </div>
          )}
          {/* 唯一指令输入框（定版预览）：一点/一打字就顺滑变成 AI 中心聊天框，内容带过去 */}
          <div
            className="i2-glass mt-3 px-4 py-3.5"
            style={{ borderRadius: '22px' }}
          >
            <div className="flex items-center gap-2.5">
              <Sparkles className="h-4 w-4 shrink-0" style={{ color: 'var(--i2-text-secondary)' }} />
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
              <button type="button" onClick={() => onSelectTab('venus')}>{isZh ? '放首歌' : lang === 'ar' ? 'شغّل أغنية' : 'Play music'}</button>
              <button type="button" onClick={() => (onOpenCallCenter ? onOpenCallCenter() : onSelectTab('chat'))}>{isZh ? '打电话' : lang === 'ar' ? 'اتصل' : 'Call'}</button>
            </div>
          </div>
        </section>

        {/* ── 庭院房间：大地色渐变房间卡 + 玻璃标签（借鉴参考图）+ 圆形玻璃快捷入口 ── */}
        <section className="i2-enter" style={{ animationDelay: '300ms' }} aria-label={isZh ? '核心功能' : 'Core features'}>
          <div className="flex items-baseline gap-2.5 mb-3">
            <span className="qh-index-no">01</span>
            <h2 className="qh-serif" style={{ fontSize: '1.05rem', letterSpacing: '0.12em' }}>{isZh ? '庭院' : lang === 'ar' ? 'الفناء' : 'Courtyard'}</h2>
            <span className="qh-en-label ml-auto">Rooms</span>
          </div>
          <hr className="qh-brush-rule mb-3" style={{ color: accent }} aria-hidden="true" />
          <div className="grid grid-cols-2 gap-3">
            {features.slice(0, 4).map((f, i) => {
              const Icon = f.icon;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={f.action}
                  className={`qh-room i2-pressable ${roomClasses[i]} flex min-h-[128px] flex-col justify-between p-3.5 cursor-pointer`}
                >
                  <Icon className="h-5 w-5" style={{ position: 'relative', zIndex: 1, opacity: 0.9 }} />
                  <span className="qh-room-label">
                    <span className="i2-text-headline" style={{ fontWeight: 500, color: '#ffffff' }}>{f.title}</span>
                    <span className="i2-text-footnote" style={{ color: 'rgba(255,255,255,0.88)' }}>{f.sub}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {/* 圆形玻璃快捷入口 */}
          <div className="mt-5 flex items-start justify-between px-1">
            {[
              { icon: BookOpen, label: isZh ? '晨读' : 'Read', action: () => onSelectTab('library') },
              { icon: GraduationCap, label: isZh ? '专注' : 'Focus', action: () => onSelectTab('arabic-learning') },
              { icon: Sparkles, label: isZh ? '问 AI' : 'Ask AI', action: () => openAiChat('') },
              { icon: Music, label: isZh ? '放松' : 'Music', action: () => onSelectTab('venus') },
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
        </section>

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
            <span className="qh-index-no">02</span>
            <h2 className="qh-serif" style={{ fontSize: '1.05rem', letterSpacing: '0.08em' }}>{isZh ? '最近活动' : lang === 'ar' ? 'النشاط الأخير' : 'Recent Activity'}</h2>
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
