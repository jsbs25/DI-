import React, { useEffect, useRef } from 'react';
import { createSyntheticLevelSource } from './mouthMotion.ts';
import { mapAnyEmotionToFace } from './companionEmotions.ts';

// ONE AI 活体形态（Boss 2026-11-30 定版「就这个感觉」+ 全换）：
// 白笔书法笔触凝成的活体，环心一颗朱砂圆点为核，与书法骨 logo 同源。
// 不是整图晃动/叠帧淡入淡出——Canvas 实时逐帧绘制笔触，参数由真实事件驱动：
// 空闲呼吸正弦、聆听麦克风电平、思考绕核旋转、说话 TTS 振幅、查资料展环扫描、
// 开心点头（一次性 0.6s）。形态定稿参考：~/workspace/one-ai-character/ 六帧图。

export type OneLiveFormState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'searching'
  | 'sleeping'
  | 'dancing'
  | 'walking';

export interface OneLiveFormProps {
  size: number;
  phase?: string;
  working?: boolean;
  behavior?: string;
  activity?: string;
  // TTS 输出振幅 0~1（有声张、无声闭）；返回 NaN 表示无真实电平，内部合成兜底
  outputLevelSource?: () => number;
  outputLevel?: number;
  // 用户麦克风电平 0~1（聆听微颤）
  inputLevelSource?: () => number;
  emotion?: string;
  emotionIntensity?: number;
  // 不可见暂停守卫（由 CompanionAvatar 传入，与全站头像同一口径）
  pausedSource?: () => boolean;
  // 静态单帧（选择器缩略图等小图，不跑 rAF）
  staticFrame?: boolean;
  frameless?: boolean;
}

interface StrokeSeed {
  a0: number;
  innerR: number;
  outerR: number;
  sweep: number;
  width: number;
  shade: number; // 0 白亮 → 1 深银
  alpha: number;
  wobblePhase: number;
  wobbleAmp: number;
}

interface FormParams {
  rotSpeed: number;
  expansion: number;
  breathAmp: number;
  breathPeriod: number;
  coreGlow: number;
  lean: number;
  dim: number;
}

const CINNABAR = '#B8381F';
const CINNABAR_LIGHT = '#D94F30';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildStrokes(count: number): StrokeSeed[] {
  const rand = mulberry32(20261130);
  const strokes: StrokeSeed[] = [];
  for (let i = 0; i < count; i += 1) {
    const a0 = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.55;
    const innerR = 0.1 + rand() * 0.22;
    const outerR = 0.52 + rand() * 0.46;
    strokes.push({
      a0,
      innerR,
      outerR,
      sweep: (0.55 + rand() * 1.05) * (rand() > 0.82 ? -1 : 1),
      width: 0.05 + rand() * 0.075,
      shade: Math.pow(rand(), 1.6),
      alpha: 0.5 + rand() * 0.5,
      wobblePhase: rand() * Math.PI * 2,
      wobbleAmp: 0.006 + rand() * 0.014,
    });
  }
  return strokes;
}

function shadeColor(shade: number, alpha: number): string {
  // 白笔 → 钛银 → 少量石墨：浅底深底都可读
  const stops: Array<[number, number, number]> = [
    [255, 255, 255],
    [226, 230, 234],
    [178, 185, 194],
    [120, 128, 138],
  ];
  const x = Math.max(0, Math.min(1, shade)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const [r1, g1, b1] = stops[i];
  const [r2, g2, b2] = stops[i + 1];
  const r = Math.round(r1 + (r2 - r1) * f);
  const g = Math.round(g1 + (g2 - g1) * f);
  const b = Math.round(b1 + (b2 - b1) * f);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function resolveOneLiveFormState(props: {
  phase?: string;
  working?: boolean;
  behavior?: string;
  activity?: string;
}): OneLiveFormState {
  const { phase, working, behavior, activity } = props;
  if (working && phase !== 'speaking') return 'searching';
  if (phase === 'speaking') return 'speaking';
  if (phase === 'listening') return 'listening';
  if (phase === 'thinking' || phase === 'connecting') return 'thinking';
  if (activity === 'sleep') return 'sleeping';
  if (behavior === 'dancing') return 'dancing';
  if (behavior === 'walking') return 'walking';
  return 'idle';
}

const PARAMS: Record<OneLiveFormState, FormParams> = {
  idle: { rotSpeed: 0.05, expansion: 1.0, breathAmp: 0.03, breathPeriod: 4000, coreGlow: 0.55, lean: 1, dim: 1 },
  listening: { rotSpeed: 0.08, expansion: 0.9, breathAmp: 0.012, breathPeriod: 4000, coreGlow: 0.95, lean: 1.05, dim: 1 },
  thinking: { rotSpeed: 0.9, expansion: 0.94, breathAmp: 0.01, breathPeriod: 4000, coreGlow: 0.7, lean: 1, dim: 1 },
  speaking: { rotSpeed: 0.25, expansion: 1.0, breathAmp: 0.008, breathPeriod: 4000, coreGlow: 0.75, lean: 1, dim: 1 },
  searching: { rotSpeed: 1.8, expansion: 1.13, breathAmp: 0.008, breathPeriod: 4000, coreGlow: 0.85, lean: 1, dim: 1 },
  sleeping: { rotSpeed: 0.015, expansion: 0.95, breathAmp: 0.02, breathPeriod: 6000, coreGlow: 0.3, lean: 1, dim: 0.72 },
  dancing: { rotSpeed: 0.45, expansion: 1.02, breathAmp: 0.015, breathPeriod: 4000, coreGlow: 0.8, lean: 1, dim: 1 },
  walking: { rotSpeed: 0.15, expansion: 1.0, breathAmp: 0.02, breathPeriod: 4000, coreGlow: 0.6, lean: 1, dim: 1 },
};

export const OneLiveForm: React.FC<OneLiveFormProps> = ({
  size,
  phase = 'idle',
  working = false,
  behavior = 'normal',
  activity,
  outputLevelSource,
  outputLevel,
  inputLevelSource,
  emotion,
  emotionIntensity,
  pausedSource,
  staticFrame = false,
  frameless = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({ phase, working, behavior, activity, outputLevelSource, outputLevel, inputLevelSource, emotion, emotionIntensity, pausedSource });
  propsRef.current = { phase, working, behavior, activity, outputLevelSource, outputLevel, inputLevelSource, emotion, emotionIntensity, pausedSource };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.max(8, Math.round(size * dpr));
    canvas.width = px;
    canvas.height = px;

    const strokes = buildStrokes(size >= 100 ? 46 : size >= 52 ? 34 : 24);
    const synth = createSyntheticLevelSource();
    const reduced = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rotation = 0;
    let level = 0;
    let inputLevel = 0;
    let nodStart = -1;
    let lastEmotionFace = '';
    const cur: FormParams = { ...PARAMS.idle };
    let raf = 0;
    let lastTs = 0;
    let frameSkip = 0;

    const draw = (ts: number) => {
      const p = propsRef.current;
      const state = resolveOneLiveFormState(p);
      const target = PARAMS[state];
      const dt = lastTs ? Math.min(64, ts - lastTs) : 16;
      lastTs = ts;

      // 参数平滑过渡（状态切换不跳变）
      const k = 1 - Math.exp(-dt / 260);
      (Object.keys(cur) as Array<keyof FormParams>).forEach((key) => {
        cur[key] += (target[key] - cur[key]) * k;
      });
      rotation += (cur.rotSpeed * dt) / 1000;

      // 说话振幅：真实 TTS 电平优先，无则合成音节感电平兜底
      if (state === 'speaking') {
        let raw = p.outputLevelSource ? p.outputLevelSource() : NaN;
        if (typeof raw !== 'number' || Number.isNaN(raw)) raw = p.outputLevel ?? NaN;
        if (typeof raw !== 'number' || Number.isNaN(raw)) raw = synth(ts);
        raw = Math.max(0, Math.min(1, raw));
        // 快攻慢放，像真人声
        level += (raw - level) * (raw > level ? 0.55 : 0.18);
      } else {
        level *= 0.9;
      }
      // 聆听电平
      if (state === 'listening' && p.inputLevelSource) {
        const rawIn = p.inputLevelSource();
        if (typeof rawIn === 'number' && !Number.isNaN(rawIn)) {
          inputLevel += (Math.max(0, Math.min(1, rawIn)) - inputLevel) * 0.4;
        }
      } else {
        inputLevel *= 0.92;
      }

      // 开心点头：情绪切到 happy/excited 时一次性触发（0.6s 两下）
      const face = mapAnyEmotionToFace(p.emotion);
      if ((face === 'happy' || face === 'excited') && lastEmotionFace !== face) {
        nodStart = ts;
      }
      lastEmotionFace = face;
      let nodY = 0;
      let nodLift = 0;
      if (nodStart > 0) {
        const prog = (ts - nodStart) / 600;
        if (prog >= 1) nodStart = -1;
        else {
          nodY = Math.abs(Math.sin(prog * Math.PI * 2)) * 0.045 * (1 - prog * 0.4);
          nodLift = Math.sin(prog * Math.PI) * 0.05;
        }
      }

      const R = px / 2;
      const breath = 1 + Math.sin((ts / cur.breathPeriod) * Math.PI * 2) * cur.breathAmp;
      let expansion = cur.expansion * breath * cur.lean;
      if (state === 'speaking') expansion *= 1 + level * 0.22;
      if (state === 'listening') expansion *= 1 + inputLevel * 0.05;
      const tremor = state === 'listening' ? inputLevel * 0.012 : 0;

      let offsetX = 0;
      let offsetY = nodY * R;
      if (state === 'dancing') offsetY += Math.sin((ts / 1000) * Math.PI * 2 * 1.4) * 0.03 * R;
      if (state === 'walking') offsetX += Math.sin((ts / 1000) * Math.PI * 2 * 0.9) * 0.02 * R;
      if (state === 'listening') offsetY -= 0.015 * R;

      ctx.clearRect(0, 0, px, px);
      ctx.save();
      ctx.translate(R + offsetX, R + offsetY);
      ctx.globalAlpha = cur.dim;

      // 笔触：螺旋弧线 + 两端收锋的填充带
      for (const s of strokes) {
        const steps = 14;
        const left: Array<[number, number]> = [];
        const right: Array<[number, number]> = [];
        const wobble = Math.sin(ts / 900 + s.wobblePhase) * s.wobbleAmp;
        for (let j = 0; j <= steps; j += 1) {
          const t = j / steps;
          const ease = 1 - Math.pow(1 - t, 1.6);
          const rr = (s.innerR + (s.outerR - s.innerR) * ease) * R * expansion * (1 + wobble);
          const ang = s.a0 + rotation + s.sweep * ease + (tremor ? Math.sin(ts / 40 + s.wobblePhase) * tremor : 0);
          const x = Math.cos(ang) * rr;
          const y = Math.sin(ang) * rr;
          // 切线方向（数值差分近似）
          const ang2 = ang + 0.01;
          const rr2 = rr + R * 0.01;
          let tx = Math.cos(ang2) * rr2 - x;
          let ty = Math.sin(ang2) * rr2 - y;
          const tl = Math.hypot(tx, ty) || 1;
          tx /= tl; ty /= tl;
          const wProfile = Math.sin(Math.PI * Math.pow(t, 0.75)) * s.width * R * (state === 'speaking' ? 1 + level * 0.35 : 1);
          const nx = -ty * (wProfile / 2);
          const ny = tx * (wProfile / 2);
          left.push([x + nx, y + ny]);
          right.push([x - nx, y - ny]);
        }
        ctx.beginPath();
        ctx.moveTo(left[0][0], left[0][1]);
        for (let j = 1; j < left.length; j += 1) ctx.lineTo(left[j][0], left[j][1]);
        for (let j = right.length - 1; j >= 0; j -= 1) ctx.lineTo(right[j][0], right[j][1]);
        ctx.closePath();
        ctx.fillStyle = shadeColor(s.shade, s.alpha * 0.92);
        ctx.fill();
      }

      // 朱砂核（Boss 2026-12-01：不要像眼睛瞪着）——柔和呼吸光核：
      // 去掉偏心高光点（那是「眼神光」来源）、边缘羽化无硬圆、半径收小、
      // 透明度随呼吸周期缓慢起伏，像余烬/心跳，不直视、不瞪人。
      const glow = Math.max(0, Math.min(1.4, cur.coreGlow + (state === 'speaking' ? level * 0.55 : 0) + nodLift));
      const breathe = 0.85 + 0.15 * Math.sin((ts / cur.breathPeriod) * Math.PI * 2);
      const coreR = R * 0.06 * (1 + glow * 0.1) * (state === 'speaking' ? 1 + level * 0.14 : 1);
      const halo = ctx.createRadialGradient(0, 0, coreR * 0.3, 0, 0, coreR * (3.2 + glow));
      halo.addColorStop(0, `rgba(184,56,31,${0.22 * glow * breathe})`);
      halo.addColorStop(1, 'rgba(184,56,31,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, coreR * (3.2 + glow), 0, Math.PI * 2);
      ctx.fill();
      const softR = coreR * 1.7;
      const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, softR);
      coreGrad.addColorStop(0, `rgba(201,72,44,${0.78 * breathe})`);
      coreGrad.addColorStop(0.45, `rgba(184,56,31,${0.52 * breathe})`);
      coreGrad.addColorStop(0.78, `rgba(184,56,31,${0.18 * breathe})`);
      coreGrad.addColorStop(1, 'rgba(184,56,31,0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(0, 0, softR, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    if (staticFrame || reduced) {
      draw(performance.now());
      return;
    }

    const loop = (ts: number) => {
      raf = requestAnimationFrame(loop);
      const paused = document.hidden || (propsRef.current.pausedSource ? propsRef.current.pausedSource() : false);
      if (paused) { lastTs = ts; return; }
      // 小尺寸 30fps 封顶省电
      if (size < 52) {
        frameSkip = (frameSkip + 1) % 2;
        if (frameSkip === 1) return;
      }
      draw(ts);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [size, staticFrame]);

  return (
    // Interactions 36 · 03 Breath Rings：活体外圈呼吸环（聆听/思考时更明显，静帧不加）
    <span className={staticFrame ? undefined : 'one-breath-rings'} style={{ width: size, height: size, color: 'rgba(184,56,31,.5)' }}>
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        display: 'block',
        maxWidth: '100%',
        maxHeight: '100%',
        ...(frameless ? {} : { borderRadius: '50%' }),
      }}
    />
    </span>
  );
};
