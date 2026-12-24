import React, { useEffect, useState } from 'react';

// 支持按钮：顶栏深浅切换旁边，点击打开赞赏码（2026-12-15 定版）。
export function SupportButton({ lang = 'zh' }: { lang?: string }) {
  const [open, setOpen] = useState(false);
  const label = lang === 'en' ? 'Support' : lang === 'ar' ? 'دعم' : '支持';

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="支持：打开赞赏码"
        title="支持"
        className="inline-flex h-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--hairline-strong)] bg-transparent px-2.5 text-[12px] font-normal tracking-[0.04em] text-[var(--ink-stone)] transition-colors hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] active:opacity-70 cursor-pointer whitespace-nowrap"
      >
        {label}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="燃灯同学的赞赏码"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-[#141413]/45 backdrop-blur-[2px] p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-[min(90vw,400px)] rounded-[12px] border border-[var(--hairline-strong)] bg-[var(--bg-paper)] p-5 text-center shadow-[0_20px_60px_rgba(20,20,19,0.18)]"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="atelier-serif-zh text-[14px] text-[var(--ink-primary)]">
                {lang === 'en' ? 'Support ONE' : lang === 'ar' ? 'دعم ONE' : '赞赏支持'}
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭赞赏码"
                className="inline-flex h-7 items-center rounded-[6px] border border-[var(--hairline-strong)] bg-transparent px-2.5 text-[12px] text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                {lang === 'en' ? 'Close' : lang === 'ar' ? 'إغلاق' : '关闭'}
              </button>
            </div>
            <img
              src="/donation-qr.jpg"
              alt="燃灯同学的微信赞赏码：维护网站"
              className="block w-full h-auto rounded-[8px] border border-[var(--hairline)]"
            />
            <p className="mt-3 text-[13px] tracking-[0.02em] text-[var(--ink-stone)]">
              {lang === 'en' ? 'Scan to support website maintenance' : '扫码赞赏，支持燃灯同学维护网站'}
            </p>
          </div>
        </div>
      )}
    </>
  );
}
