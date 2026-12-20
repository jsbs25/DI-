import React, { useCallback, useEffect, useRef, useState } from 'react';

/* ════════════════════════════════════════════════════════════════════
   ONE Interactions — UI/UX Studio 36 交互模式原语库（2026-12-01）
   每个原语对应照片里一个模式；样式在 index.css「ONE Interactions 36」层。
   全部遵守：F 朱砂印+玻璃、reduced-motion 守卫、按下 scale(0.96)。
   ════════════════════════════════════════════════════════════════════ */

/** 01 Pulse Dots 脉冲点 */
export const PulseDots: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span className={`one-pulse-dots ${className}`} aria-hidden="true"><span /><span /><span /></span>
);

/** 02 Ring Dots 环点加载 */
export const RingDots: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span className={`one-ring-dots ${className}`} aria-hidden="true">
    {Array.from({ length: 8 }).map((_, i) => {
      const a = (i / 8) * Math.PI * 2;
      return <span key={i} style={{ transform: `translate(${Math.cos(a) * 7}px, ${Math.sin(a) * 7}px)`, opacity: 0.25 + (i / 8) * 0.75 }} />;
    })}
  </span>
);

/** 03 Breath Rings 呼吸环（包住 children） */
export const BreathRings: React.FC<{ className?: string; children: React.ReactNode }> = ({ className = '', children }) => (
  <span className={`one-breath-rings ${className}`}>{children}</span>
);

/** 04 Breath Orb 呼吸球 */
export const BreathOrb: React.FC<{ size?: number; color?: string; className?: string }> = ({ size = 10, color = '#B8381F', className = '' }) => (
  <span className={`one-breath-orb inline-block ${className}`} style={{ width: size, height: size, background: color }} aria-hidden="true" />
);

/** 05 Arc Breath 弧线呼吸环（包住 children） */
export const ArcBreath: React.FC<{ className?: string; children: React.ReactNode }> = ({ className = '', children }) => (
  <span className={`one-arc-breath ${className}`}>{children}</span>
);

/** 06 Wave Bars 波形条；live 时律动 */
export const WaveBars: React.FC<{ live?: boolean; bars?: number; className?: string }> = ({ live = false, bars = 5, className = '' }) => (
  <span className={`one-wave-bars ${live ? 'is-live' : ''} ${className}`} aria-hidden="true">
    {Array.from({ length: bars }).map((_, i) => (
      <span key={i} style={live ? { animationDelay: `${i * 110}ms` } : { height: `${30 + ((i * 37) % 55)}%` }} />
    ))}
  </span>
);

/** 07 Skeleton 骨架屏块 */
export const Skeleton: React.FC<{ className?: string; style?: React.CSSProperties }> = ({ className = '', style }) => (
  <div className={`one-skeleton ${className}`} style={style} aria-hidden="true" />
);

/* 08 Toast 轻提示：window 事件驱动，OneToastHost 挂在 App 根 */
const TOAST_EVENT = 'one-toast';
export function oneToast(text: string) {
  try { window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: { text } })); } catch { /* ignore */ }
}
export const OneToastHost: React.FC = () => {
  const [items, setItems] = useState<Array<{ id: number; text: string; leaving?: boolean }>>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const text = (e as CustomEvent<{ text: string }>).detail?.text;
      if (!text) return;
      const id = Date.now() + Math.random();
      setItems((prev) => [...prev.slice(-2), { id, text }]);
      window.setTimeout(() => setItems((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t))), 3200);
      window.setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 3400);
    };
    window.addEventListener(TOAST_EVENT, on);
    return () => window.removeEventListener(TOAST_EVENT, on);
  }, []);
  if (!items.length) return null;
  return (
    <div className="one-toast-host" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`one-toast ${t.leaving ? 'is-leaving' : ''}`}><span className="one-toast-dot" />{t.text}</div>
      ))}
    </div>
  );
};

/** 09 Segmented 分段控件（滑移胶囊） */
export const SegmentedControl: React.FC<{
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (v: string) => void;
  className?: string;
}> = ({ options, value, onChange, className = '' }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    const wrap = wrapRef.current; if (!wrap) return;
    const btn = wrap.querySelector<HTMLButtonElement>(`button[data-v="${value}"]`);
    if (btn) setThumb({ left: btn.offsetLeft, width: btn.offsetWidth });
  }, [value, options]);
  return (
    <div ref={wrapRef} className={`one-segmented ${className}`} role="tablist">
      {thumb && <span className="one-segmented-thumb" style={{ left: thumb.left, width: thumb.width }} />}
      {options.map((o) => (
        <button key={o.value} type="button" data-v={o.value} role="tab" aria-selected={value === o.value}
          className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
};

/** 10 Elastic Slider 弹性滑杆（带填充比例） */
export const ElasticSlider: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = (props) => {
  const min = Number(props.min ?? 0); const max = Number(props.max ?? 100); const val = Number(props.value ?? min);
  const fill = max > min ? ((val - min) / (max - min)) * 100 : 0;
  return <input {...props} type="range" className={`one-elastic-slider ${props.className ?? ''}`} style={{ ...props.style, ['--fill' as string]: `${fill}%` }} />;
};

/** 11 Notch Slider 刻度滑杆 */
export const NotchSlider: React.FC<React.InputHTMLAttributes<HTMLInputElement> & { ticks?: number }> = ({ ticks = 9, ...props }) => (
  <span className="one-notch-wrap inline-block" style={{ width: props.style?.width }}>
    <ElasticSlider {...props} />
    <span className="one-notch-ticks" aria-hidden="true">{Array.from({ length: ticks }).map((_, i) => <span key={i} />)}</span>
  </span>
);

/** 12 Text Reveal 逐词揭示（key 变化重播） */
export const TextReveal: React.FC<{ text: string; className?: string; style?: React.CSSProperties }> = ({ text, className = '', style }) => (
  <span className={`one-text-reveal ${className}`} style={style}>
    {text.split(/(\s+)/).map((w, i) => (w.trim() ? <span key={i} style={{ animationDelay: `${i * 45}ms` }}>{w}</span> : <span key={i}>{w}</span>))}
  </span>
);

/** 13 Tilt Card 倾斜卡片（指针驱动，桌面为主；触摸按压轻倾） */
export const TiltCard: React.FC<{ className?: string; children: React.ReactNode; onClick?: () => void }> = ({ className = '', children, onClick }) => {
  const ref = useRef<HTMLDivElement>(null);
  const onMove = useCallback((e: React.PointerEvent) => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5; const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(700px) rotateX(${(-y * 5).toFixed(2)}deg) rotateY(${(x * 5).toFixed(2)}deg)`;
  }, []);
  const reset = useCallback(() => { if (ref.current) ref.current.style.transform = ''; }, []);
  return <div ref={ref} className={`one-tilt ${className}`} onPointerMove={onMove} onPointerLeave={reset} onClick={onClick}>{children}</div>;
};

/** 14 Magnetic 磁吸（指针靠近时轻移） */
export const Magnetic: React.FC<{ className?: string; children: React.ReactNode }> = ({ className = '', children }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const onMove = useCallback((e: React.PointerEvent) => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const x = e.clientX - (r.left + r.width / 2); const y = e.clientY - (r.top + r.height / 2);
    el.style.transform = `translate(${(x * 0.18).toFixed(1)}px, ${(y * 0.18).toFixed(1)}px)`;
  }, []);
  const reset = useCallback(() => { if (ref.current) ref.current.style.transform = ''; }, []);
  return <span ref={ref} className={`one-magnetic inline-block ${className}`} onPointerMove={onMove} onPointerLeave={reset}>{children}</span>;
};

/** 15 Cover Flow 封面流（横向吸附滚动，居中放大） */
export const CoverFlow: React.FC<{ className?: string; children: React.ReactNode }> = ({ className = '', children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const onScroll = useCallback(() => {
    const el = ref.current; if (!el) return;
    const mid = el.scrollLeft + el.clientWidth / 2;
    Array.from(el.children).forEach((c) => {
      const child = c as HTMLElement;
      const cMid = child.offsetLeft + child.offsetWidth / 2;
      const d = Math.min(1, Math.abs(cMid - mid) / (el.clientWidth / 2));
      child.style.transform = `rotateY(${(cMid < mid ? 1 : -1) * d * 18}deg) scale(${1 - d * 0.12})`;
      child.style.opacity = String(1 - d * 0.35);
    });
  }, []);
  useEffect(() => { onScroll(); }, [onScroll]);
  return <div ref={ref} className={`one-coverflow ${className}`} onScroll={onScroll}>{children}</div>;
};

/** 16 Swipe Actions 滑动操作行（左滑露出操作钮） */
export const SwipeRow: React.FC<{
  actions: Array<{ label: string; color?: string; onClick: () => void }>;
  className?: string; children: React.ReactNode;
}> = ({ actions, className = '', children }) => {
  const [open, setOpen] = useState(false);
  const startX = useRef<number | null>(null);
  const width = actions.length * 72;
  return (
    <div className={`one-swipe-row ${className}`}>
      <div className="one-swipe-actions" aria-hidden={!open}>
        {actions.map((a) => (
          <button key={a.label} type="button" style={{ background: a.color ?? '#B8381F' }} onClick={() => { setOpen(false); a.onClick(); }}>{a.label}</button>
        ))}
      </div>
      <div className="one-swipe-body" style={{ transform: open ? `translateX(-${width}px)` : undefined }}
        onTouchStart={(e) => { startX.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (startX.current == null) return;
          const dx = e.changedTouches[0].clientX - startX.current;
          if (dx < -36) setOpen(true); else if (dx > 36) setOpen(false);
          startX.current = null;
        }}
        onClick={() => { if (open) setOpen(false); }}>
        {children}
      </div>
    </div>
  );
};

/** 17 Stories Ring 头像环 */
export const StoriesRing: React.FC<{ className?: string; children: React.ReactNode }> = ({ className = '', children }) => (
  <span className={`one-stories-ring ${className}`}>{children}</span>
);

/** 18 Heartbeat 心跳线 */
export const HeartbeatLine: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg className={`one-heartbeat ${className}`} width="44" height="16" viewBox="0 0 44 16" fill="none" aria-hidden="true">
    <path d="M1 8 H12 L16 3 L21 13 L25 8 H43" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
  </svg>
);

/** 19 Orbit 轨道点 */
export const OrbitDots: React.FC<{ className?: string }> = ({ className = '' }) => <span className={`one-orbit ${className}`} aria-hidden="true" />;

/** 20 Radar 雷达扫描 */
export const RadarSweep: React.FC<{ className?: string }> = ({ className = '' }) => <span className={`one-radar ${className}`} aria-hidden="true" />;

/** 21 Step Track 步进轨道 */
export const StepTrack: React.FC<{ total: number; current: number; className?: string }> = ({ total, current, className = '' }) => (
  <span className={`one-step-track ${className}`} aria-hidden="true">
    {Array.from({ length: total }).map((_, i) => <span key={i} className={i < current ? 'done' : i === current ? 'now' : ''} />)}
  </span>
);

/** 22 Like 点赞按钮（迸发动画） */
export const LikeButton: React.FC<{ liked: boolean; onToggle: () => void; className?: string }> = ({ liked, onToggle, className = '' }) => {
  const [pop, setPop] = useState(false);
  return (
    <button type="button" aria-pressed={liked} className={className}
      onClick={() => { onToggle(); setPop(true); window.setTimeout(() => setPop(false), 340); }}
      style={{ border: 0, background: 'none', cursor: 'pointer', padding: 4, lineHeight: 0 }}>
      <svg className={pop ? 'one-like-pop' : ''} width="20" height="20" viewBox="0 0 24 24" fill={liked ? '#B8381F' : 'none'} stroke={liked ? '#B8381F' : 'currentColor'} strokeWidth="1.8" aria-hidden="true">
        <path d="M12 20.5C7 16.5 3.5 13.2 3.5 9.3 3.5 6.4 5.7 4.5 8.2 4.5c1.5 0 3 .8 3.8 2 .8-1.2 2.3-2 3.8-2 2.5 0 4.7 1.9 4.7 4.8 0 3.9-3.5 7.2-8.5 11.2z" />
      </svg>
    </button>
  );
};

/** 23 Star Rating 星级评分 */
export const StarRating: React.FC<{ value: number; onChange?: (v: number) => void; className?: string }> = ({ value, onChange, className = '' }) => (
  <span className={`one-stars ${className}`} role={onChange ? 'radiogroup' : undefined}>
    {[1, 2, 3, 4, 5].map((n) => (
      <button key={n} type="button" disabled={!onChange} aria-label={`${n}`} onClick={() => onChange?.(n)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill={n <= value ? '#B8381F' : 'none'} stroke={n <= value ? '#B8381F' : 'currentColor'} strokeWidth="1.6" aria-hidden="true">
          <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" strokeLinejoin="round" />
        </svg>
      </button>
    ))}
  </span>
);

/** 24 Upload 环形上传进度 */
export const UploadRing: React.FC<{ progress: number; size?: number; className?: string }> = ({ progress, size = 34, className = '' }) => {
  const r = (size - 4) / 2; const c = 2 * Math.PI * r;
  return (
    <svg className={`one-upload-ring ${className}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(20,18,16,.12)" strokeWidth="2.5" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#B8381F" strokeWidth="2.5" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, progress)))} />
    </svg>
  );
};

/** 25 Morph 播放/暂停形变图标 */
export const MorphPlayIcon: React.FC<{ playing: boolean; className?: string }> = ({ playing, className = '' }) => (
  <span className={`one-morph-icon ${playing ? '' : 'is-play'} ${className}`} aria-hidden="true"><span /><span /></span>
);

/** 26 Bulge Volume 音量鼓包滑杆 */
export const BulgeVolume: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = (props) => (
  <input {...props} type="range" className={`one-bulge-vol ${props.className ?? ''}`} />
);

/** 27 Pull Cord 拉绳开关 */
export const PullCord: React.FC<{ on: boolean; onToggle: () => void; label: string; className?: string }> = ({ on, onToggle, label, className = '' }) => (
  <button type="button" className={`one-pull-cord ${on ? 'on' : ''} ${className}`} aria-pressed={on} aria-label={label} onClick={onToggle}>
    <span className="cord" /><span className="knob" />
  </button>
);
