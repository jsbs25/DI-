import React, { useState } from 'react';
import { Clapperboard, MessageSquareText, Radio, X } from 'lucide-react';
import { ChatStream } from './ChatStream.tsx';
import { MediaJobCard } from './MediaJobCard.tsx';
import { LiveCompanionCore } from './LiveCompanionCore.tsx';

interface AiCoreStudioDrawerProps {
  isZh?: boolean;
  onClose: () => void;
  initialTab?: 'chat' | 'media' | 'companion';
}

export const AiCoreStudioDrawer: React.FC<AiCoreStudioDrawerProps> = ({
  isZh = true,
  onClose,
  initialTab = 'chat',
}) => {
  const [tab, setTab] = useState<'chat' | 'media' | 'companion'>(initialTab);
  const [isTemporary, setIsTemporary] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);

  return (
    <div className="flex h-full flex-col bg-[#FFFFFF] text-[#111827] dark:bg-[#0D0E10] dark:text-[#F3F4F6]">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#E5E7EB] px-3 dark:border-[#27272A]">
        <div className="flex items-center gap-1 rounded-xl bg-[#F3F4F6] p-0.5 dark:bg-[#17181C]">
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-colors ${
              tab === 'chat'
                ? 'bg-white text-[#111827] shadow-xs dark:bg-[#23252C] dark:text-[#F3F4F6]'
                : 'text-[#6B7280] hover:text-[#111827] dark:text-[#9CA3AF]'
            }`}
          >
            <MessageSquareText className="h-3.5 w-3.5 shrink-0" />
            <span>{isZh ? '流式核心' : 'Stream'}</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('media')}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-colors ${
              tab === 'media'
                ? 'bg-white text-[#111827] shadow-xs dark:bg-[#23252C] dark:text-[#F3F4F6]'
                : 'text-[#6B7280] hover:text-[#111827] dark:text-[#9CA3AF]'
            }`}
          >
            <Clapperboard className="h-3.5 w-3.5 shrink-0" />
            <span>{isZh ? '异步媒体' : 'Media'}</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('companion')}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-colors ${
              tab === 'companion'
                ? 'bg-white text-[#111827] shadow-xs dark:bg-[#23252C] dark:text-[#F3F4F6]'
                : 'text-[#6B7280] hover:text-[#111827] dark:text-[#9CA3AF]'
            }`}
          >
            <Radio className="h-3.5 w-3.5 shrink-0" />
            <span>{isZh ? '语音镜头伴读' : 'Companion'}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={isZh ? '关闭工作台' : 'Close'}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#17181C] dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1">
        {tab === 'chat' && (
          <ChatStream
            isZh={isZh}
            isTemporary={isTemporary}
            onToggleTemporary={setIsTemporary}
            conversationId={conversationId}
            onConversationIdChange={setConversationId}
          />
        )}
        {tab === 'media' && (
          <MediaJobCard
            isZh={isZh}
            isTemporary={isTemporary}
            conversationId={conversationId}
          />
        )}
        {tab === 'companion' && (
          <LiveCompanionCore isZh={isZh} isTemporary={isTemporary} />
        )}
      </div>
    </div>
  );
};
