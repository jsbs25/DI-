import React, { useState } from 'react';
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
import { ParadiseWorld3D } from '../paradise/ParadiseWorld3D.tsx';
import { HomeBottomNav } from './HomeBottomNav.tsx';
import { DailyStudyPlaque } from './DailyStudyPlaque.tsx';
import { getCompanionEdition, getMemberCompanionEdition, type MemberCompanionGender } from '../ai/companionEditions.ts';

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

export const OneHome: React.FC<Props> = ({
  lang,
  currentUser,
  conversations,
  onSelectTab,
  onOpenBook,
  immersive = false,
  onImmersiveChange,
  unreadCommCount,
}) => {
  // 001/002 专属 3D 散步伴侣 + 002 专属粉色庭院与粉色导航
  const companionEdition = getCompanionEdition(currentUser?.memberNumber);
  // 粉色跟账号走（妻子 002），不跟伴侣形象走——001/002 模型对调时粉色不跟错人
  const pinkTheme = currentUser?.memberNumber === '00002';
  // 坐在学习成绩牌子上的悬浮 AI：定制款用专属，普通会员用大众款（按已选性别）
  const plaqueCompanion = companionEdition ?? (() => {
    let gender: MemberCompanionGender | null = null;
    try {
      const saved = localStorage.getItem('eo-member-companion-gender') ?? localStorage.getItem('eo_companion_gender');
      if (saved === 'boy' || saved === 'girl') gender = saved;
    } catch { /* ignore */ }
    return getMemberCompanionEdition(gender);
  })();
  const [studyBoardOpen, setStudyBoardOpen] = useState(false);
  const convUnread = conversations.reduce((s, c) => s + Number(c.unreadCount || 0), 0);
  const badgeCount = Math.max(convUnread, Number(unreadCommCount || 0));

  return (
    <main className={`relative h-[var(--one-vvh,100dvh)] min-h-[100lvh] w-full overflow-hidden ${pinkTheme ? 'bg-[#2a0c1c]' : 'bg-[#0a1320]'}`}>
      <div className="absolute inset-0 h-full w-full overflow-hidden">
        <ParadiseWorld3D
          lang={lang}
          onSelectTab={onSelectTab}
          onOpenStudyBoard={() => setStudyBoardOpen(true)}
          immersive={immersive}
          onImmersiveChange={onImmersiveChange}
          pinkTheme={pinkTheme}
          companionId={null}
        />
      </div>
      <DailyStudyPlaque
        open={studyBoardOpen}
        onClose={() => setStudyBoardOpen(false)}
        lang={lang}
        onSelectTab={onSelectTab}
        onOpenBook={onOpenBook}
        chatMode={false}
      />
      {!immersive && (
        <HomeBottomNav
          lang={lang}
          currentTab="globe"
          onSelectTab={onSelectTab}
          unreadCommCount={badgeCount}
          pinkTheme={pinkTheme}
          companionEdition={plaqueCompanion}
          onOpenAiChat={() => window.dispatchEvent(new CustomEvent('one-open-ai-chat'))}
        />
      )}
    </main>
  );
};


