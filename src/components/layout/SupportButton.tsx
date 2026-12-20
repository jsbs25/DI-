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
        className="flex h-11 min-h-[44px] shrink-0 items-center rounded-full border border-[var(--one-v-hairline-strong)] px-3.5 text-[13px] font-medium text-[var(--one-v-ink)] transition hover:border-[var(--one-v-accent)] hover:text-[var(--one-v-accent)] active:scale-[0.96] cursor-pointer"
      >
        {label}
      </button>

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
              扫码赞赏，支持燃灯同学
            </p>
          </div>
        </div>
      )}
    </>
  );
}
