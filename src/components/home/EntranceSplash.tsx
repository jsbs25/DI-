import { useEffect, useRef, useState } from 'react';

/**
 * 入场动画（2026-12-11 Boss 定版，原型 Space one-ru-chang-dong-hua）。
 *
 * 约 2 秒：浅灰底 + 化隆黄河水墨虚化底（站内同一张图，不替换）→ 银色毛笔
 * 一笔一笔写出 ONE → O 环心朱砂红点最后点上 → 淡出「独一 · 燃灯同学」→
 * 淡入庭院主页。纯 SVG + CSS，无视频。
 *
 * 只在首开 / 更新后首开播一遍：以当前构建的 bundle 文件名为版本键，
 * 播过即记 localStorage，下次同版本不再播。点画面任意处或「跳过」立即进庭院。
 * 减弱动效（prefers-reduced-motion）时不写字，直接落定静态标志，约 1 秒进庭院。
 */

const SEEN_KEY = 'one-entrance-seen';

function currentBuildKey(): string {
  try {
    const script = document.querySelector('script[src*="/assets/index-"]') as HTMLScriptElement | null;
    const src = script?.getAttribute('src') || '';
    const m = src.match(/index-[A-Za-z0-9_-]+\.js/);
    if (m) return m[0];
  } catch {}
  return 'v1';
}

function shouldShow(): boolean {
  try {
    return window.localStorage.getItem(SEEN_KEY) !== currentBuildKey();
  } catch {
    return true;
  }
}

export function EntranceSplash() {
  const [visible, setVisible] = useState<boolean>(() => shouldShow());
  const [leaving, setLeaving] = useState(false);
  const [reduced] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      !!window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const timers = useRef<number[]>([]);
  const done = useRef(false);

  const dismiss = () => {
    if (done.current) return;
    done.current = true;
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    try {
      window.localStorage.setItem(SEEN_KEY, currentBuildKey());
    } catch {}
    setLeaving(true);
    timers.current.push(window.setTimeout(() => setVisible(false), 400));
  };

  useEffect(() => {
    if (!visible) return;
    // 减弱动效：静态落定，约 1 秒进庭院；正常：约 2 秒播完进庭院。
    timers.current.push(window.setTimeout(dismiss, reduced ? 1050 : 1980));
    return () => {
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, reduced]);

  if (!visible) return null;

  return (
    <div
      className={`one-entrance ${reduced ? 'one-entrance-static' : 'one-entrance-playing'} ${leaving ? 'one-entrance-gone' : ''}`}
      role="button"
      tabIndex={0}
      aria-label="入场动画，点一下跳过"
      onClick={dismiss}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          dismiss();
        }
      }}
    >
      {/* 化隆黄河水墨虚化底：站内同一张图，只做一层淡淡的底 */}
      <img
        className="one-entrance-ink"
        src="/ink-hometown-bg-sm.jpg"
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <div className="one-entrance-body">
        <svg className="one-entrance-logo" viewBox="0 0 640 250" role="img" aria-label="ONE">
          <defs>
            <linearGradient id="oneEntranceSilver" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#90969a" />
              <stop offset=".45" stopColor="#52585d" />
              <stop offset=".72" stopColor="#878e93" />
              <stop offset="1" stopColor="#454b50" />
            </linearGradient>
          </defs>
          {/* O：未闭合的环 */}
          <path
            className="one-entrance-brush one-entrance-brush-dry one-entrance-draw"
            pathLength={100}
            style={{ ['--delay' as string]: '.26s', ['--dur' as string]: '.38s' }}
            strokeWidth={7}
            transform="translate(5,4)"
            d="M182 54 C152 30 92 36 66 78 C44 114 56 172 96 194 C136 216 188 196 200 148 C208 114 198 80 172 60"
          />
          <path
            className="one-entrance-brush one-entrance-brush-core one-entrance-draw"
            pathLength={100}
            style={{ ['--delay' as string]: '.22s', ['--dur' as string]: '.38s' }}
            strokeWidth={28}
            d="M182 54 C152 30 92 36 66 78 C44 114 56 172 96 194 C136 216 188 196 200 148 C208 114 198 80 172 60"
          />
          {/* N：左竖、斜笔、右竖 */}
          <path
            className="one-entrance-brush one-entrance-brush-core one-entrance-draw"
            pathLength={100}
            style={{ ['--delay' as string]: '.55s', ['--dur' as string]: '.18s' }}
            strokeWidth={26}
            d="M272 48 C264 96 260 148 266 198"
          />
          <path
            className="one-entrance-brush one-entrance-brush-core one-entrance-draw"
            pathLength={100}
            style={{ ['--delay' as string]: '.68s', ['--dur' as string]: '.18s' }}
            strokeWidth={21}
            d="M270 58 C302 102 328 146 354 190"
          />
          <path
            className="one-entrance-brush one-entrance-brush-core one-entrance-draw"
            pathLength={100}
            style={{ ['--delay' as string]: '.80s', ['--dur' as string]: '.18s' }}
            strokeWidth={26}
            d="M362 46 C356 98 354 150 360 200"
          />
          {/* E：竖笔与三横 */}
          <path
            className="one-entrance-brush one-entrance-brush-core one-entrance-draw"
            pathLength={100}
            style={{ ['--delay' as string]: '.92s', ['--dur' as string]: '.16s' }}
            strokeWidth={26}
            d="M436 46 C430 98 428 150 434 200"
          />
          <path
            className="one-entrance-brush one-entrance-brush-core one-entrance-draw"
            pathLength={100}
            style={{ ['--delay' as string]: '.98s', ['--dur' as string]: '.13s' }}
            strokeWidth={21}
            d="M434 54 C474 45 514 44 554 52"
          />
          <path
            className="one-entrance-brush one-entrance-brush-core one-entrance-draw"
            pathLength={100}
            style={{ ['--delay' as string]: '1.04s', ['--dur' as string]: '.11s' }}
            strokeWidth={19}
            d="M432 122 C466 115 498 115 528 120"
          />
          <path
            className="one-entrance-brush one-entrance-brush-core one-entrance-draw"
            pathLength={100}
            style={{ ['--delay' as string]: '1.10s', ['--dur' as string]: '.13s' }}
            strokeWidth={21}
            d="M434 194 C478 201 522 198 562 188"
          />
          {/* 朱砂点：最后落下 */}
          <circle className="one-entrance-dot-ring" cx="132" cy="122" r="17" />
          <circle className="one-entrance-dot" cx="132" cy="122" r="14" />
        </svg>
        <div className="one-entrance-wordmark">
          独一<span className="one-entrance-sep"> · </span>燃灯同学
        </div>
        <div className="one-entrance-trilingual">
          <span className="one-entrance-ar" lang="ar">
            العربية
          </span>
          <span>中文</span>
          <span>ENGLISH</span>
        </div>
        <button
          className="one-entrance-skip"
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            dismiss();
          }}
        >
          跳过
        </button>
      </div>
    </div>
  );
}
