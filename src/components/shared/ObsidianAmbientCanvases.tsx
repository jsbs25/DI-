import React, { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';

export const EDITORIAL_SERIF_FONT =
  "'Cormorant Garamond', 'Lora', 'Noto Serif SC', 'Songti SC', 'STSong', Georgia, serif";

export const UI_SANS_FONT =
  "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', system-ui, sans-serif";

export interface ObsidianPalette {
  bg: string;
  bgElevated: string;
  surface: string;
  surfaceHover: string;
  surfaceInset: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentGlow: string;
  ctaBg: string;
  ctaText: string;
  pillBg: string;
  pillActiveBg: string;
  pillActiveBorder: string;
  userBubbleBg: string;
  userBubbleBorder: string;
  danger: string;
}

export function getObsidianPalette(isDark: boolean): ObsidianPalette {
  if (isDark) {
    return {
      bg: '#08080A',
      bgElevated: '#0F1013',
      surface: 'rgba(18, 19, 23, 0.78)',
      surfaceHover: 'rgba(26, 28, 34, 0.88)',
      surfaceInset: 'rgba(255, 255, 255, 0.035)',
      border: 'rgba(255, 255, 255, 0.085)',
      borderStrong: 'rgba(255, 255, 255, 0.16)',
      text: '#F5F3EE',
      textSecondary: 'rgba(245, 243, 238, 0.68)',
      textMuted: 'rgba(245, 243, 238, 0.42)',
      accent: '#C9B289',
      accentSoft: 'rgba(201, 178, 137, 0.14)',
      accentGlow: 'rgba(201, 178, 137, 0.32)',
      ctaBg: '#F5F3EE',
      ctaText: '#0A0A0C',
      pillBg: 'rgba(255, 255, 255, 0.04)',
      pillActiveBg: 'rgba(255, 255, 255, 0.11)',
      pillActiveBorder: 'rgba(255, 255, 255, 0.16)',
      userBubbleBg: 'rgba(255, 255, 255, 0.055)',
      userBubbleBorder: 'rgba(255, 255, 255, 0.09)',
      danger: '#E0685A',
    };
  }
  return {
    bg: '#F7F6F2',
    bgElevated: '#FFFFFF',
    surface: 'rgba(255, 255, 255, 0.84)',
    surfaceHover: 'rgba(255, 255, 255, 0.96)',
    surfaceInset: 'rgba(20, 20, 24, 0.035)',
    border: 'rgba(20, 20, 24, 0.09)',
    borderStrong: 'rgba(20, 20, 24, 0.18)',
    text: '#141417',
    textSecondary: 'rgba(20, 20, 24, 0.66)',
    textMuted: 'rgba(20, 20, 24, 0.44)',
    accent: '#8C6F45',
    accentSoft: 'rgba(140, 111, 69, 0.12)',
    accentGlow: 'rgba(140, 111, 69, 0.24)',
    ctaBg: '#141417',
    ctaText: '#F7F6F2',
    pillBg: 'rgba(20, 20, 24, 0.045)',
    pillActiveBg: '#FFFFFF',
    pillActiveBorder: 'rgba(20, 20, 24, 0.12)',
    userBubbleBg: 'rgba(20, 20, 24, 0.05)',
    userBubbleBorder: 'rgba(20, 20, 24, 0.08)',
    danger: '#C84B3E',
  };
}

export function getObsidianCssVars(isDark: boolean): React.CSSProperties {
  const p = getObsidianPalette(isDark);
  return {
    '--obs-bg': p.bg,
    '--obs-bg-elevated': p.bgElevated,
    '--obs-surface': p.surface,
    '--obs-surface-hover': p.surfaceHover,
    '--obs-surface-inset': p.surfaceInset,
    '--obs-border': p.border,
    '--obs-border-strong': p.borderStrong,
    '--obs-text': p.text,
    '--obs-text-secondary': p.textSecondary,
    '--obs-text-muted': p.textMuted,
    '--obs-accent': p.accent,
    '--obs-accent-soft': p.accentSoft,
    '--obs-accent-glow': p.accentGlow,
    '--obs-cta-bg': p.ctaBg,
    '--obs-cta-text': p.ctaText,
    '--obs-pill-bg': p.pillBg,
    '--obs-pill-active-bg': p.pillActiveBg,
    '--obs-pill-active-border': p.pillActiveBorder,
    '--obs-user-bubble-bg': p.userBubbleBg,
    '--obs-user-bubble-border': p.userBubbleBorder,
    '--obs-danger': p.danger,
  } as React.CSSProperties;
}

/**
 * Flowing acoustic silk ribbons behind the Real-Time Interpreter.
 * Gently breathes at idle and expands organically with live audio amplitude.
 */
export const AcousticSilkCanvas: React.FC<{
  isDark: boolean;
  audioLevel?: number;
  active?: boolean;
  immersive?: boolean;
  className?: string;
}> = ({ isDark, audioLevel = 0, active = false, immersive = false, className = '' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levelRef = useRef(0);
  const activeRef = useRef(active);
  const immersiveRef = useRef(immersive);

  levelRef.current = Math.max(0, Math.min(1, audioLevel));
  activeRef.current = active;
  immersiveRef.current = immersive;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let phase = 0;
    let smoothAmp = 0.08;
    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const draw = () => {
      ctx.clearRect(0, 0, width, height);

      const targetAmp = activeRef.current
        ? 0.22 + levelRef.current * 0.92
        : immersiveRef.current
          ? 0.16
          : 0.09;
      smoothAmp += (targetAmp - smoothAmp) * 0.08;

      const cy = height * 0.5;
      const baseMax = Math.min(height * (immersiveRef.current ? 0.26 : 0.16), 170);

      // Subtle concentric orbital halo in immersive mode
      if (immersiveRef.current) {
        const ringCount = 3;
        const baseR = Math.min(width, height) * 0.34;
        for (let r = 0; r < ringCount; r += 1) {
          ctx.save();
          ctx.translate(width * 0.5, cy);
          ctx.rotate(phase * (r % 2 === 0 ? 0.08 : -0.06) + r * 0.9);
          ctx.beginPath();
          const rx = baseR * (0.85 + r * 0.18) * (1 + smoothAmp * 0.08);
          const ry = baseR * (0.62 + r * 0.15) * (1 + smoothAmp * 0.06);
          ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          ctx.strokeStyle = isDark
            ? `rgba(201, 178, 137, ${0.045 + smoothAmp * 0.045})`
            : `rgba(140, 111, 69, ${0.06 + smoothAmp * 0.05})`;
          ctx.lineWidth = 0.85;
          ctx.stroke();
          ctx.restore();
        }
      }

      // 6 layered silk sine curves
      const waves = 6;
      for (let w = 0; w < waves; w += 1) {
        const norm = w / (waves - 1);
        const freq = 1.45 + norm * 1.1;
        const speed = 0.65 + norm * 0.55;
        const waveAmp = baseMax * smoothAmp * (0.45 + (1 - Math.abs(norm - 0.5) * 1.4) * 0.65);

        ctx.beginPath();
        const steps = Math.max(48, Math.floor(width / 10));
        for (let i = 0; i <= steps; i += 1) {
          const t = i / steps;
          const x = t * width;
          // Bell envelope so waves taper gracefully toward left/right edges
          const env = Math.sin(t * Math.PI);
          const envSmooth = env * env;
          const y =
            cy +
            Math.sin(t * Math.PI * 2 * freq + phase * speed + w * 0.85) * waveAmp * envSmooth +
            Math.cos(t * Math.PI * 3.1 - phase * (speed * 0.7) + w) * waveAmp * 0.28 * envSmooth;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        const alpha = isDark
          ? (immersiveRef.current ? 0.11 : 0.065) + (1 - norm) * 0.08 + smoothAmp * 0.11
          : (immersiveRef.current ? 0.12 : 0.08) + (1 - norm) * 0.07 + smoothAmp * 0.09;

        ctx.strokeStyle =
          w % 2 === 0
            ? isDark
              ? `rgba(201, 178, 137, ${Math.min(0.42, alpha)})`
              : `rgba(140, 111, 69, ${Math.min(0.36, alpha)})`
            : isDark
              ? `rgba(245, 243, 238, ${Math.min(0.24, alpha * 0.65)})`
              : `rgba(20, 20, 24, ${Math.min(0.2, alpha * 0.55)})`;
        ctx.lineWidth = w === 2 ? 1.25 : 0.85;
        ctx.stroke();
      }

      if (!prefersReduced) {
        phase += activeRef.current ? 0.022 + levelRef.current * 0.035 : 0.008;
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [isDark]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    />
  );
};

export interface OrbitalRippleCanvasHandle {
  spawnRipple: (clientX: number, clientY: number) => void;
}

/**
 * Interactive orbital rings & subtle starlight dust canvas behind AI Center.
 * Tapping/clicking anywhere triggers an optical ripple wave.
 */
export const OrbitalRippleCanvas = forwardRef<
  OrbitalRippleCanvasHandle,
  { isDark: boolean; className?: string }
>(({ isDark, className = '' }, ref) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ripplesRef = useRef<Array<{ x: number; y: number; r: number; maxR: number; alpha: number }>>([]);

  useImperativeHandle(ref, () => ({
    spawnRipple(clientX: number, clientY: number) {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      ripplesRef.current.push({
        x,
        y,
        r: 6,
        maxR: Math.max(150, Math.min(rect.width, rect.height) * 0.42),
        alpha: 0.45,
      });
      if (ripplesRef.current.length > 8) {
        ripplesRef.current.shift();
      }
    },
  }));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let tick = 0;

    // Deterministic gentle particles around orbital center
    const particles = Array.from({ length: 42 }, (_, idx) => {
      const seed = (idx * 9301 + 49297) % 233280;
      const frac = seed / 233280;
      return {
        angle: (idx / 42) * Math.PI * 2 + frac * 1.8,
        radiusFactor: 0.16 + ((idx * 17) % 34) * 0.014,
        speed: (idx % 2 === 0 ? 1 : -1) * (0.00055 + (idx % 5) * 0.00022),
        size: 0.9 + (idx % 3) * 0.55,
        alpha: 0.16 + (idx % 4) * 0.1,
      };
    });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5;
      const cy = height * 0.47;
      const base = Math.min(width, height) * 0.46;

      // 4 organic undulating orbital paths
      for (let ring = 0; ring < 4; ring += 1) {
        const rx = base * (0.48 + ring * 0.19);
        const ry = base * (0.42 + ring * 0.16);
        const rot = tick * (ring % 2 === 0 ? 0.0009 : -0.0007) + ring * 0.55;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.beginPath();
        const segs = 96;
        for (let i = 0; i <= segs; i += 1) {
          const a = (i / segs) * Math.PI * 2;
          const wobble = 1 + Math.sin(a * 3 + tick * 0.005 + ring) * 0.045;
          const x = Math.cos(a) * rx * wobble;
          const y = Math.sin(a) * ry * wobble;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = isDark
          ? `rgba(245, 243, 238, ${0.045 + (ring === 1 ? 0.025 : 0)})`
          : `rgba(20, 20, 24, ${0.05 + (ring === 1 ? 0.025 : 0)})`;
        ctx.lineWidth = 0.85;
        ctx.stroke();
        ctx.restore();
      }

      // Subtle drifting starlight dots
      for (const p of particles) {
        const a = p.angle + tick * p.speed * 14;
        const px = cx + Math.cos(a) * base * p.radiusFactor * 1.45;
        const py = cy + Math.sin(a) * base * p.radiusFactor * 1.25;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fillStyle = isDark
          ? `rgba(225, 214, 192, ${p.alpha * 0.72})`
          : `rgba(110, 92, 66, ${p.alpha * 0.65})`;
        ctx.fill();
      }

      // Interactive optical ripples on click/tap
      const activeRipples = ripplesRef.current;
      for (let i = activeRipples.length - 1; i >= 0; i -= 1) {
        const rp = activeRipples[i];
        rp.r += 3.2;
        rp.alpha *= 0.962;
        if (rp.alpha < 0.01 || rp.r > rp.maxR) {
          activeRipples.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.strokeStyle = isDark
          ? `rgba(201, 178, 137, ${rp.alpha})`
          : `rgba(140, 111, 69, ${rp.alpha})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r * 0.68, 0, Math.PI * 2);
        ctx.strokeStyle = isDark
          ? `rgba(245, 243, 238, ${rp.alpha * 0.45})`
          : `rgba(20, 20, 24, ${rp.alpha * 0.35})`;
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }

      if (!prefersReduced) {
        tick += 1;
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [isDark]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    />
  );
});

OrbitalRippleCanvas.displayName = 'OrbitalRippleCanvas';
