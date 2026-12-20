import React from 'react';

// 全站错误兜底页（2026-12-03）：页面崩了不再白屏，给一句人话 + 重新加载。
// 样式跟 F 朱砂印定版：浅灰底、朱砂红只落在印章与主按钮。
export default function ErrorFallback({ resetErrorBoundary }: { resetErrorBoundary?: () => void }) {
  return (
    <div
      className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 px-6 text-center"
      style={{ background: 'linear-gradient(180deg, #F1F2F3 0%, #D8DDE2 100%)', color: '#2B2F33' }}
    >
      <div
        aria-hidden="true"
        className="flex h-12 w-12 items-center justify-center rounded-md text-base font-semibold text-white"
        style={{ background: '#B8381F' }}
      >
        独一
      </div>
      <div className="space-y-1">
        <p className="text-base font-medium">页面出了点问题</p>
        <p className="text-xs" style={{ color: '#5B6167' }}>
          重新加载一下就好，你的东西都还在。
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="min-h-11 cursor-pointer rounded-xl px-5 text-sm font-medium text-white"
          style={{ background: '#B8381F' }}
        >
          重新加载
        </button>
        {resetErrorBoundary && (
          <button
            type="button"
            onClick={() => resetErrorBoundary()}
            className="min-h-11 cursor-pointer rounded-xl border px-5 text-sm font-medium"
            style={{ borderColor: '#B9BFC6', color: '#2B2F33', background: 'rgba(255,255,255,0.6)' }}
          >
            再试一次
          </button>
        )}
      </div>
    </div>
  );
}
