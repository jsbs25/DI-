import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Copy, GraduationCap, Languages, MessageCircle, RefreshCw, Sparkles, Volume2 } from 'lucide-react';
import type { WeatherData } from './HomeWeatherCard.tsx';
import './industrial-home.css';

// 工业遥测主页顶部（2026-12-17 原型原样吸收）：双表盘 CHRONO/ATMOS、
// DAILY AXIOM 名言牌、你的空间 // MODULES 2×2。英文遥测标签与字体按原型；
// 天气走真实接口数据（取不到显示 --，不编数），模块走真路由。
export type IndustrialModule = {
  id: string;
  code: string;
  title: string;
  sub: string;
  action: () => void;
};

type Props = {
  theme: 'light' | 'dark';
  onToggleTheme?: () => void;
  pinkTheme: boolean;
  weatherData: WeatherData | null;
  weatherCity: string;
  verse: { ar: string; zh: string; en: string };
  verseFading: boolean;
  isZh: boolean;
  lang: string;
  modules: IndustrialModule[];
  onOpenAi: () => void;
  onNextVerse: () => void;
};

const MODULE_ICONS: Record<string, React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>> = {
  library: BookOpen,
  ai: Sparkles,
  language: GraduationCap,
  interpreter: Languages,
  communication: MessageCircle,
};

function Crosshairs() {
  return (
    <>
      <span className="ih-ch ih-ch-tl" /><span className="ih-ch ih-ch-tr" />
      <span className="ih-ch ih-ch-bl" /><span className="ih-ch ih-ch-br" />
    </>
  );
}

function cardinal(deg: number) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

// CHRONO 标 UTC+3：强制安曼时区，不随访客设备时区漂移
const AMMAN_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Amman', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
});
function ammanParts(d: Date) {
  const p: Record<string, string> = {};
  for (const part of AMMAN_FMT.formatToParts(d)) p[part.type] = part.value;
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return {
    hour: p.hour === '24' ? '00' : p.hour,
    minute: p.minute,
    second: p.second,
    month: Number(p.month),
    day: Number(p.day),
    weekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][wd < 0 ? 0 : wd],
  };
}

export const IndustrialHomeTop: React.FC<Props> = ({
  theme, onToggleTheme, pinkTheme, weatherData, weatherCity,
  verse, verseFading, isZh, lang, modules, onOpenAi, onNextVerse,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [showSec, setShowSec] = useState(false);
  const [unit, setUnit] = useState<'C' | 'F'>('C');
  const [toast, setToast] = useState('');
  const [compass, setCompass] = useState<{ heading: number; live: boolean }>({ heading: 315, live: false });
  const headingRef = useRef(315);
  const smoothRef = useRef(315);
  const pulseRef = useRef(0);
  const clockRef = useRef<HTMLCanvasElement>(null);
  const weatherRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const weatherStageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef(false);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 1400);
  };

  // 指南针：真传感器（iOS 需手势授权），无传感器时拖拽模拟
  const enableCompass = async () => {
    const DOE = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<string>;
    } | undefined;
    const attach = () => {
      const handler = (e: DeviceOrientationEvent) => {
        const webkit = (e as unknown as { webkitCompassHeading?: number }).webkitCompassHeading;
        const h = typeof webkit === 'number' ? webkit : e.alpha !== null ? (360 - e.alpha) % 360 : null;
        if (h !== null && Number.isFinite(h)) {
          headingRef.current = h;
          setCompass({ heading: h, live: true });
        }
      };
      window.addEventListener('deviceorientationabsolute', handler as EventListener, true);
      window.addEventListener('deviceorientation', handler, true);
    };
    if (DOE?.requestPermission) {
      try {
        const res = await DOE.requestPermission();
        if (res === 'granted') { attach(); showToast('指南针已授权 · LIVE'); return; }
      } catch { /* fall through to SIM */ }
      showToast('未获传感器权限 · SIM');
      return;
    }
    if ('DeviceOrientationEvent' in window) attach();
  };

  // 双表盘 canvas：30fps 节流，reduced-motion 静帧
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let last = 0;
    let t = 0;
    const draw = (ts: number) => {
      raf = requestAnimationFrame(draw);
      if (ts - last < 33) return;
      last = ts;
      t += 0.028;
      if (pulseRef.current > 0.008) pulseRef.current *= 0.93; else pulseRef.current = 0;
      const diff = ((headingRef.current - smoothRef.current + 540) % 360) - 180;
      smoothRef.current = (smoothRef.current + diff * 0.16 + 360) % 360;

      const root = rootRef.current;
      if (!root) return;
      const cs = getComputedStyle(root);
      const text = cs.getPropertyValue('--ih-text').trim();
      const muted = cs.getPropertyValue('--ih-muted').trim();
      const line = cs.getPropertyValue('--ih-line').trim();
      const lineStrong = cs.getPropertyValue('--ih-line-strong').trim();
      const accent = cs.getPropertyValue('--ih-accent').trim();

      const setup = (canvas: HTMLCanvasElement | null) => {
        if (!canvas?.parentElement) return null;
        const rect = canvas.parentElement.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(120, Math.floor(rect.width));
        const h = Math.max(120, Math.floor(rect.height));
        if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        return { ctx, w, h };
      };
      const ticks = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, active: number) => {
        for (let i = 0; i < 60; i++) {
          const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
          const major = i % 5 === 0;
          const cur = i === active;
          const rIn = cur ? R * 0.84 : major ? R * 0.88 : R * 0.93;
          ctx.strokeStyle = cur ? accent : major ? lineStrong : line;
          ctx.lineWidth = cur ? 2 : major ? 1.25 : 0.9;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
          ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
          ctx.stroke();
        }
      };

      // CHRONO
      const c = setup(clockRef.current);
      if (c) {
        const { ctx, w, h } = c;
        const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.44;
        const sec = Number(ammanParts(new Date()).second);
        ticks(ctx, cx, cy, R, sec);
        ctx.strokeStyle = accent; ctx.globalAlpha = 0.68; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(cx, cy, R * 0.8, -Math.PI / 2, (sec / 60) * Math.PI * 2 - Math.PI / 2); ctx.stroke();
        ctx.globalAlpha = 1;
        if (pulseRef.current > 0.01) {
          ctx.strokeStyle = accent; ctx.globalAlpha = pulseRef.current * 0.8; ctx.lineWidth = 1.4;
          ctx.beginPath(); ctx.arc(cx, cy, R * (0.28 + (1 - pulseRef.current) * 0.78), 0, Math.PI * 2); ctx.stroke();
          ctx.globalAlpha = 1;
        }
        [0.45, -0.45].forEach((tilt, idx) => {
          ctx.save(); ctx.translate(cx, cy); ctx.rotate(tilt);
          const rx = R * 0.74, ry = R * 0.32;
          ctx.strokeStyle = idx === 0 ? lineStrong : line; ctx.lineWidth = 0.9;
          if (idx === 1) ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          const ea = t * (idx === 1 ? -1.1 : 1.0) + idx * 2.2;
          ctx.fillStyle = idx === 0 ? accent : text;
          ctx.beginPath(); ctx.arc(Math.cos(ea) * rx, Math.sin(ea) * ry, 2.5, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        });
      }

      // ATMOS
      const wd = setup(weatherRef.current);
      if (wd) {
        const { ctx, w, h } = wd;
        const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.44;
        const cur = weatherData ? weatherData.tempC : 0;
        const today = weatherData?.daily?.[0];
        const lo = today ? today.tempMinC : cur;
        const hi = today ? today.tempMaxC : cur;
        const frac = (v: number) => Math.min(1, Math.max(0, (v + 10) / 50));
        ticks(ctx, cx, cy, R, Math.round(frac(cur) * 59));
        const arcR = R * 0.8;
        ctx.strokeStyle = lineStrong; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(cx, cy, arcR, 0, Math.PI * 2); ctx.stroke();
        if (weatherData) {
          ctx.strokeStyle = accent; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(cx, cy, arcR, frac(lo) * Math.PI * 2 - Math.PI / 2, frac(hi) * Math.PI * 2 - Math.PI / 2);
          ctx.stroke();
          const cAng = frac(cur) * Math.PI * 2 - Math.PI / 2;
          ctx.fillStyle = accent;
          ctx.beginPath(); ctx.arc(cx + Math.cos(cAng) * arcR, cy + Math.sin(cAng) * arcR, 3.4, 0, Math.PI * 2); ctx.fill();
        }
        const roseR = R * 0.65;
        ctx.save(); ctx.translate(cx, cy); ctx.rotate((-smoothRef.current * Math.PI) / 180);
        ctx.font = '600 8.5px ui-monospace, monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ([['N', -Math.PI / 2, true], ['E', 0, false], ['S', Math.PI / 2, false], ['W', Math.PI, false]] as const)
          .forEach(([l, a, north]) => {
            ctx.fillStyle = north ? accent : muted;
            ctx.fillText(l, Math.cos(a) * (roseR - 4), Math.sin(a) * (roseR - 4));
          });
        ctx.save(); ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.moveTo(arcR - 1, 0); ctx.lineTo(arcR - 8, -3.8); ctx.lineTo(arcR - 8, 3.8); ctx.closePath(); ctx.fill();
        ctx.fillStyle = lineStrong;
        ctx.beginPath(); ctx.moveTo(-(arcR - 1), 0); ctx.lineTo(-(arcR - 7), -3); ctx.lineTo(-(arcR - 7), 3); ctx.closePath(); ctx.fill();
        ctx.restore(); ctx.restore();
      }
      if (reduced) cancelAnimationFrame(raf);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [weatherData, theme, pinkTheme]);

  const fmtT = (celsius: number) => (unit === 'C' ? `${Math.round(celsius)}°` : `${Math.round((celsius * 9) / 5 + 32)}°`);
  const today = weatherData?.daily?.[0];
  const amman = ammanParts(now);
  const weekday = amman.weekday;
  const headingDeg = Math.round(compass.heading) % 360;

  const speakQuote = () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(verse.ar);
    u.lang = 'ar-SA'; u.rate = 0.88;
    window.speechSynthesis.speak(u);
    showToast('TTS PLAYING...');
  };
  const copyQuote = async () => {
    try {
      await navigator.clipboard.writeText(`${verse.ar}\n${isZh ? verse.zh : verse.en}`);
      showToast('COPIED');
    } catch { /* clipboard unavailable */ }
  };

  const onWeatherPointer = (e: React.PointerEvent) => {
    if (compass.live) return;
    const stage = weatherStageRef.current;
    if (!stage) return;
    if (e.type === 'pointerdown') { dragRef.current = true; stage.setPointerCapture(e.pointerId); }
    if (!dragRef.current) return;
    if (e.type === 'pointerup' || e.type === 'pointercancel') { dragRef.current = false; return; }
    const rect = stage.getBoundingClientRect();
    const rad = Math.atan2(e.clientY - (rect.top + rect.height / 2), e.clientX - (rect.left + rect.width / 2));
    const h = (rad * (180 / Math.PI) + 90 + 360) % 360;
    headingRef.current = h;
    setCompass({ heading: h, live: false });
  };

  return (
    <div ref={rootRef} className={`ih-root${pinkTheme ? ' ih-pink' : ''}`} data-ih-theme={theme}>
      {/* TOP STRIP: orbital sphere + seal + ONE | SYS OK + theme */}
      <div className="flex items-center justify-between gap-2 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" onClick={onOpenAi} title="打开 ONE AI 控制台" aria-label="打开 ONE AI 控制台" className="ih-orb-btn">
            <span className="ih-orb-scene">
              <span className="ih-orb-ring ih-orb-r1" />
              <span className="ih-orb-ring ih-orb-r2" />
              <span className="ih-orb-ring ih-orb-r3" />
              <span className="ih-orb-nucleus" />
            </span>
          </button>
          <span className="ih-seal">独一</span>
          <span className="ih-mono truncate text-[11px] font-semibold tracking-[0.06em] sm:text-xs" style={{ color: 'var(--ih-text)' }}>ONE</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="ih-mono flex items-center gap-1 text-[9.5px] tracking-[0.08em]" style={{ color: 'var(--ih-muted)' }}>
            <span className="ih-led h-1.5 w-1.5 rounded-full" style={{ background: 'var(--ih-ok)' }} />
            <span>SYS OK</span>
          </div>
          {onToggleTheme && (
            <button type="button" onClick={onToggleTheme} className="ih-btn ih-mono flex h-6 items-center gap-1.5 px-2 text-[9.5px] font-medium tracking-[0.08em]" aria-label="切换深浅主题">
              <span className="h-2 w-2 border border-current" style={{ background: 'var(--ih-text)' }} />
              <span>{theme === 'dark' ? 'CARBON' : 'CERAMIC'}</span>
            </button>
          )}
        </div>
      </div>

      {/* TWIN DIALS */}
      <section className="ih-twin" aria-label={isZh ? '时间与天气' : 'Time and weather'}>
        <article className="ih-panel flex flex-col overflow-hidden">
          <Crosshairs />
          <div className="ih-mono flex items-center justify-between border-b px-2 py-1 text-[9px] tracking-[0.08em]" style={{ borderColor: 'var(--ih-line)' }}>
            <span className="font-semibold" style={{ color: 'var(--ih-accent)' }}>CHRONO</span>
            <span style={{ color: 'var(--ih-muted)' }}>UTC+3</span>
          </div>
          <div
            role="button" tabIndex={0} title="轻点切换秒数并触发脉冲" aria-label="时钟，轻点切换秒数"
            className="relative flex aspect-square w-full cursor-pointer select-none items-center justify-center"
            onClick={() => { pulseRef.current = 1; setShowSec((s) => !s); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { pulseRef.current = 1; setShowSec((s) => !s); } }}
          >
            <canvas ref={clockRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
            <div className="pointer-events-none relative z-10 flex flex-col items-center px-1 text-center">
              <div className="flex items-baseline justify-center gap-0.5">
                <span className="ih-mono font-semibold leading-none tracking-[-0.04em]" style={{ fontSize: 'clamp(22px,6.2vw,44px)' }}>
                  {amman.hour}:{amman.minute}
                </span>
                {showSec && (
                  <span className="ih-mono font-semibold leading-none" style={{ fontSize: 'clamp(9px,2.2vw,14px)', color: 'var(--ih-accent)' }}>
                    :{amman.second}
                  </span>
                )}
              </div>
              <div className="ih-mono mt-1 leading-none" style={{ fontSize: 'clamp(8.5px,2.1vw,11px)', color: 'var(--ih-muted)' }}>
                {amman.month}月{amman.day}日 {weekday}
              </div>
            </div>
          </div>
          <div className="ih-mono flex items-center justify-between border-t px-2 py-1 text-[8.5px]" style={{ borderColor: 'var(--ih-line)', color: 'var(--ih-muted)' }}>
            <span>ATOMIC</span><span style={{ color: 'var(--ih-text)' }}>60HZ</span>
          </div>
        </article>

        <article className="ih-panel flex flex-col overflow-hidden">
          <Crosshairs />
          <div className="ih-mono flex items-center justify-between gap-1 border-b px-2 py-1 text-[9px] tracking-[0.06em]" style={{ borderColor: 'var(--ih-line)' }}>
            <span className="shrink-0 font-semibold" style={{ color: 'var(--ih-accent)' }}>ATMOS</span>
            <button
              type="button" onClick={enableCompass} title="点击授权或校准实时指南针" aria-label="点击授权或校准实时指南针"
              className="ih-btn flex items-center gap-1 truncate px-1 py-0.5"
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full${compass.live ? ' ih-led' : ''}`} style={{ background: compass.live ? 'var(--ih-accent)' : 'var(--ih-muted)' }} />
              <span>{compass.live ? 'LIVE' : 'SIM'} · {String(headingDeg).padStart(3, '0')}° {cardinal(headingDeg)}</span>
            </button>
          </div>
          <div
            ref={weatherStageRef}
            role="button" tabIndex={0} title="轻点启用/校准实时指南针，桌面端可拖拽旋转测试" aria-label="天气与实时指南针表盘"
            className="relative flex aspect-square w-full cursor-pointer touch-none select-none items-center justify-center"
            onClick={enableCompass}
            onKeyDown={(e) => { if (e.key === 'Enter') void enableCompass(); }}
            onPointerDown={onWeatherPointer} onPointerMove={onWeatherPointer}
            onPointerUp={onWeatherPointer} onPointerCancel={onWeatherPointer}
          >
            <canvas ref={weatherRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
            <div className="pointer-events-none relative z-10 flex flex-col items-center px-1 text-center">
              <div className="ih-mono font-semibold leading-none tracking-[-0.04em]" style={{ fontSize: 'clamp(22px,6.2vw,44px)' }}>
                {weatherData ? fmtT(weatherData.tempC) : '--°'}
              </div>
              <div className="mt-0.5 font-medium leading-tight" style={{ fontSize: 'clamp(8.5px,2.2vw,11px)' }}>
                {weatherData ? (isZh ? weatherData.conditionZh : weatherData.conditionEn) : '—'}
              </div>
              <div className="ih-mono mt-0.5 leading-none" style={{ fontSize: 'clamp(7.5px,1.8vw,9.5px)', color: 'var(--ih-accent)' }}>
                {weatherCity || weatherData?.city || '安曼'} · °{unit}
              </div>
              <div className="ih-mono mt-0.5 leading-none" style={{ fontSize: 'clamp(7px,1.6vw,8.5px)', color: 'var(--ih-muted)' }}>
                {today ? `${fmtT(today.tempMinC)}–${fmtT(today.tempMaxC)}` : '—'}
              </div>
              <div className="ih-mono mt-1 text-[7px] uppercase tracking-[0.08em] opacity-80" style={{ color: compass.live ? 'var(--ih-accent)' : 'var(--ih-muted)' }}>
                {compass.live ? '● LIVE' : 'TAP 授权'}
              </div>
            </div>
            <button
              type="button" title="切换摄氏度/华氏度" aria-label="切换摄氏度或华氏度"
              className="ih-btn ih-mono absolute bottom-1.5 right-1.5 z-20 px-1.5 py-0.5 text-[8px] font-medium leading-none"
              onClick={(e) => { e.stopPropagation(); setUnit((u) => (u === 'C' ? 'F' : 'C')); }}
            >°C/°F</button>
          </div>
          <div className="ih-mono flex items-center justify-between gap-1 border-t px-1.5 py-1 text-[8.5px]" style={{ borderColor: 'var(--ih-line)', color: 'var(--ih-muted)' }}>
            <span className="border px-1.5 py-0.5" style={{ borderColor: 'var(--ih-line)', color: 'var(--ih-text)' }}>ALT 779m</span>
            <span className="border px-1.5 py-0.5" style={{ borderColor: 'var(--ih-line)', color: 'var(--ih-text)' }}>LAT 31°57′N</span>
          </div>
        </article>
      </section>

      {/* DAILY AXIOM */}
      <section className="ih-panel mt-2.5 flex items-center justify-between gap-2.5 px-3 py-2.5" aria-label={isZh ? '每日名言' : 'Daily axiom'}>
        <Crosshairs />
        <div className="min-w-0 flex-1" style={{ opacity: verseFading ? 0 : 1, transition: 'opacity 400ms ease' }}>
          <div className="ih-mono mb-0.5 flex items-center gap-1.5 text-[8.5px] font-semibold tracking-[0.12em]" style={{ color: 'var(--ih-accent)' }}>
            <span>00 // DAILY AXIOM</span>
            <span className="font-normal" style={{ color: 'var(--ih-muted)' }}>— 阿拉伯谚语</span>
          </div>
          <p dir="rtl" lang="ar" className="ih-arabic text-right text-[18px] leading-[1.6] sm:text-left sm:text-[21px]">{verse.ar}</p>
          <p dir={lang === 'ar' ? 'rtl' : 'ltr'} className="mt-0.5 text-[11.5px] leading-snug" style={{ color: 'var(--ih-muted)' }}>
            {isZh ? verse.zh : lang === 'ar' ? '' : verse.en}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-center gap-1 sm:flex-row">
          <button type="button" onClick={onNextVerse} title="换一句" aria-label="换一句" className="ih-btn flex h-7 w-7 items-center justify-center">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button type="button" onClick={speakQuote} title="朗读" aria-label="朗读" className="ih-btn flex h-7 w-7 items-center justify-center">
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button type="button" onClick={copyQuote} title="复制" aria-label="复制" className="ih-btn flex h-7 w-7 items-center justify-center">
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* MODULES 2×2 */}
      <section className="pt-3" aria-label={isZh ? '核心空间' : 'Core spaces'}>
        <div className="mb-2 flex items-center justify-between px-0.5">
          <div className="flex items-center gap-1.5">
            <h2 className="ih-mono text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: 'var(--ih-text)' }}>你的空间 // MODULES</h2>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--ih-accent)' }} />
          </div>
          <span className="ih-mono text-[9px]" style={{ color: 'var(--ih-muted)' }}>{String(modules.length).padStart(2, '0')} UNITS</span>
        </div>
        <div className="ih-modules">
          {modules.map((m) => {
            const Icon = MODULE_ICONS[m.id] ?? Sparkles;
            return (
              <button
                key={m.id} type="button" onClick={m.action}
                className="ih-module flex min-h-[86px] flex-col justify-between p-3.5"
                style={modules.length % 2 === 1 && m === modules[modules.length - 1] ? { gridColumn: 'span 2' } : undefined}
              >
                <Crosshairs />
                <span className="flex w-full items-center justify-between">
                  <span className="ih-mono text-[9px] font-semibold" style={{ color: 'var(--ih-accent)' }}>{m.code}</span>
                  <Icon className="h-4 w-4" aria-hidden={true} />
                </span>
                <span className="mt-2 block">
                  <span className="block text-[14px] font-semibold leading-tight">{m.title}</span>
                  <span className="mt-0.5 block text-[10.5px]" style={{ color: 'var(--ih-muted)' }}>{m.sub}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {toast && (
        <div className="ih-mono fixed left-1/2 top-14 z-[60] -translate-x-1/2 border px-3 py-1 text-[10.5px]"
          style={{ borderColor: 'var(--ih-accent)', background: 'var(--ih-surface)', color: 'var(--ih-text)' }} role="status">
          {toast}
        </div>
      )}
    </div>
  );
};
