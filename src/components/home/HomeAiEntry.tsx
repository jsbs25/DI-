import React, { useState } from 'react';
import { ArrowUp, Sparkles } from 'lucide-react';

/**
 * ONE NEXT §5B 首页 AI 入口区：紧凑玻璃输入框 + 快捷动作。
 * 提交后直达 AI 中心并自动发送（one-open-ai-chat 带 prompt，AIHub 监听接手）。
 */

export const HomeAiEntry: React.FC<{ isZh: boolean; lang: string; pinkTheme?: boolean }> = ({ isZh, lang, pinkTheme }) => {
  const [text, setText] = useState('');

  const send = (prompt: string) => {
    const clean = prompt.trim();
    if (!clean) return;
    try {
      sessionStorage.setItem('one-pending-ai-prompt', clean);
    } catch {}
    window.dispatchEvent(new CustomEvent('one-open-ai-chat', { detail: { prompt: clean } }));
    setText('');
  };

  const quickActions = isZh
    ? ['查一下约旦今天的新闻', '教我一句阿拉伯语', '放首歌', '总结我最近读的书']
    : lang === 'ar'
      ? ['أخبار الأردن اليوم', 'علّمني عبارة عربية', 'شغّل أغنية']
      : ['Check today’s news in Jordan', 'Teach me an Arabic phrase', 'Play a song', 'Summarize my recent reading'];

  return (
    <section className="i2-fade-in mt-5" aria-label={isZh ? '问 ONE AI' : 'Ask ONE AI'}>
      <div
        className="flex items-center gap-2 rounded-full border py-1.5 pl-4 pr-1.5"
        style={{
          background: pinkTheme ? 'var(--i2-pink-surface)' : 'var(--i2-glass-bg, var(--i2-surface))',
          borderColor: pinkTheme ? 'var(--i2-pink-border)' : 'var(--i2-glass-border, var(--i2-border))',
          backdropFilter: 'blur(28px) saturate(185%)',
          WebkitBackdropFilter: 'blur(28px) saturate(185%)',
          boxShadow: 'inset 0 1px 0 var(--i2-glass-highlight, rgba(255,255,255,0.6))',
        }}
      >
        <Sparkles className="h-4 w-4 shrink-0" style={{ color: pinkTheme ? 'var(--i2-pink-strong)' : 'var(--i2-brand)' }} aria-hidden="true" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              send(text);
            }
          }}
          placeholder={isZh ? '问 ONE AI，或交给我一件事…' : lang === 'ar' ? 'اسأل ONE AI…' : 'Ask ONE AI, or give me a task…'}
          aria-label={isZh ? '问 ONE AI' : 'Ask ONE AI'}
          className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"
          style={{ color: pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)' }}
        />
        <button
          type="button"
          onClick={() => send(text)}
          disabled={!text.trim()}
          aria-label={isZh ? '发送' : 'Send'}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full cursor-pointer disabled:opacity-35"
          style={{ background: pinkTheme ? 'var(--i2-pink-strong)' : 'var(--i2-brand)', color: 'var(--i2-on-brand, #fff)' }}
        >
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {quickActions.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => send(q)}
            className="rounded-full border px-3 py-1.5 text-[12.5px] cursor-pointer"
            style={{
              borderColor: pinkTheme ? 'var(--i2-pink-border)' : 'var(--i2-separator, var(--i2-border))',
              background: pinkTheme ? 'var(--i2-pink-surface)' : 'var(--i2-glass-bg, var(--i2-surface))',
              color: pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)',
            }}
          >
            {q}
          </button>
        ))}
      </div>
    </section>
  );
};
