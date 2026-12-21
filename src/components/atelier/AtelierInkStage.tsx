import React, { useEffect, useRef, useState } from 'react';
import type { Language } from '../../types/index.ts';
import { atelierInkBus, useAtelierInkState } from './atelierInkBus.ts';

interface SpineNode {
  x: number;
  y: number;
  angle: number;
}

interface KinematicFish {
  segCount: number;
  segLen: number;
  scale: number;
  speed: number;
  x: number;
  y: number;
  angle: number;
  targetAngle: number;
  swimPhase: number;
  wanderTimer: number;
  spine: SpineNode[];
}

interface InkDot {
  segIdx: number;
  xOff: number;
  yOff: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alphaBase: number;
  tx: number;
  ty: number;
  isPerimeter: boolean;
  stagger: number;
  swirlDir: number;
  phase: number;
}

interface Ripple {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
}

interface WakeLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  alpha: number;
}

interface InkFilament {
  sx: number;
  sy: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  tx: number;
  ty: number;
  rawP: number;
  speed: number;
  width: number;
  onDone: () => void;
}

interface InkHalo {
  x: number;
  y: number;
  age: number;
  duration: number;
}

function lerpAngle(a: number, b: number, t: number): number {
  const diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}

function cubicBezier(
  sx: number,
  sy: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  tx: number,
  ty: number,
  t: number,
): { x: number; y: number } {
  const inv = 1 - t;
  const inv2 = inv * inv;
  const t2 = t * t;
  return {
    x: inv2 * inv * sx + 3 * inv2 * t * c1x + 3 * inv * t2 * c2x + t2 * t * tx,
    y: inv2 * inv * sy + 3 * inv2 * t * c1y + 3 * inv * t2 * c2y + t2 * t * ty,
  };
}

class AtelierInkEngine {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  dpr = 1;
  t = 0;
  rafId: number | null = null;
  reducedMotion = false;

  pointer = { x: -999, y: -999, active: false };
  ripples: Ripple[] = [];
  wakeLines: WakeLine[] = [];
  filaments: InkFilament[] = [];
  halos: InkHalo[] = [];

  mainFish: KinematicFish;
  compFish: KinematicFish;
  mainDots: InkDot[];
  compDots: InkDot[];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;

    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const initW = typeof window !== 'undefined' ? window.innerWidth : 390;
    const initH = typeof window !== 'undefined' ? window.innerHeight : 844;
    this.w = initW;
    this.h = initH;

    // Primary 20-segment calligraphic fish (~340 particles)
    this.mainFish = this.createKinematicFish(20, 6.8, 1.0, 0.86);
    // Companion 14-segment smaller fish (~84 particles -> morphs into 46px keyboard circle)
    this.compFish = this.createKinematicFish(14, 5.4, 0.62, 0.72);

    this.mainDots = this.buildCalligraphicDots(this.mainFish, 340, 1.0, true);
    this.compDots = this.buildCalligraphicDots(this.compFish, 84, 0.62, false);
  }

  createKinematicFish(segCount: number, segLen: number, scale: number, speed: number): KinematicFish {
    const spine: SpineNode[] = [];
    const sx = this.w * 0.5 + (Math.random() - 0.5) * 90;
    const sy = this.h * 0.8 + (Math.random() - 0.5) * 40;
    const ang = Math.random() * Math.PI * 2;
    for (let i = 0; i < segCount; i++) {
      spine.push({
        x: sx - Math.cos(ang) * i * segLen,
        y: sy - Math.sin(ang) * i * segLen,
        angle: ang,
      });
    }
    return {
      segCount,
      segLen,
      scale,
      speed,
      x: sx,
      y: sy,
      angle: ang,
      targetAngle: ang,
      swimPhase: Math.random() * Math.PI * 2,
      wanderTimer: 60 + Math.random() * 110,
      spine,
    };
  }

  buildCalligraphicDots(fish: KinematicFish, count: number, scale: number, isPrimary: boolean): InkDot[] {
    const dots: InkDot[] = [];
    const segs = fish.segCount;
    const bodyEnd = Math.floor(count * 0.68);
    const finEnd = Math.floor(count * 0.84);

    for (let i = 0; i < count; i++) {
      let segIdx: number;
      let xOff: number;
      let yOff: number;
      let r: number;
      let alphaBase: number;

      if (i < bodyEnd) {
        const u = i / bodyEnd;
        segIdx = Math.min(segs - 1, Math.floor(u * segs));
        const st = segIdx / (segs - 1);
        const halfW =
          st < 0.22
            ? Math.sin((st / 0.22) * Math.PI * 0.5) * 15.5 * scale
            : Math.pow(1 - (st - 0.22) / 0.78, 1.28) * 15.5 * scale;

        const lat = Math.random() * 2 - 1;
        const spineBias = 1 - Math.abs(lat);
        xOff = (Math.random() - 0.5) * fish.segLen * 0.9;
        yOff = lat * halfW;
        r = (0.75 + spineBias * 1.15) * (0.75 + scale * 0.25);
        alphaBase = 0.22 + spineBias * (0.58 - st * 0.22);
      } else if (i < finEnd) {
        const fi = i - bodyEnd;
        const side = fi % 2 === 0 ? 1 : -1;
        const ft = (fi % 20) / 20;
        segIdx = Math.min(segs - 2, Math.floor(segs * 0.22) + (fi % 3));
        xOff = -ft * 15 * scale + (Math.random() - 0.5) * 2.4;
        yOff = (12 + ft * 21) * scale * side + (Math.random() - 0.5) * 2.4;
        r = (0.65 + (1 - ft) * 0.7) * scale;
        alphaBase = (1 - ft * 0.6) * 0.44;
      } else {
        const ti = i - finEnd;
        const stage = (ti % 4) / 3;
        segIdx = Math.max(0, segs - 4 + (ti % 4));
        const fan = Math.random() * 2 - 1;
        xOff = -stage * 14 * scale - Math.random() * 7 * scale;
        yOff = fan * (5 + stage * 22) * scale;
        r = (0.6 + (1 - Math.abs(fan)) * 0.65) * scale;
        alphaBase = (0.48 - stage * 0.2) * (1 - Math.abs(fan) * 0.42);
      }

      dots.push({
        segIdx,
        xOff,
        yOff,
        x: fish.x,
        y: fish.y,
        vx: 0,
        vy: 0,
        r,
        alphaBase,
        tx: 0,
        ty: 0,
        isPerimeter: isPrimary ? i < 250 : i < 64,
        stagger: 0.11 + (i % 13) * 0.006,
        swirlDir: (i % 2 === 0 ? 1 : -1) * (0.04 + (i % 5) * 0.012),
        phase: Math.random() * Math.PI * 2,
      });
    }
    return dots;
  }

  computeMorphTargets() {
    const snap = atelierInkBus.getSnapshot();
    const pillW = 220;
    const pillH = 48;
    const circD = 46;
    const gap = 10;
    const hasMic = snap.dockMode === 'translate';
    const micD = hasMic ? 44 : 0;
    const totalW = (hasMic ? micD + gap : 0) + pillW + gap + circD;

    const leftOffset = this.w >= 1024 ? snap.sidebarOffsetPx : 0;
    const usableW = Math.max(300, this.w - leftOffset);
    const startX = leftOffset + (usableW - totalW) * 0.5;
    const centerY = this.h - 26 - pillH * 0.5;
    const pillCX = startX + (hasMic ? micD + gap : 0) + pillW * 0.5;
    const circCX = pillCX + pillW * 0.5 + gap + circD * 0.5;

    const R = pillH * 0.5;
    const straight = pillW - pillH;
    const perim = 2 * straight + 2 * Math.PI * R;

    const perimDots = this.mainDots.filter((d) => d.isPerimeter);
    const innerDots = this.mainDots.filter((d) => !d.isPerimeter);

    perimDots.forEach((d, idx) => {
      const dist = (idx / perimDots.length) * perim;
      let px: number;
      let py: number;
      if (dist < straight) {
        px = pillCX - straight * 0.5 + dist;
        py = centerY - R;
      } else if (dist < straight + Math.PI * R) {
        const a = -Math.PI * 0.5 + (dist - straight) / R;
        px = pillCX + straight * 0.5 + Math.cos(a) * R;
        py = centerY + Math.sin(a) * R;
      } else if (dist < 2 * straight + Math.PI * R) {
        const s = dist - (straight + Math.PI * R);
        px = pillCX + straight * 0.5 - s;
        py = centerY + R;
      } else {
        const a = Math.PI * 0.5 + (dist - (2 * straight + Math.PI * R)) / R;
        px = pillCX - straight * 0.5 + Math.cos(a) * R;
        py = centerY + Math.sin(a) * R;
      }
      d.tx = px;
      d.ty = py;
    });

    innerDots.forEach((d, idx) => {
      const u = ((idx + 0.5) / innerDots.length) * 2 - 1;
      const v = Math.sin(idx * 2.39996) * 0.72;
      d.tx = pillCX + u * (pillW * 0.42);
      d.ty = centerY + v * (pillH * 0.34);
    });

    const cR = circD * 0.5;
    const cPerim = this.compDots.filter((d) => d.isPerimeter);
    const cInner = this.compDots.filter((d) => !d.isPerimeter);
    cPerim.forEach((d, idx) => {
      const a = (idx / cPerim.length) * Math.PI * 2;
      d.tx = circCX + Math.cos(a) * cR;
      d.ty = centerY + Math.sin(a) * cR;
    });
    cInner.forEach((d, idx) => {
      const a = (idx / Math.max(1, cInner.length)) * Math.PI * 2;
      d.tx = circCX + Math.cos(a) * (cR * 0.55);
      d.ty = centerY + Math.sin(a) * (cR * 0.55);
    });
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w <= 0 || h <= 0) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const leftPad = this.w >= 1024 ? atelierInkBus.getSnapshot().sidebarOffsetPx + 60 : 60;
    [this.mainFish, this.compFish].forEach((f) => {
      f.x = Math.max(leftPad, Math.min(this.w - 60, f.x));
      f.y = Math.max(this.h * 0.62, Math.min(this.h - 56, f.y));
    });
    this.computeMorphTargets();
  }

  spawnRipple(x: number, y: number, maxR = 64) {
    if (this.reducedMotion) return;
    this.ripples.push({ x, y, r: 4, maxR, alpha: 0.14 });
  }

  launchInkFilaments(tx: number, ty: number, onArrive?: () => void, count = 2) {
    if (this.reducedMotion || this.w <= 0 || this.h <= 0) {
      onArrive?.();
      return;
    }
    let arrived = false;
    for (let i = 0; i < count; i++) {
      const src = this.mainDots[Math.floor(Math.random() * this.mainDots.length)];
      const sx = src ? src.x : this.mainFish.x;
      const sy = src ? src.y : this.mainFish.y;

      const c1x = sx + (Math.random() - 0.5) * 84;
      const c1y = sy + (ty - sy) * 0.36 + (Math.random() - 0.5) * 40;
      const c2x = tx + (Math.random() - 0.5) * 44;
      const c2y = ty + (sy - ty) * 0.22;

      this.filaments.push({
        sx,
        sy,
        c1x,
        c1y,
        c2x,
        c2y,
        tx,
        ty,
        rawP: 0,
        speed: 0.056 + Math.random() * 0.016,
        width: 0.6 + Math.random() * 0.5,
        onDone: () => {
          if (!arrived) {
            arrived = true;
            this.halos.push({ x: tx, y: ty, age: 0, duration: 12 });
            onArrive?.();
          }
        },
      });
    }
  }

  updateFish(fish: KinematicFish, isLive: boolean, isPrimary: boolean, awake: boolean, isAmbient: boolean) {
    fish.wanderTimer--;
    if (fish.wanderTimer <= 0) {
      fish.targetAngle += (Math.random() - 0.5) * 1.1;
      fish.wanderTimer = 55 + Math.random() * 120;
    }

    const snap = atelierInkBus.getSnapshot();
    const leftEdge = (this.w >= 1024 ? snap.sidebarOffsetPx : 0) + Math.min(72, this.w * 0.14);
    const rightEdge = this.w - Math.min(72, this.w * 0.14);
    // In ambient mode (Library/Language/Chat/Home), stay peacefully in the lower margin water
    const topB = isAmbient ? this.h * 0.72 : this.h * 0.58;
    const botB = this.h - 46;

    if (fish.x < leftEdge) fish.targetAngle = lerpAngle(fish.targetAngle, 0, 0.07);
    else if (fish.x > rightEdge) fish.targetAngle = lerpAngle(fish.targetAngle, Math.PI, 0.07);
    if (fish.y < topB) fish.targetAngle = lerpAngle(fish.targetAngle, Math.PI * 0.5, 0.08);
    else if (fish.y > botB) fish.targetAngle = lerpAngle(fish.targetAngle, -Math.PI * 0.5, 0.08);

    if (this.pointer.active && !awake) {
      const dx = fish.x - this.pointer.x;
      const dy = fish.y - this.pointer.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 118 && dist > 1) {
        fish.targetAngle = lerpAngle(fish.targetAngle, Math.atan2(dy, dx), 0.085);
        if (isPrimary && Math.random() < 0.05) {
          this.spawnRipple(this.pointer.x, this.pointer.y, 56);
        }
      }
    }

    fish.angle = lerpAngle(fish.angle, fish.targetAngle, 0.03);
    const spd = fish.speed * (isLive ? 1.24 : isAmbient ? 0.82 : 1.0);
    fish.swimPhase += isLive ? 0.105 : 0.082;

    fish.x += Math.cos(fish.angle) * spd;
    fish.y += Math.sin(fish.angle) * spd;
    fish.spine[0].x = fish.x;
    fish.spine[0].y = fish.y;
    fish.spine[0].angle = fish.angle;

    for (let i = 1; i < fish.segCount; i++) {
      const prev = fish.spine[i - 1];
      const cur = fish.spine[i];
      let ang = Math.atan2(prev.y - cur.y, prev.x - cur.x);
      const sway = Math.sin(fish.swimPhase - i * 0.36) * (0.018 + (i / fish.segCount) * 0.085);
      ang += sway;
      cur.x = prev.x - Math.cos(ang) * fish.segLen;
      cur.y = prev.y - Math.sin(ang) * fish.segLen;
      cur.angle = ang;
    }

    if (isPrimary && !awake && Math.random() < 0.2) {
      const tail = fish.spine[fish.segCount - 1];
      const prev = fish.spine[fish.segCount - 2];
      this.wakeLines.push({
        x1: prev.x,
        y1: prev.y,
        x2: tail.x,
        y2: tail.y,
        alpha: isAmbient ? 0.08 : 0.12,
      });
    }
  }

  updateAndDrawDots(
    dots: InkDot[],
    fish: KinematicFish,
    awake: boolean,
    isPrimary: boolean,
    aiHolding: boolean,
    ambientFade: number,
  ) {
    const ctx = this.ctx;
    for (let i = 0; i < dots.length; i++) {
      const d = dots[i];
      let gx: number;
      let gy: number;
      let alpha: number;
      let radius: number;

      if (awake) {
        const breathX = Math.cos(this.t * 2.1 + d.phase) * 0.38;
        let breathY = Math.sin(this.t * 2.1 + d.phase) * 0.38;
        if (isPrimary && aiHolding) {
          breathY += Math.sin(this.t * 17 + d.tx * 0.08) * (d.isPerimeter ? 2.8 : 1.5);
        }
        gx = d.tx + breathX;
        gy = d.ty + breathY;
        alpha = d.isPerimeter ? 0.66 : 0.12;
        radius = d.isPerimeter ? 1.05 : 0.78;
      } else {
        const seg = fish.spine[d.segIdx];
        const cos = Math.cos(seg.angle);
        const sin = Math.sin(seg.angle);
        gx = seg.x + d.xOff * cos - d.yOff * sin;
        gy = seg.y + d.xOff * sin + d.yOff * cos;
        alpha = d.alphaBase * (isPrimary ? 0.88 : 0.62) * ambientFade;
        radius = d.r;
      }

      const dx = gx - d.x;
      const dy = gy - d.y;
      const dist = Math.hypot(dx, dy);
      let swirlX = 0;
      let swirlY = 0;
      if (dist > 6 && dist < 240) {
        swirlX = -dy * d.swirlDir;
        swirlY = dx * d.swirlDir;
      }

      d.vx = (d.vx + (dx + swirlX) * d.stagger) * 0.72;
      d.vy = (d.vy + (dy + swirlY) * d.stagger) * 0.72;
      d.x += d.vx;
      d.y += d.vy;

      ctx.fillStyle = `rgba(20, 20, 19, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  renderFrame() {
    const snap = atelierInkBus.getSnapshot();
    const ctx = this.ctx;
    if (!this.w || !this.h) return;

    ctx.clearRect(0, 0, this.w, this.h);
    if (snap.suspended) return;

    const isAmbient = snap.dockMode === 'ambient';
    const awake = !isAmbient && snap.awake;
    const isLive = snap.isLive || snap.aiHolding || snap.trRunning || snap.trMicActive;
    const ambientFade = isAmbient ? 0.56 : 1.0;

    if (!this.reducedMotion) {
      this.t += 0.016;
      this.updateFish(this.mainFish, isLive, true, awake, isAmbient);
      this.updateFish(this.compFish, isLive, false, awake, isAmbient);
    }

    // 1. Hairline Water Ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += 0.75;
      rp.alpha *= 0.97;
      ctx.strokeStyle = `rgba(20, 20, 19, ${rp.alpha.toFixed(3)})`;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.stroke();
      if (rp.r >= rp.maxR || rp.alpha < 0.008) this.ripples.splice(i, 1);
    }

    // 2. Faint Ink Wake Trails
    for (let i = this.wakeLines.length - 1; i >= 0; i--) {
      const wk = this.wakeLines[i];
      wk.alpha *= 0.96;
      ctx.strokeStyle = `rgba(20, 20, 19, ${wk.alpha.toFixed(3)})`;
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(wk.x1, wk.y1);
      ctx.lineTo(wk.x2, wk.y2);
      ctx.stroke();
      if (wk.alpha < 0.008) this.wakeLines.splice(i, 1);
    }

    // 3. Companion Fish & Primary Calligraphic Fish
    this.updateAndDrawDots(this.compDots, this.compFish, awake, false, false, ambientFade);
    this.updateAndDrawDots(this.mainDots, this.mainFish, awake, true, snap.aiHolding, ambientFade);

    // 4. Cubic Bezier Ink Filaments
    for (let i = this.filaments.length - 1; i >= 0; i--) {
      const f = this.filaments[i];
      f.rawP += f.speed;
      const pHead = 1 - Math.pow(1 - Math.min(1, f.rawP), 2.35);
      const pTail = Math.max(0, pHead - 0.34);

      const head = cubicBezier(f.sx, f.sy, f.c1x, f.c1y, f.c2x, f.c2y, f.tx, f.ty, pHead);
      const mid = cubicBezier(f.sx, f.sy, f.c1x, f.c1y, f.c2x, f.c2y, f.tx, f.ty, (pHead + pTail) * 0.5);
      const tail = cubicBezier(f.sx, f.sy, f.c1x, f.c1y, f.c2x, f.c2y, f.tx, f.ty, pTail);

      const grad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
      grad.addColorStop(0, 'rgba(20, 20, 19, 0)');
      grad.addColorStop(0.62, 'rgba(20, 20, 19, 0.36)');
      grad.addColorStop(1, 'rgba(20, 20, 19, 0.84)');

      ctx.strokeStyle = grad;
      ctx.lineWidth = f.width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.quadraticCurveTo(mid.x, mid.y, head.x, head.y);
      ctx.stroke();

      ctx.fillStyle = 'rgba(20, 20, 19, 0.82)';
      ctx.beginPath();
      ctx.arc(head.x, head.y, 1.0, 0, Math.PI * 2);
      ctx.fill();

      if (f.rawP >= 1) {
        f.onDone();
        this.filaments.splice(i, 1);
      }
    }

    // 5. 200ms Ink-Settling Micro-Halos
    for (let i = this.halos.length - 1; i >= 0; i--) {
      const hl = this.halos[i];
      hl.age++;
      const k = hl.age / hl.duration;
      ctx.strokeStyle = `rgba(20, 20, 19, ${((1 - k) * 0.28).toFixed(3)})`;
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.arc(hl.x, hl.y, 0.8 + k * 2.6, 0, Math.PI * 2);
      ctx.stroke();
      if (hl.age >= hl.duration) this.halos.splice(i, 1);
    }
  }

  start() {
    if (this.rafId !== null) return;
    const loop = () => {
      this.renderFrame();
      this.rafId = window.requestAnimationFrame(loop);
    };
    this.rafId = window.requestAnimationFrame(loop);
  }

  stop() {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

export const AtelierInkStage: React.FC<{ lang: Language }> = ({ lang }) => {
  const snap = useAtelierInkState();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<AtelierInkEngine | null>(null);
  const kbInputRef = useRef<HTMLInputElement | null>(null);
  const [kbValue, setKbValue] = useState('');
  const [dockVisible, setDockVisible] = useState(false);

  // Sync delayed 170ms fade-in of hit controls after morph starts
  useEffect(() => {
    if (snap.dockMode === 'ambient' || !snap.awake || snap.suspended) {
      setDockVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setDockVisible(true), 170);
    return () => window.clearTimeout(timer);
  }, [snap.awake, snap.dockMode, snap.suspended]);

  // Focus keyboard input when opened
  useEffect(() => {
    if (snap.kbOpen) {
      const t = window.setTimeout(() => kbInputRef.current?.focus(), 30);
      return () => window.clearTimeout(t);
    }
  }, [snap.kbOpen]);

  // Recompute morph targets when dock mode or sidebar width changes
  useEffect(() => {
    engineRef.current?.computeMorphTargets();
  }, [snap.dockMode, snap.sidebarOffsetPx, snap.awake]);

  // Boot/suspend 60fps canvas engine
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || snap.suspended) {
      engineRef.current?.stop();
      return;
    }

    let engine = engineRef.current;
    if (!engine || engine.canvas !== canvas) {
      engine = new AtelierInkEngine(canvas);
      engineRef.current = engine;
    }
    engine.resize();
    engine.start();

    const onResize = () => engine?.resize();
    window.addEventListener('resize', onResize, { passive: true });

    const unsubFilament = atelierInkBus.onFilament((req) => {
      engine?.launchInkFilaments(req.tx, req.ty, req.onArrive, req.count ?? 2);
    });
    const unsubRipple = atelierInkBus.onRipple((req) => {
      engine?.spawnRipple(req.x, req.y, req.maxR ?? 64);
    });

    let dragOrigin: { x: number; y: number } | null = null;
    const onWheel = () => {
      if (atelierInkBus.getSnapshot().dockMode !== 'ambient') {
        atelierInkBus.wakeControls();
      }
    };
    const onTouchMove = () => {
      if (atelierInkBus.getSnapshot().dockMode !== 'ambient') {
        atelierInkBus.wakeControls();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('header, aside, form, button, input, textarea, select, [role="dialog"]')) {
        return;
      }
      const cur = atelierInkBus.getSnapshot();
      dragOrigin = { x: e.clientX, y: e.clientY };
      if (cur.dockMode !== 'ambient' && !cur.awake && e.clientY > window.innerHeight * 0.56) {
        engine?.spawnRipple(e.clientX, e.clientY, 66);
        atelierInkBus.wakeControls();
      } else if (cur.dockMode !== 'ambient' && cur.awake) {
        atelierInkBus.scheduleSleep();
      } else if (cur.dockMode === 'ambient' && e.clientY > window.innerHeight * 0.72) {
        engine?.spawnRipple(e.clientX, e.clientY, 52);
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!engine) return;
      engine.pointer.x = e.clientX;
      engine.pointer.y = e.clientY;
      engine.pointer.active = true;
      if (dragOrigin && atelierInkBus.getSnapshot().dockMode !== 'ambient') {
        if (Math.hypot(e.clientX - dragOrigin.x, e.clientY - dragOrigin.y) > 16) {
          atelierInkBus.wakeControls();
          dragOrigin = null;
        }
      }
    };
    const onPointerUp = () => {
      dragOrigin = null;
    };
    const onPointerLeave = () => {
      if (engine) engine.pointer.active = false;
    };

    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave, { passive: true });

    return () => {
      engine?.stop();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('mouseleave', onPointerLeave);
      unsubFilament();
      unsubRipple();
    };
  }, [snap.suspended]);

  if (snap.suspended) return null;

  const isInteractiveDock = snap.dockMode === 'ai' || snap.dockMode === 'translate';
  const isTranslate = snap.dockMode === 'translate';

  const pillLabel =
    snap.pillLabelOverride ||
    (snap.dockMode === 'ai'
      ? snap.aiHolding
        ? lang === 'en'
          ? 'Listening · Release'
          : '聆听中 · 松开落纸'
        : lang === 'en'
          ? 'Hold to Speak'
          : '按住说话'
      : snap.trRunning
        ? lang === 'en'
          ? 'Stop Translate'
          : '停止翻译'
        : lang === 'en'
          ? 'Start Translate'
          : '开始翻译');

  const handlePillPointerDown = (e: React.PointerEvent | React.MouseEvent | React.TouchEvent) => {
    if (snap.dockMode !== 'ai') return;
    e.preventDefault();
    atelierInkBus.getHandlers().onAiVoiceDown?.();
  };

  const handlePillPointerUp = (e: React.PointerEvent | React.MouseEvent | React.TouchEvent) => {
    if (snap.dockMode !== 'ai' || !snap.aiHolding) return;
    e.preventDefault();
    atelierInkBus.getHandlers().onAiVoiceUp?.();
  };

  const handlePillClick = () => {
    if (snap.dockMode === 'translate') {
      atelierInkBus.getHandlers().onTrToggleStream?.();
      atelierInkBus.scheduleSleep();
    }
  };

  const handleKbSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = kbValue.trim();
    if (!trimmed) return;
    setKbValue('');
    atelierInkBus.closeKeyboard();
    if (snap.dockMode === 'ai') {
      atelierInkBus.getHandlers().onAiTextSubmit?.(trimmed);
    } else if (snap.dockMode === 'translate') {
      atelierInkBus.getHandlers().onTrTextSubmit?.(trimmed);
    }
  };

  const dockContainerStyle: React.CSSProperties =
    typeof window !== 'undefined' && window.innerWidth >= 1024 && snap.sidebarOffsetPx > 0
      ? { left: `${snap.sidebarOffsetPx}px`, right: 0 }
      : { left: 0, right: 0 };

  return (
    <>
      {/* Archival Cotton Paper Fiber Micro-Noise & Window-Light Vignette */}
      <div className="atelier-paper-veil" aria-hidden="true" />

      {/* Swiss Print / Leica Viewfinder Registration Marks (6px, 0.5px) */}
      <span className="atelier-reg-mark atelier-reg-tl" aria-hidden="true" />
      <span className="atelier-reg-mark atelier-reg-tr" aria-hidden="true" />
      <span className="atelier-reg-mark atelier-reg-bl" aria-hidden="true" />
      <span className="atelier-reg-mark atelier-reg-br" aria-hidden="true" />

      {/* Persistent 60fps Calligraphic Ink Fish + Vortex Morph + Filaments Canvas */}
      <canvas
        ref={canvasRef}
        id="atelier-global-canvas"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[36] block h-full w-full"
      />

      {/* Interactive Morphed Dock Layer (AI Center & Live Translate) */}
      {isInteractiveDock && (
        <>
          {/* Interim Voice Whisper */}
          {snap.whisperText && (
            <div
              style={dockContainerStyle}
              className="pointer-events-none fixed bottom-[86px] z-[44] px-6 text-center text-[12px] text-[var(--ink-stone)] truncate"
            >
              {snap.whisperText}
            </div>
          )}

          {/* Borderless 0.75px Underlined Input Bar */}
          <form
            onSubmit={handleKbSubmit}
            style={{
              left:
                typeof window !== 'undefined' && window.innerWidth >= 1024 && snap.sidebarOffsetPx > 0
                  ? `calc(50% + ${snap.sidebarOffsetPx / 2}px)`
                  : '50%',
            }}
            className={`fixed bottom-[88px] z-[46] flex w-[min(360px,calc(100vw-40px))] -translate-x-1/2 items-center gap-1.5 border-b border-[var(--ink-primary)] bg-[rgba(244,243,238,0.92)] px-1 py-1.5 transition-all duration-200 ${
              snap.kbOpen
                ? 'pointer-events-auto translate-y-0 opacity-100'
                : 'pointer-events-none translate-y-2.5 opacity-0'
            }`}
          >
            <input
              ref={kbInputRef}
              type="text"
              value={kbValue}
              onChange={(e) => setKbValue(e.target.value)}
              autoComplete="off"
              placeholder={
                snap.dockMode === 'ai'
                  ? lang === 'en'
                    ? 'Ask ONE or write a thought…'
                    : '向 ONE 提问或写下思绪…'
                  : lang === 'en'
                    ? 'Type text to translate & condense…'
                    : '输入任意句子翻译并凝字…'
              }
              className="min-w-0 flex-1 border-none bg-transparent px-1 py-1 text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
            />
            <button
              type="submit"
              title={lang === 'en' ? 'Send' : '发送'}
              className="cursor-pointer px-2 py-1 text-[14px] text-[var(--ink-stone)] transition-colors hover:text-[var(--ink-primary)]"
            >
              →
            </button>
            <button
              type="button"
              onClick={() => atelierInkBus.closeKeyboard()}
              title={lang === 'en' ? 'Close' : '关闭'}
              className="cursor-pointer px-1.5 py-1 text-[13px] text-[var(--ink-stone)] transition-colors hover:text-[var(--ink-primary)]"
            >
              ✕
            </button>
          </form>

          {/* 1:1 Aligned Morphed Controls Hit Layer */}
          <div
            style={dockContainerStyle}
            aria-hidden={!dockVisible}
            className={`fixed bottom-[26px] z-[42] flex items-center justify-center gap-[10px] transition-opacity duration-250 ${
              dockVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            {isTranslate && (
              <button
                type="button"
                onClick={() => {
                  atelierInkBus.getHandlers().onTrToggleMic?.();
                  atelierInkBus.scheduleSleep();
                }}
                title={lang === 'en' ? 'Live microphone' : '实时语音收音'}
                aria-label={lang === 'en' ? 'Live microphone' : '实时语音收音'}
                className={`inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-full border transition-colors ${
                  dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
                } ${
                  snap.trMicActive
                    ? 'border-[var(--accent-vermilion)] bg-[rgba(244,243,238,0.72)] text-[var(--accent-vermilion)]'
                    : 'border-[rgba(20,20,19,0.24)] bg-[rgba(244,243,238,0.58)] text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" y1="19" x2="12" y2="22" />
                </svg>
              </button>
            )}

            <button
              type="button"
              onMouseDown={handlePillPointerDown}
              onMouseUp={handlePillPointerUp}
              onMouseLeave={handlePillPointerUp}
              onTouchStart={handlePillPointerDown}
              onTouchEnd={handlePillPointerUp}
              onTouchCancel={handlePillPointerUp}
              onClick={handlePillClick}
              className={`inline-flex h-[48px] w-[220px] select-none touch-none cursor-pointer items-center justify-center gap-2 rounded-full border border-[rgba(20,20,19,0.24)] bg-[rgba(244,243,238,0.52)] text-[13px] font-medium tracking-[0.10em] text-[var(--ink-primary)] transition-colors hover:border-[rgba(20,20,19,0.44)] hover:bg-[rgba(244,243,238,0.76)] ${
                dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {pillLabel}
            </button>

            <button
              type="button"
              onClick={() => atelierInkBus.openKeyboard()}
              title={lang === 'en' ? 'Keyboard input' : '键盘输入'}
              aria-label={lang === 'en' ? 'Keyboard input' : '键盘输入'}
              className={`inline-flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full border border-[rgba(20,20,19,0.24)] bg-[rgba(244,243,238,0.52)] text-[var(--ink-primary)] transition-colors hover:border-[rgba(20,20,19,0.44)] hover:bg-[rgba(244,243,238,0.76)] ${
                dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="2" y="5" width="20" height="14" rx="2.5" />
                <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8" />
              </svg>
            </button>
          </div>

          {/* Initial 10px Archival Whisper (fades out once user interacts) */}
          {!snap.hasWokenOnce && (
            <div
              style={dockContainerStyle}
              className="pointer-events-none fixed bottom-[20px] z-[38] text-center font-mono text-[10px] tracking-[0.14em] text-[var(--ink-archive)]"
            >
              {lang === 'en' ? 'SWIPE OR TAP WATER TO WAKE CONTROLS' : '轻滑或轻触底部水域唤起操控'}
            </div>
          )}
        </>
      )}
    </>
  );
};
