import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  GraduationCap,
  MessageCircle,
  Music,
  Search,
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
import { HomeAiEntry } from './HomeAiEntry.tsx';
import { HomeActivityFeed } from './HomeActivityFeed.tsx';

// One Interface 2.0 阶段 2：主页去 3D（不再挂载 ParadiseWorld3D），
// 改为二维干净界面五区：问候/欢迎 → 五大功能卡 → 最近活动 → 学习总结 → 底部导航。
// 入口全部复用现有页签切换（onSelectTab）与既有事件，只换皮不换芯。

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
  unreadCommCount,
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

  return (
    <main
      className="relative min-h-[100dvh] w-full overflow-x-clip"
      style={{
        background: pinkTheme ? 'var(--i2-pink-bg)' : 'var(--i2-bg)',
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
        {/* ── 欢迎区：时间问候 + One / One world. One connection. ── */}
        <section className="i2-fade-in pt-2 pb-6">
          <p className="i2-text-subheadline" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>
            {greeting}{displayName ? `，${displayName}` : ''}
          </p>
          <h1 className="i2-text-display mt-2" style={{ color: accent }}>One</h1>
          <p className="i2-text-title3 mt-1" style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}>
            One world. One connection.
          </p>
          {/* 简洁搜索入口：复用全局命令面板 */}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('one-open-command-palette'))}
            className="i2-glass i2-pressable mt-5 flex w-full items-center gap-2.5 rounded-full px-4 py-2.5 text-left cursor-pointer"
            style={{ color: 'var(--i2-text-tertiary)' }}
          >
            <Search className="h-4 w-4 shrink-0" />
            <span className="i2-text-subheadline">{isZh ? '搜索书、课程、音乐…' : lang === 'ar' ? 'ابحث…' : 'Search books, lessons, music…'}</span>
          </button>
        </section>

        {/* ── ONE NEXT §5B：AI 入口区（提问/交任务直达 AI 中心） ── */}
        <HomeAiEntry isZh={isZh} lang={lang} pinkTheme={pinkTheme} />

        {/* ── 五大功能卡 ── */}
        <section className="i2-fade-in grid grid-cols-2 gap-3" aria-label={isZh ? '核心功能' : 'Core features'}>
          {features.map((f, i) => {
            const Icon = f.icon;
            const wide = i === features.length - 1;
            return (
              <button
                key={f.id}
                type="button"
                onClick={f.action}
                className={`i2-card i2-pressable flex flex-col items-start gap-3 p-4 text-left cursor-pointer ${wide ? 'col-span-2' : ''}`}
                style={pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined}
              >
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-full"
                  style={{ background: accentSoft, color: accent }}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="i2-text-headline block truncate">{f.title}</span>
                  <span
                    className="i2-text-footnote block truncate"
                    style={{ color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)' }}
                  >
                    {f.sub}
                  </span>
                </span>
              </button>
            );
          })}
        </section>

        {/* ── 学习总结（现行定版玻璃牌入口，文字不变） ── */}
        <section className="i2-fade-in mt-3">
          <button
            type="button"
            onClick={() => setStudyBoardOpen(true)}
            className="i2-glass i2-pressable flex w-full items-center gap-3 p-4 text-left cursor-pointer"
            style={{ borderRadius: 'var(--i2-radius-card)' }}
          >
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
              style={{ background: accentSoft, color: accent }}
            >
              <ClipboardList className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="i2-text-headline block">{isZh ? '学习总结' : lang === 'ar' ? 'ملخص الدراسة' : 'Study Summary'}</span>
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
        <section className="i2-fade-in mt-7" aria-label={isZh ? '最近活动' : 'Recent activity'}>
          <h2 className="i2-text-title3 mb-3">{isZh ? '最近活动' : lang === 'ar' ? 'النشاط الأخير' : 'Recent Activity'}</h2>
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
                    className="flex w-full items-center gap-3 px-4 py-3 text-left cursor-pointer"
                    style={i > 0 ? { borderTop: '1px solid var(--i2-separator)' } : undefined}
                  >
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                      style={{ background: accentSoft, color: accent }}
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

        {/* ── ONE NEXT §5C：继续你的事（阅读进度/AI 对话/后台任务，真实数据） ── */}
        <HomeActivityFeed isZh={isZh} pinkTheme={pinkTheme} onOpenBook={onOpenBook} onSelectTab={onSelectTab} />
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
