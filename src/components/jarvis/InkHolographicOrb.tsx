import React, { useEffect, useRef } from 'react';

export type JarvisOrbState = 'standby' | 'connecting' | 'listening' | 'executing' | 'speaking' | 'muted';

interface InkHolographicOrbProps {
  state: JarvisOrbState;
  inputLevelRef: React.MutableRefObject<number>;
  outputLevelRef: React.MutableRefObject<number>;
  ownerVerified: boolean;
  size?: number;
  onClick?: () => void;
}

/**
 * 60fps Xuan-Paper Sumi-e Holographic Core ("游鱼化墨纹")
 *
 * Blends Stark holographic telemetry precision (concentric compass degree ticks,
 * counter-rotating hairline arcs, orbital phase markers) with authentic Chinese
 * Sumi-e ink aesthetics (five-tone ink wash ripples, two calligraphic swimming
 * koi energy ribbons, subtle vermilion seal core on warm archival cotton paper).
 */
export const InkHolographicOrb: React.FC<InkHolographicOrbProps> = ({
  state,
  inputLevelRef,
  outputLevelRef,
  ownerVerified,
  size = 240,
  onClick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<JarvisOrbState>(state);
  const verifiedRef = useRef<boolean>(ownerVerified);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    verifiedRef.current = ownerVerified;
  }, [ownerVerified]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;
    let smoothLevel = 0;
    let phase = 0;
    let lastTime = performance.now();

    const ripples: Array<{ r: number; maxR: number; alpha: number; vermilion: boolean }> = [];
    let rippleCooldown = 0;

    const drawInkKoiWisp = (
      cx: number,
      cy: number,
      orbitR: number,
      angle: number,
      intensity: number,
      inkAlpha: number,
      vermilionTip: boolean,
    ) => {
      const segs = 14;
      const tailSpan = 0.72 + intensity * 0.25;
      ctx.save();
      for (let i = 0; i < segs; i++) {
        const t = i / (segs - 1); // 0 = head, 1 = tail tip
        const segAngle = angle - t * tailSpan;
        const wobble = Math.sin(phase * (4.2 + intensity * 3.5) - t * 4.8) * (1.8 + t * 5.2 * (0.45 + intensity));
        const r = orbitR + wobble;
        const x = cx + Math.cos(segAngle) * r;
        const y = cy + Math.sin(segAngle) * r;

        // Tapered calligraphic brush body profile (wider behind head, graceful silk tail)
        const widthProfile =
          t < 0.25
            ? 2.2 + (t / 0.25) * 3.2
            : Math.max(0.55, 5.4 * Math.pow(1 - (t - 0.25) / 0.75, 1.35));
        const alpha = inkAlpha * (1 - t * 0.76);

        ctx.beginPath();
        ctx.arc(x, y, widthProfile, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(20, 20, 19, ${alpha.toFixed(3)})`;
        ctx.fill();

        if (i === 0 && vermilionTip) {
          ctx.beginPath();
          ctx.arc(x, y, 2.0, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(184, 59, 42, ${Math.min(0.92, alpha * 1.4).toFixed(3)})`;
          ctx.fill();
        }
      }
      ctx.restore();
    };

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const curState = stateRef.current;
      const rawIn = Math.max(0, Math.min(1, inputLevelRef.current || 0));
      const rawOut = Math.max(0, Math.min(1, outputLevelRef.current || 0));
      const targetLevel =
        curState === 'speaking'
          ? Math.max(0.22, rawOut)
          : curState === 'listening'
            ? Math.max(0.08, rawIn)
            : curState === 'executing'
              ? 0.42
              : curState === 'connecting'
                ? 0.25
                : 0.04;

      smoothLevel += (targetLevel - smoothLevel) * Math.min(1, dt * 11);

      const speedMult =
        curState === 'executing'
          ? 2.2
          : curState === 'speaking'
            ? 1.45 + smoothLevel * 1.1
            : curState === 'listening'
              ? 0.9 + smoothLevel * 0.8
              : 0.45;
      phase += dt * speedMult;

      const cx = size / 2;
      const cy = size / 2;
      const maxR = size * 0.46;

      ctx.clearRect(0, 0, size, size);

      // 1. Subtle Xuan-paper radial ink wash aura (五墨晕染底晕)
      const auraR = maxR * (0.76 + smoothLevel * 0.16);
      const aura = ctx.createRadialGradient(cx, cy, auraR * 0.08, cx, cy, auraR);
      aura.addColorStop(0, `rgba(20, 20, 19, ${(0.045 + smoothLevel * 0.06).toFixed(3)})`);
      aura.addColorStop(0.55, `rgba(20, 20, 19, ${(0.02 + smoothLevel * 0.025).toFixed(3)})`);
      aura.addColorStop(1, 'rgba(20, 20, 19, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, auraR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Outer Stark-inspired holographic compass ticks (72 fine architectural hairlines)
      const outerR = maxR * 0.95;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * 0.14);
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const isMajor = i % 6 === 0;
        const len = isMajor ? 7.5 : 3.2;
        const r0 = outerR - len;
        const r1 = outerR;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.strokeStyle = isMajor ? 'rgba(20, 20, 19, 0.34)' : 'rgba(20, 20, 19, 0.13)';
        ctx.lineWidth = isMajor ? 1.0 : 0.7;
        ctx.stroke();
      }
      ctx.restore();

      // 3. Counter-rotating holographic telemetry arcs
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-phase * 0.36);
      ctx.lineWidth = 1.1;
      for (let k = 0; k < 3; k++) {
        const startA = k * ((Math.PI * 2) / 3) + 0.18;
        const spanA = curState === 'executing' ? 1.35 : 0.92;
        ctx.beginPath();
        ctx.arc(0, 0, maxR * 0.83, startA, startA + spanA);
        ctx.strokeStyle =
          k === 0 && (curState === 'executing' || verifiedRef.current)
            ? 'rgba(184, 59, 42, 0.62)'
            : 'rgba(20, 20, 19, 0.28)';
        ctx.stroke();
      }
      ctx.restore();

      // 4. Expanding concentric water ripples triggered by voice energy
      rippleCooldown -= dt;
      if ((smoothLevel > 0.18 || curState === 'speaking' || curState === 'executing') && rippleCooldown <= 0) {
        ripples.push({
          r: maxR * 0.34,
          maxR: maxR * 0.94,
          alpha: 0.28 + smoothLevel * 0.25,
          vermilion: curState === 'executing' || (verifiedRef.current && Math.random() < 0.3),
        });
        rippleCooldown = curState === 'speaking' ? 0.52 : 0.85;
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += dt * (36 + smoothLevel * 44);
        rp.alpha *= Math.pow(0.22, dt);
        if (rp.r >= rp.maxR || rp.alpha < 0.01) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(cx, cy, rp.r, 0, Math.PI * 2);
        ctx.strokeStyle = rp.vermilion
          ? `rgba(184, 59, 42, ${rp.alpha.toFixed(3)})`
          : `rgba(20, 20, 19, ${rp.alpha.toFixed(3)})`;
        ctx.lineWidth = 0.95;
        ctx.stroke();
      }

      // 5. Audio-reactive Sumi-e calligraphic waveform ring (双层焦墨+淡墨声波环)
      const wavePoints = 64;
      const baseWaveR = maxR * 0.56;
      const drawInkWave = (radiusOffset: number, ampScale: number, strokeStyle: string, lineWidth: number) => {
        ctx.beginPath();
        for (let i = 0; i <= wavePoints; i++) {
          const t = (i % wavePoints) / wavePoints;
          const a = t * Math.PI * 2;
          const h1 = Math.sin(a * 3 + phase * 3.1) * 0.55;
          const h2 = Math.cos(a * 5 - phase * 4.4) * 0.32;
          const h3 = Math.sin(a * 8 + phase * 6.2) * 0.18;
          const disp = (h1 + h2 + h3) * (4 + smoothLevel * 22) * ampScale;
          const r = baseWaveR + radiusOffset + disp;
          const x = cx + Math.cos(a) * r;
          const y = cy + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
      };

      drawInkWave(3, 1.15, `rgba(20, 20, 19, ${(0.12 + smoothLevel * 0.14).toFixed(3)})`, 3.2);
      drawInkWave(0, 1.0, `rgba(20, 20, 19, ${(0.56 + smoothLevel * 0.34).toFixed(3)})`, 1.35);

      // 6. Twin calligraphic Sumi-e ink-koi wisps swimming along the holographic orbit
      const koiOrbit = maxR * 0.67;
      drawInkKoiWisp(cx, cy, koiOrbit, phase * 0.95, smoothLevel, 0.72, true);
      drawInkKoiWisp(cx, cy, koiOrbit * 0.78, phase * 0.95 + Math.PI, smoothLevel * 0.85, 0.44, false);

      // 7. Inner sanctuary ring & Vermilion seal core (朱砂印核)
      const coreR = maxR * (0.24 + smoothLevel * 0.045);
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(244, 243, 238, 0.92)';
      ctx.fill();
      ctx.strokeStyle =
        curState === 'muted'
          ? 'rgba(138, 134, 126, 0.45)'
          : curState === 'executing'
            ? 'rgba(184, 59, 42, 0.82)'
            : 'rgba(20, 20, 19, 0.42)';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // Center vermilion ink drop
      const dotR = curState === 'muted' ? 3.2 : 4.2 + smoothLevel * 4.2;
      ctx.beginPath();
      ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
      ctx.fillStyle = curState === 'muted' ? 'rgba(138, 134, 126, 0.55)' : '#B83B2A';
      ctx.fill();

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [size, inputLevelRef, outputLevelRef]);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative flex items-center justify-center rounded-full focus:outline-none cursor-pointer select-none"
      style={{ width: size, height: size }}
      aria-label="ONE 独一全息声纹中枢"
    >
      <canvas ref={canvasRef} style={{ width: size, height: size }} className="block" />
    </button>
  );
};
