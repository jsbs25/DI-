import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Languages, Volume2, VolumeX, X } from 'lucide-react';
import type { InterpreterSegment } from '../../services/interpreter/types.ts';
import { groupConversationBubbles, hydrateFromHistorySegments } from '../../services/interpreter/transcriptStore.ts';

interface CompanionSessionMeta {
  id: string;
  title: string;
  myLanguage: string;
  otherLanguage: string;
  status: string;
}

const RTL_LANGS = new Set(['ar', 'he', 'fa', 'ur']);

export const CompanionViewer: React.FC<{ token: string; onExit: () => void }> = ({ token, onExit }) => {
  const [session, setSession] = useState<CompanionSessionMeta | null>(null);
  const [segments, setSegments] = useState<InterpreterSegment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [speakIncoming, setSpeakIncoming] = useState<boolean>(false);
  const lastSpokenIdRef = useRef<string>('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch(`/api/interpreter/companion/${encodeURIComponent(token)}/stream`);
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          setError(data?.error || '同传分享链接已失效或会话已结束。');
          return;
        }
        setError(null);
        setSession(data.session || null);
        const list: InterpreterSegment[] = Array.isArray(data.segments) ? data.segments : [];
        setSegments(list);

        if (speakIncoming && list.length > 0 && typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const newest = list[list.length - 1];
          if (newest.id !== lastSpokenIdRef.current && newest.translatedText) {
            lastSpokenIdRef.current = newest.id;
            try {
              window.speechSynthesis.cancel();
              const utt = new SpeechSynthesisUtterance(newest.translatedText);
              utt.lang = newest.targetLanguage || 'en';
              window.speechSynthesis.speak(utt);
            } catch {}
          }
        }
      } catch {
        if (active) setError('网络连接中断，正在重连…');
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1200);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [token, speakIncoming]);

  const bubbles = useMemo(() => {
    const store = hydrateFromHistorySegments(segments);
    const reconciled = store.orderedIds.map((id) => store.byId[id]).filter(Boolean);
    return groupConversationBubbles(reconciled, session?.otherLanguage || 'en', session?.myLanguage || 'zh');
  }, [segments, session?.myLanguage, session?.otherLanguage]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [bubbles.length]);

  const isRtl = (code: string) => RTL_LANGS.has(String(code || '').toLowerCase().split('-')[0]);

  return (
    <section className="mx-auto flex h-[calc(100dvh-var(--one-topbar-h)-var(--one-safe-top)-1rem)] w-full max-w-[860px] flex-col px-3 py-2 sm:px-5">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--i2-border)] pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-brand)]">
            <Languages className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-[var(--i2-text)]">实时同传字幕 · Live Companion</h1>
            <p className="truncate text-[11px] text-[var(--i2-text-secondary)]">
              {session ? `${session.myLanguage.toUpperCase()} ⇄ ${session.otherLanguage.toUpperCase()}` : '正在连接会话…'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSpeakIncoming((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-xs font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
          >
            {speakIncoming ? <Volume2 className="h-3.5 w-3.5 text-emerald-600" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span>{speakIncoming ? '语音播报开' : '静音字幕'}</span>
          </button>
          <button
            type="button"
            onClick={onExit}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            title="退出同传字幕"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>
      {error && (
        <div className="mt-2 shrink-0 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {error}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto py-3 space-y-3">
        {bubbles.length === 0 ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center text-sm text-[var(--i2-text-secondary)]">
            <p>已连接到实时同传房间</p>
            <p className="mt-1 text-xs opacity-75">对方开口说话后，译文将同步显示在这里</p>
          </div>
        ) : (
          bubbles.map((b) => {
            const isRight = b.side === 'right';
            return (
              <div key={b.bubbleId} className={`flex w-full ${isRight ? 'justify-end' : 'justify-start'}`}>
                <article
                  className={`max-w-[88%] rounded-2xl border px-4 py-3 ${
                    isRight
                      ? 'rounded-br-sm border-[var(--i2-brand)]/30 bg-[var(--i2-brand-soft)]'
                      : 'rounded-bl-sm border-[var(--i2-border)] bg-[var(--i2-surface)]'
                  }`}
                >
                  <p dir={isRtl(b.targetLanguage) ? 'rtl' : 'ltr'} className="text-lg sm:text-xl font-medium leading-relaxed text-[var(--i2-text)] whitespace-pre-wrap break-words">
                    {b.translatedText || b.sourceText}
                  </p>
                  {b.sourceText && b.translatedText && (
                    <p dir={isRtl(b.sourceLanguage) ? 'rtl' : 'ltr'} className="mt-2 border-t border-[var(--i2-border)]/70 pt-1.5 text-xs sm:text-sm leading-relaxed text-[var(--i2-text-secondary)] whitespace-pre-wrap break-words">
                      {b.sourceText}
                    </p>
                  )}
                </article>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
    </section>
  );
};
