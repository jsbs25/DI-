import React, { useEffect, useState } from 'react';

// 赞赏横幅：庭院主页顶部、顶栏下方，静止居中精简呈现，点击打开赞赏码大图。
const TEXT = '网站一直免费开放 · 维护需要成本 · 愿行善者可扫码赞赏，支持燃灯同学';

export function DonationBanner() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="mb-3">
      <div
        role="region"
        aria-label="赞赏横幅"
        className="mx-auto flex max-w-[680px] items-center justify-center gap-2.5 rounded-xl border border-stone-900/10 bg-[#f4f3f0]/90 px-3.5 py-2 backdrop-blur-sm dark:border-white/10 dark:bg-white/[0.04]"
      >
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full bg-[#B8381F]"
        />
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="打开赞赏码"
          className="min-w-0 truncate text-center text-[13px] sm:text-[14px] leading-snug text-[#2b2a28] dark:text-[#e7e5e0] hover:opacity-80 transition-opacity cursor-pointer"
        >
          {TEXT}
        </button>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="赞赏：打开赞赏码"
          className="shrink-0 rounded-full border border-[#B8381F] px-2.5 py-0.5 text-xs font-semibold text-[#B8381F] hover:bg-[#B8381F]/10 transition-colors cursor-pointer"
        >
          赞赏
        </button>
      </div>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="燃灯同学的赞赏码"
          onClick={() => setOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 80,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0, 0, 0, 0.62)',
            padding: '1rem',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'relative',
              width: 'min(88vw, 420px)',
              background: '#ffffff',
              borderRadius: '16px',
              padding: '1rem 1rem 0.75rem',
              textAlign: 'center',
            }}
          >
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭赞赏码"
              style={{
                position: 'absolute',
                top: '0.5rem',
                right: '0.5rem',
                background: '#f4f3f0',
                border: '1px solid #d9d7d2',
                borderRadius: '999px',
                padding: '0.3rem 0.75rem',
                fontSize: '0.8125rem',
                color: '#2b2a28',
                cursor: 'pointer',
              }}
            >
              关闭
            </button>
            <img
              src="/donation-qr.jpg"
              alt="燃灯同学的微信赞赏码：维护网站"
              style={{ width: '100%', height: 'auto', display: 'block', borderRadius: '8px' }}
            />
            <p style={{ margin: '0.625rem 0 0.25rem', fontSize: '0.9375rem', color: '#2b2a28' }}>
              网站一直免费开放，维护需要成本
            </p>
            <p style={{ margin: 0, fontSize: '0.8125rem', color: '#6b6862' }}>
              愿行善者可扫码赞赏，支持燃灯同学
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
