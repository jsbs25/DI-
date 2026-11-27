import React from 'react';

/** 「正在干活」指示：三个点依次跳动（文字聊天、语音、小浏览器共用） */
export const WorkingDots: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span className={`inline-flex items-end gap-[3px] ${className}`} aria-hidden="true">
    {[0, 1, 2].map((i) => (
      <span
        key={i}
        className="h-[5px] w-[5px] rounded-full bg-current animate-bounce"
        style={{ animationDelay: `${i * 160}ms`, animationDuration: '900ms' }}
      />
    ))}
  </span>
);
