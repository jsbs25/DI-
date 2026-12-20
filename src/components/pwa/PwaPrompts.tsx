import React, { useEffect, useState } from 'react';
import { RefreshCw, Share, SquarePlus, X } from 'lucide-react';
import type { Language } from '../../types/index.ts';

/**
 * Round2 P1：PWA 两个轻提示（玻璃只给控制层，沿用 ONE 设计令牌）。
 * 1) SwUpdatePrompt：新版本就绪提示条——main.tsx onNeedRefresh 派发 one-sw-need-refresh，
 *    用户点「刷新」才 updateSW(true)，不点不打扰；60 秒轮询检查保留在 main.tsx。
 * 2) IosInstallGuide：iOS Safari + 非 standalone 时出「分享 → 添加到主屏幕」图文引导。
 *    不首访就弹：第二次访问或停留 30 秒后才出；可关闭，关闭后 7 天不再弹（localStorage）。
 *    Android/桌面走 main.tsx 已有的 beforeinstallprompt 逻辑，本组件不碰。
 */

const IOS_GUIDE_DISMISSED_KEY = 'one-ios-install-guide-dismissed-at';
const IOS_VISIT_COUNT_KEY = 'one-ios-visit-count';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function isIosSafariNonStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  // 已添加到主屏幕（standalone）不再引导
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;
  return !standalone;
}

export const SwUpdatePrompt: React.FC<{ lang?: Language }> = ({ lang = 'zh' }) => {
  const [visible, setVisible] = useState(false);
  const isZh = lang === 'zh';

  useEffect(() => {
    const onNeedRefresh = () => setVisible(true);
    window.addEventListener('one-sw-need-refresh', onNeedRefresh);
    return () => window.removeEventListener('one-sw-need-refresh', onNeedRefresh);
  }, []);

  if (!visible) return null;

  return (
    <div
      className="i2-glass-strong fixed inset-x-3 bottom-[calc(var(--one-safe-bottom,0px)+0.75rem)] z-[115] mx-auto flex max-w-[520px] items-center gap-3 rounded-2xl border px-4 py-3 shadow-[0_12px_36px_rgba(3,12,28,0.22)]"
      role="status"
      aria-live="polite"
    >
      <RefreshCw className="h-4 w-4 shrink-0 text-[var(--color-one-accent)]" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-[13px] leading-snug text-[var(--color-one-text)]">
        {isZh ? '新版本已就绪，刷新后即可用上最新版。' : 'A new version is ready. Refresh to use the latest.'}
      </p>
      <button
        type="button"
        onClick={() => {
          const updateSW = (window as unknown as { __oneUpdateSW?: (reload?: boolean) => Promise<void> }).__oneUpdateSW;
          if (updateSW) void updateSW(true);
          else window.location.reload();
        }}
        className="inline-flex h-9 shrink-0 items-center rounded-xl bg-[var(--color-one-accent)] px-3.5 text-[13px] font-semibold text-white cursor-pointer"
      >
        {isZh ? '刷新' : 'Refresh'}
      </button>
      <button
        type="button"
        onClick={() => setVisible(false)}
        aria-label={isZh ? '稍后再说' : 'Later'}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--color-one-text-dim)] cursor-pointer"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
};

export const IosInstallGuide: React.FC<{ lang?: Language }> = ({ lang = 'zh' }) => {
  const [visible, setVisible] = useState(false);
  const isZh = lang === 'zh';

  useEffect(() => {
    if (!isIosSafariNonStandalone()) return;
    try {
      const dismissedAt = Number(window.localStorage.getItem(IOS_GUIDE_DISMISSED_KEY) || 0);
      if (dismissedAt && Date.now() - dismissedAt < SEVEN_DAYS_MS) return;
      const visits = Number(window.localStorage.getItem(IOS_VISIT_COUNT_KEY) || 0) + 1;
      window.localStorage.setItem(IOS_VISIT_COUNT_KEY, String(visits));
      if (visits >= 2) {
        setVisible(true);
        return;
      }
      // 首访不弹：停留 30 秒后才出
      const timer = window.setTimeout(() => setVisible(true), 30_000);
      return () => window.clearTimeout(timer);
    } catch {
      return undefined;
    }
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(IOS_GUIDE_DISMISSED_KEY, String(Date.now()));
    } catch {
      // localStorage 不可用时仅本次关闭
    }
    setVisible(false);
  };

  return (
    <div
      className="i2-glass-strong fixed inset-x-3 bottom-[calc(var(--one-safe-bottom,0px)+0.75rem)] z-[114] mx-auto max-w-[520px] rounded-2xl border px-4 py-3.5 shadow-[0_12px_36px_rgba(3,12,28,0.22)]"
      role="dialog"
      aria-label={isZh ? '添加到主屏幕引导' : 'Add to Home Screen guide'}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-[var(--color-one-text)]">
            {isZh ? '把 ONE 放到主屏幕' : 'Add ONE to your Home Screen'}
          </p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--color-one-text-muted)]">
            {isZh
              ? '像 App 一样打开，更快也更稳。按下面两步即可：'
              : 'Open it like an app — faster and steadier. Just two steps:'}
          </p>
          <ol className="mt-2 space-y-1.5 text-[12.5px] text-[var(--color-one-text)]">
            <li className="flex items-center gap-2">
              <Share className="h-4 w-4 shrink-0 text-[var(--color-one-accent)]" aria-hidden="true" />
              <span>{isZh ? '点浏览器底部的「分享」按钮' : 'Tap the Share button in Safari'}</span>
            </li>
            <li className="flex items-center gap-2">
              <SquarePlus className="h-4 w-4 shrink-0 text-[var(--color-one-accent)]" aria-hidden="true" />
              <span>{isZh ? '选「添加到主屏幕」，再点「添加」' : 'Choose “Add to Home Screen”, then “Add”'}</span>
            </li>
          </ol>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label={isZh ? '关闭' : 'Close'}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--color-one-text-dim)] cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
