import React, { useEffect, useState } from 'react';

// 赞赏横幅：庭院主页顶部、顶栏下方，全站唯一一处。
// 文案滚动展示，点横幅弹出赞赏码大图；点“暂停”可停下滚动。
const TEXT = '网站一直免费开放 · 维护需要成本 · 愿行善者可扫码赞赏，支持燃灯同学';

export function DonationBanner() {
  const [open, setOpen] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open ]);

  return (
    <div style={{ marginBottom: '0.75rem' }}>
      <style>{`
        @keyframes one-donation-scroll {
          from { transform: translateX(0); }
          to { transform: translateX(-50%); }
        }
        @media (prefers-reduced-motion: reduce) {
          .one-donation-track { animation: none !important; }
        }
      `}</style>
      <div
        role="region"
        aria-label="赞赏横幅"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          background: '#f4f3f0',
          border: '1px solid #d9d7d2',
          borderRadius: '12px',
          padding: '0.5rem 0.625rem',
        }}
      >
        <span
          aria-hidden="true"
          style={{
            flexShrink: 0,
            width: '8px',
            height: '8px',
            borderRadius: '50%',
            background: '#B8381F',
          }}
        />
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="打开赞赏码"
          style={{
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            textAlign: 'left',
            background: 'transparent',
            border: 0,
            padding: 0,
            cursor: 'pointer',
          }}
        >
          <span
            className="one-donation-track"
            style={{
              display: 'inline-flex',
              animation: 'one-donation-scroll 30s linear infinite',
              animationPlayState: paused ? 'paused' : 'running',
              fontSize: '0.9375rem',
              lineHeight: 1.5,
              color: '#2b2a28',
              letterSpacing: '0.02em',
            }}
          >
            <span style={{ paddingRight: '2.5rem' }}>{TEXT}</span>
            <span style={{ paddingRight: '2.5rem' }} aria-hidden="true">{TEXT}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setPaused((v) => !v)}
          aria-label={paused ? '继续滚动' : '暂停滚动'}
          style={{
            flexShrink: 0,
            background: 'transparent',
            border: '1px solid #c9c6c0',
            borderRadius: '999px',
            padding: '0.2rem 0.6rem',
            fontSize: '0.75rem',
            lineHeight: 1.5,
            color: '#6b6862',
            cursor: 'pointer',
          }}
        >
          {paused ? '继续' : '暂停'}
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
