import React, { useEffect, useState } from 'react';

// 主页时钟小组件（Boss 2026-12-15 定版）：苹果式白方圆角卡，四周 60 格刻度，
// 秒针 = 朱砂红格子每秒一格绕表盘；中间大数字 HH:MM（无秒数），
// 上方日期、下方天气（接主页现有 /api/environment/weather 数据，取不到不显示天气行）。
// 红格用品牌朱砂 #B8381F（F 朱砂印），深色下提亮一档保证可见。
// prefers-reduced-motion 时秒格停走，只按分钟更新。

type Props = {
  dateLine: string;
  weatherLine: string | null;
  pinkTheme?: boolean;
};

export const HomeClockWidget: React.FC<Props> = ({ dateLine, weatherLine, pinkTheme }) => {
  const [now, setNow] = useState(() => new Date());
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      const tick = () => setNow(new Date());
      const msToNextMinute = 60_000 - (Date.now() % 60_000);
      let interval: ReturnType<typeof setInterval> | undefined;
      const timeout = setTimeout(() => {
        tick();
        interval = setInterval(tick, 60_000);
      }, msToNextMinute);
      return () => {
        clearTimeout(timeout);
        if (interval) clearInterval(interval);
      };
    }
    // 对齐到下一秒边界，之后每秒走一格
    const tick = () => setNow(new Date());
    const msToNextSecond = 1000 - (Date.now() % 1000);
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(() => {
      tick();
      interval = setInterval(tick, 1000);
    }, msToNextSecond);
    return () => {
      clearTimeout(timeout);
      if (interval) clearInterval(interval);
    };
  }, [reducedMotion]);

  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const second = now.getSeconds();
  const minuteDeg = (now.getMinutes() + second / 60) * 6;
  const hourDeg = ((now.getHours() % 12) + now.getMinutes() / 60) * 30;

  return (
    <div
      className={`qh-clock${pinkTheme ? ' qh-clock-pink' : ''}`}
      role="img"
      aria-label={`${dateLine} ${clock}${weatherLine ? ` ${weatherLine}` : ''}`}
      data-one-home-clock="1"
    >
      {Array.from({ length: 60 }, (_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`qh-clock-tick${i % 5 === 0 ? ' qh-clock-tick-major' : ''}${
            !reducedMotion && i === second ? ' qh-clock-tick-second' : ''
          }`}
          style={{ transform: `translate(-50%, -50%) rotate(${i * 6}deg) translateY(calc(var(--qh-clock-r) * -1))` }}
        />
      ))}
      <span aria-hidden="true" className="qh-clock-hand qh-clock-hand-hour" style={{ transform: `translate(-50%,-100%) rotate(${hourDeg}deg)` }} />
      <span aria-hidden="true" className="qh-clock-hand qh-clock-hand-minute" style={{ transform: `translate(-50%,-100%) rotate(${minuteDeg}deg)` }} />
      <span aria-hidden="true" className="qh-clock-hand qh-clock-hand-second" style={{ transform: `translate(-50%,-100%) rotate(${second * 6}deg)` }} />
      <span aria-hidden="true" className="qh-clock-pin" />
      <div className="qh-clock-date">{dateLine}</div>
      <div className="qh-clock-time">{clock}</div>
      {weatherLine && <div className="qh-clock-weather">{weatherLine}</div>}
    </div>
  );
};
