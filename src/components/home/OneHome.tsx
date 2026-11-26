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
  conversations,
  onSelectTab,
  onOpenBook,
  immersive = false,
  onImmersiveChange,
  unreadCommCount,
}) => {
  const [studyBoardOpen, setStudyBoardOpen] = useState(false);
  const convUnread = conversations.reduce((s, c) => s + Number(c.unreadCount || 0), 0);
  const badgeCount = Math.max(convUnread, Number(unreadCommCount || 0));

  return (
    <main className="relative h-[var(--one-vvh,100dvh)] min-h-[100lvh] w-full overflow-hidden bg-[#0a1320]">
      <div className="absolute inset-0 h-full w-full overflow-hidden">
        <ParadiseWorld3D
          lang={lang}
          onSelectTab={onSelectTab}
          onOpenStudyBoard={() => setStudyBoardOpen(true)}
          immersive={immersive}
          onImmersiveChange={onImmersiveChange}
        />
      </div>
      <DailyStudyPlaque
        open={studyBoardOpen}
        onClose={() => setStudyBoardOpen(false)}
        lang={lang}
        onSelectTab={onSelectTab}
        onOpenBook={onOpenBook}
      />
      {!immersive && (
        <HomeBottomNav
          lang={lang}
          currentTab="globe"
          onSelectTab={onSelectTab}
          unreadCommCount={badgeCount}
        />
      )}
    </main>
  );
};


