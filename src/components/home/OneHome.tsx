import React from 'react';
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
};

export const OneHome: React.FC<Props> = ({
  lang,
  onSelectTab,
  immersive = false,
  onImmersiveChange,
}) => {
  return (
    <main
      className={`relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#17365c] ${
        immersive ? '' : 'pt-[calc(3rem+env(safe-area-inset-top))] sm:pt-[calc(3.25rem+env(safe-area-inset-top))]'
      }`}
    >
      <div className="relative min-h-0 flex-1 w-full overflow-hidden">
        <ParadiseWorld3D
          lang={lang}
          onSelectTab={onSelectTab}
          immersive={immersive}
          onImmersiveChange={onImmersiveChange}
        />
      </div>
      {!immersive && (
        <HomeBottomNav
          lang={lang}
          currentTab="globe"
          onSelectTab={onSelectTab}
        />
      )}
    </main>
  );
};


