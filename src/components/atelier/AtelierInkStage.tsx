import React, { useEffect, useRef, useState } from 'react';
import type { Language } from '../../types/index.ts';
import { atelierInkBus, useAtelierInkState } from './atelierInkBus.ts';

interface SpineNode {
  x: number;
  y: number;
  angle: number;
  curv: number;
}

interface TailTip {
  x: number;
  y: number;
}

interface KinematicFish {
  segCount: number;
  segLen: number;
  scale: number;
  baseSpeed: number;
  speed: number;
  x: number;
  y: number;
  angle: number;
  targetAngle: number;
  angularVel: number;
  swimPhase: number;
  glidePhase: number;
  wanderTimer: number;
  spine: SpineNode[];
  tailUpper: TailTip[];
  tailLower: TailTip[];
  finLeftLag: number;
  finRightLag: number;
  hasVermilionCrown: boolean;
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
  stretch: number;
}

interface Ripple {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
  doubleRing: boolean;
}

interface InkCloudWake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  maxR: number;
  alpha: number;
  rot: number;
  aspect: number;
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

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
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

/**
 * Anatomical Koi / Sumi-e Ink Fish half-width profile along normalized spine t in [0, 1].
 * Sculpted rounded brow -> broad muscular shoulders at t=0.22 -> tapered flowing peduncle.
 */
function fishHalfWidth(st: number, scale: number): number {
  if (st < 0.06) {
    return (0.28 + Math.sin((st / 0.06) * Math.PI * 0.5) * 0.42) * 14.8 * scale;
  }
  if (st < 0.24) {
    const k = (st - 0.06) / 0.18;
    return (0.7 + Math.sin(k * Math.PI * 0.5) * 0.34) * 14.8 * scale;
  }
  const k = (st - 0.24) / 0.76;
  return Math.max(0.9 * scale, Math.pow(1 - k, 1.48) * 15.4 * scale);
}

/**
 * Pre-renders an organic Xuan-paper wet-ink diffusion dab (feathered capillary edge)
 * onto a small offscreen canvas so 60fps ink-wash rendering stays silky smooth.
 */
function createInkWashStamp(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0, 'rgba(20, 20, 19, 0.42)');
  grad.addColorStop(0.32, 'rgba(26, 25, 23, 0.22)');
  grad.addColorStop(0.64, 'rgba(34, 33, 30, 0.08)');
  grad.addColorStop(0.86, 'rgba(42, 41, 38, 0.02)');
  grad.addColorStop(1, 'rgba(42, 41, 38, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(half, half, half, 0, Math.PI * 2);
  ctx.fill();

  // Subtle organic rice-paper capillary speckle
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + (i % 3) * 0.22;
    const dist = half * (0.28 + ((i * 37) % 100) / 185);
    const rx = half + Math.cos(a) * dist;
    const ry = half + Math.sin(a) * dist;
    const rr = 3.5 + ((i * 19) % 10);
    const g2 = ctx.createRadialGradient(rx, ry, 0, rx, ry, rr);
    g2.addColorStop(0, 'rgba(20, 20, 19, 0.065)');
    g2.addColorStop(1, 'rgba(20, 20, 19, 0)');
    ctx.fillStyle = g2;
    ctx.beginPath();
    ctx.arc(rx, ry, rr, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

class AtelierInkEngine {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  washStamp: HTMLCanvasElement | null;
  w = 0;
  h = 0;
  dpr = 1;
  t = 0;
  rafId: number | null = null;
  reducedMotion = false;
  morphBlend = 0; // 0 = painted Sumi-e fish, 1 = vortex-morphed crisp ink controls

  pointer = { x: -999, y: -999, active: false, vx: 0, vy: 0 };
  ripples: Ripple[] = [];
  inkClouds: InkCloudWake[] = [];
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
    this.washStamp = createInkWashStamp();

    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const initW = typeof window !== 'undefined' ? window.innerWidth : 390;
    const initH = typeof window !== 'undefined' ? window.innerHeight : 844;
    this.w = initW;
    this.h = initH;

    // Primary 26-segment Sumi-e Koi (~360 particles for seamless vortex-to-pill morph)
    this.mainFish = this.createKinematicFish(26, 5.4, 1.06, 0.94, true);
    // Companion 18-segment pale-wash ink minnow (~96 particles for vortex-to-circle morph)
    this.compFish = this.createKinematicFish(18, 4.4, 0.64, 0.78, false);

    this.mainDots = this.buildCalligraphicDots(this.mainFish, 360, 1.06, true);
    this.compDots = this.buildCalligraphicDots(this.compFish, 96, 0.64, false);
  }

  createKinematicFish(
    segCount: number,
    segLen: number,
    scale: number,
    baseSpeed: number,
    hasVermilionCrown: boolean,
  ): KinematicFish {
    const spine: SpineNode[] = [];
    const sx = this.w * (hasVermilionCrown ? 0.44 : 0.6) + (Math.random() - 0.5) * 80;
    const sy = this.h * (hasVermilionCrown ? 0.87 : 0.90) + (Math.random() - 0.5) * 18;
    const ang = hasVermilionCrown ? -0.18 : Math.PI + 0.24;
    for (let i = 0; i < segCount; i++) {
      spine.push({
        x: sx - Math.cos(ang) * i * segLen,
        y: sy - Math.sin(ang) * i * segLen,
        angle: ang,
        curv: 0,
      });
    }
    const tailAnchor = spine[segCount - 1];
    const tailUpper: TailTip[] = [];
    const tailLower: TailTip[] = [];
    for (let k = 0; k < 5; k++) {
      const dist = (k + 1) * 7.2 * scale;
      tailUpper.push({
        x: tailAnchor.x - Math.cos(ang - 0.34) * dist,
        y: tailAnchor.y - Math.sin(ang - 0.34) * dist,
      });
      tailLower.push({
        x: tailAnchor.x - Math.cos(ang + 0.34) * dist,
        y: tailAnchor.y - Math.sin(ang + 0.34) * dist,
      });
    }
    return {
      segCount,
      segLen,
      scale,
      baseSpeed,
      speed: baseSpeed,
      x: sx,
      y: sy,
      angle: ang,
      targetAngle: ang,
      angularVel: 0,
      swimPhase: Math.random() * Math.PI * 2,
      glidePhase: Math.random() * Math.PI * 2,
      wanderTimer: 70 + Math.random() * 110,
      spine,
      tailUpper,
      tailLower,
      finLeftLag: 0,
      finRightLag: 0,
      hasVermilionCrown,
    };
  }

  buildCalligraphicDots(fish: KinematicFish, count: number, scale: number, isPrimary: boolean): InkDot[] {
    const dots: InkDot[] = [];
    const segs = fish.segCount;
    const bodyEnd = Math.floor(count * 0.66);
    const finEnd = Math.floor(count * 0.83);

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
        const halfW = fishHalfWidth(st, scale);
        const lat = Math.random() * 2 - 1;
        const spineBias = 1 - Math.abs(lat);
        xOff = (Math.random() - 0.5) * fish.segLen * 0.9;
        yOff = lat * halfW;
        r = (0.7 + spineBias * 1.25) * (0.76 + scale * 0.24);
        alphaBase = 0.24 + spineBias * (0.62 - st * 0.22);
      } else if (i < finEnd) {
        const fi = i - bodyEnd;
        const side = fi % 2 === 0 ? 1 : -1;
        const ft = (fi % 20) / 20;
        segIdx = Math.min(segs - 2, Math.floor(segs * 0.24) + (fi % 3));
        xOff = -ft * 16 * scale + (Math.random() - 0.5) * 2.4;
        yOff = (11 + ft * 24) * scale * side + (Math.random() - 0.5) * 2.4;
        r = (0.65 + (1 - ft) * 0.72) * scale;
        alphaBase = (1 - ft * 0.62) * 0.42;
      } else {
        const ti = i - finEnd;
        const stage = (ti % 4) / 3;
        segIdx = Math.max(0, segs - 4 + (ti % 4));
        const fan = Math.random() * 2 - 1;
        xOff = -stage * 18 * scale - Math.random() * 8 * scale;
        yOff = fan * (6 + stage * 25) * scale;
        r = (0.58 + (1 - Math.abs(fan)) * 0.68) * scale;
        alphaBase = (0.46 - stage * 0.2) * (1 - Math.abs(fan) * 0.4);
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
        isPerimeter: isPrimary ? i < 268 : i < 72,
        stagger: 0.115 + (i % 13) * 0.006,
        swirlDir: (i % 2 === 0 ? 1 : -1) * (0.045 + (i % 5) * 0.012),
        phase: Math.random() * Math.PI * 2,
        stretch: 1.0 + (i % 4) * 0.28,
      });
    }
    return dots;
  }

  /**
   * Aligns 220x48 primary pill & 46x46 companion circle morph targets 1:1 with the hit layer.
   */
  computeMorphTargets() {
    const snap = atelierInkBus.getSnapshot();
    const pillW = 220;
    const pillH = 48;
    const circD = 46;
    const auxD = 44;
    const gap = 10;
    const hasLeftAux = snap.dockMode === 'translate' || snap.dockMode === 'home';
    const totalW = (hasLeftAux ? auxD + gap : 0) + pillW + gap + circD;
    const leftOffset = this.w >= 1024 ? snap.sidebarOffsetPx : 0;
    const usableW = Math.max(300, this.w - leftOffset);
    const startX = leftOffset + (usableW - totalW) * 0.5;
    const centerY = this.h - 26 - pillH * 0.5;
    const pillCX = startX + (hasLeftAux ? auxD + gap : 0) + pillW * 0.5;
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
      f.x = clamp(f.x, leftPad, this.w - 60);
      f.y = clamp(f.y, this.h * 0.82, this.h - 46);
    });
    this.computeMorphTargets();
  }

  spawnRipple(x: number, y: number, maxR = 68, doubleRing = true) {
    if (this.reducedMotion) return;
    if (this.ripples.length > 14) this.ripples.shift();
    this.ripples.push({ x, y, r: 4, maxR, alpha: 0.16, doubleRing });
  }

  spawnInkCloud(x: number, y: number, angle: number, baseR: number, alpha: number) {
    if (this.reducedMotion) return;
    if (this.inkClouds.length > 36) this.inkClouds.shift();
    this.inkClouds.push({
      x: x + (Math.random() - 0.5) * 4,
      y: y + (Math.random() - 0.5) * 4,
      vx: -Math.cos(angle) * 0.14 + (Math.random() - 0.5) * 0.12,
      vy: -Math.sin(angle) * 0.14 + (Math.random() - 0.5) * 0.12,
      r: baseR,
      maxR: baseR * (2.6 + Math.random() * 1.4),
      alpha,
      rot: angle + (Math.random() - 0.5) * 0.6,
      aspect: 0.58 + Math.random() * 0.35,
    });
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
      const c1x = sx + (Math.random() - 0.5) * 88;
      const c1y = sy + (ty - sy) * 0.36 + (Math.random() - 0.5) * 42;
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
        speed: 0.052 + Math.random() * 0.016,
        width: 0.75 + Math.random() * 0.65,
        onDone: () => {
          if (!arrived) {
            arrived = true;
            this.halos.push({ x: tx, y: ty, age: 0, duration: 14 });
            onArrive?.();
          }
        },
      });
    }
  }

  updateFish(
    fish: KinematicFish,
    partner: KinematicFish,
    isLive: boolean,
    isPrimary: boolean,
    awake: boolean,
    isAmbient: boolean,
  ) {
    fish.wanderTimer--;
    if (fish.wanderTimer <= 0) {
      // Gentle meandering calligraphic curves
      fish.targetAngle += (Math.random() - 0.5) * 1.25;
      fish.wanderTimer = 65 + Math.random() * 135;
    }

    const snap = atelierInkBus.getSnapshot();
    const clearance = Math.max(0, snap.bottomClearancePx || 0);
    const leftEdge = (this.w >= 1024 ? snap.sidebarOffsetPx : 0) + Math.min(84, this.w * 0.14);
    const rightEdge = this.w - Math.min(84, this.w * 0.14);
    const isHomeMode = snap.dockMode === 'home';
    const isShortScreen = this.h <= 790;
    const botB = this.h - (isHomeMode ? (isShortScreen ? 28 : 34) : 46) - clearance;
    const rawTop = isAmbient
      ? this.h * 0.86
      : isHomeMode
        ? Math.max(this.h - (isShortScreen ? 72 : 86) - clearance, this.h * (isShortScreen ? 0.9 : 0.87))
        : this.h * 0.74;
    const topB = Math.min(rawTop, Math.max(120, botB - (isHomeMode ? (isShortScreen ? 32 : 40) : 72)));

    // Soft curved bank turning (never sharp bounces)
    if (fish.x < leftEdge) fish.targetAngle = lerpAngle(fish.targetAngle, 0, 0.065);
    else if (fish.x > rightEdge) fish.targetAngle = lerpAngle(fish.targetAngle, Math.PI, 0.065);
    if (fish.y < topB) fish.targetAngle = lerpAngle(fish.targetAngle, Math.PI * 0.5, 0.072);
    else if (fish.y > botB) fish.targetAngle = lerpAngle(fish.targetAngle, -Math.PI * 0.5, 0.072);

    // Subtle companion schooling affinity (companion gently orbits / follows main fish at respectful distance)
    if (!isPrimary) {
      const pdx = partner.x - fish.x;
      const pdy = partner.y - fish.y;
      const pDist = Math.hypot(pdx, pdy);
      if (pDist > 210) {
        fish.targetAngle = lerpAngle(fish.targetAngle, Math.atan2(pdy, pdx), 0.018);
      } else if (pDist < 72 && pDist > 1) {
        fish.targetAngle = lerpAngle(fish.targetAngle, Math.atan2(-pdy, -pdx), 0.035);
      }
    }

    // Organic pointer interaction (water disturbance causes graceful turn + double ripple)
    let boost = 0;
    if (this.pointer.active && !awake) {
      const dx = fish.x - this.pointer.x;
      const dy = fish.y - this.pointer.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 132 && dist > 1) {
        const away = Math.atan2(dy, dx);
        fish.targetAngle = lerpAngle(fish.targetAngle, away, 0.09);
        boost = clamp((132 - dist) / 132, 0, 1) * 0.45;
        if (isPrimary && Math.random() < 0.055) {
          this.spawnRipple(this.pointer.x, this.pointer.y, 62, true);
        }
      }
    }

    const prevAngle = fish.angle;
    fish.angle = lerpAngle(fish.angle, fish.targetAngle, 0.028);
    const rawAngVel = ((fish.angle - prevAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    fish.angularVel = fish.angularVel * 0.85 + rawAngVel * 0.15;

    // Biological burst-and-glide rhythm (stroke -> graceful glide -> stroke)
    fish.glidePhase += isLive ? 0.038 : 0.022;
    const strokePulse = 0.5 + 0.5 * Math.sin(fish.glidePhase); // 0..1
    const glideFactor = 0.72 + strokePulse * 0.44;
    const targetSpeed = fish.baseSpeed * glideFactor * (isLive ? 1.24 : isAmbient ? 0.86 : 1.0) + boost;
    fish.speed = fish.speed * 0.92 + targetSpeed * 0.08;

    // Carangiform swimming wave accelerates during stroke pulse & turning
    const waveRate = (isLive ? 0.115 : 0.072) * (0.78 + strokePulse * 0.52 + Math.abs(fish.angularVel) * 5.5);
    fish.swimPhase += waveRate;

    fish.x += Math.cos(fish.angle) * fish.speed;
    fish.y += Math.sin(fish.angle) * fish.speed;

    // Update 26-segment kinematic spine with realistic carangiform envelope (minimal head yaw, lush tail sweep)
    fish.spine[0].x = fish.x;
    fish.spine[0].y = fish.y;
    fish.spine[0].angle = fish.angle + Math.sin(fish.swimPhase) * 0.035;
    fish.spine[0].curv = fish.angularVel;

    for (let i = 1; i < fish.segCount; i++) {
      const prev = fish.spine[i - 1];
      const cur = fish.spine[i];
      const u = i / (fish.segCount - 1);
      let ang = Math.atan2(prev.y - cur.y, prev.x - cur.x);
      // Carangiform amplitude grows quadratically toward the tail
      const amp = (0.008 + Math.pow(u, 1.85) * 0.095) * (0.72 + strokePulse * 0.42);
      const sway = Math.sin(fish.swimPhase - u * 4.35) * amp;
      ang += sway;
      cur.x = prev.x - Math.cos(ang) * fish.segLen;
      cur.y = prev.y - Math.sin(ang) * fish.segLen;
      cur.curv = ((ang - prev.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      cur.angle = ang;
    }

    // Update flowing silk double-lobed tail tips with water-drag spring inertia
    const tailBase = fish.spine[fish.segCount - 1];
    const tailPrev = fish.spine[fish.segCount - 3];
    const tailDir = Math.atan2(tailBase.y - tailPrev.y, tailBase.x - tailPrev.x);
    const whip = Math.sin(fish.swimPhase - 5.1) * 0.34;

    const updateLobe = (tips: TailTip[], spreadSign: number) => {
      let ax = tailBase.x;
      let ay = tailBase.y;
      for (let k = 0; k < tips.length; k++) {
        const segD = (5.4 + k * 0.9) * fish.scale;
        const flare = spreadSign * (0.34 + k * 0.085) + whip * (0.65 + k * 0.28);
        const goalX = ax + Math.cos(tailDir + flare) * segD;
        const goalY = ay + Math.sin(tailDir + flare) * segD;
        const stiffness = 0.24 - k * 0.028;
        tips[k].x += (goalX - tips[k].x) * stiffness;
        tips[k].y += (goalY - tips[k].y) * stiffness;
        ax = tips[k].x;
        ay = tips[k].y;
      }
    };
    updateLobe(fish.tailUpper, -1);
    updateLobe(fish.tailLower, 1);

    // Pectoral fin rowing lag coupled with turning
    const rowWave = Math.sin(fish.swimPhase - 0.9) * 0.18;
    fish.finLeftLag = fish.finLeftLag * 0.86 + (rowWave - fish.angularVel * 8.0) * 0.14;
    fish.finRightLag = fish.finRightLag * 0.86 + (-rowWave + fish.angularVel * 8.0) * 0.14;

    // Emit soft Xuan-paper ink-wash wake puffs behind the tail while swimming
    if (!awake && this.morphBlend < 0.35) {
      const chance = isPrimary ? 0.26 : 0.12;
      if (Math.random() < chance) {
        const tip = Math.random() < 0.5 ? fish.tailUpper[2] : fish.tailLower[2];
        this.spawnInkCloud(
          tip.x,
          tip.y,
          tailBase.angle,
          (isPrimary ? 8.5 : 5.2) * fish.scale,
          (isPrimary ? 0.11 : 0.065) * (isAmbient ? 0.72 : 1.0),
        );
      }
    }
  }

  /**
   * Renders a museum-grade traditional Chinese Sumi-e (水墨 · 墨分五色) painted fish
   * with layered wet-paper wash, flowing translucent silk fins, tapered calligraphic spine,
   * subtle tancho vermilion crown dot, and crisp ink eyes.
   */
  drawSumiFish(fish: KinematicFish, opacity: number, isLive: boolean) {
    if (opacity <= 0.015) return;
    const ctx = this.ctx;
    const spine = fish.spine;
    const n = spine.length;
    const scale = fish.scale;

    ctx.save();
    ctx.globalAlpha = opacity;

    // ── Layer 1: Wet-paper ambient ink diffusion halo (清墨晕染) ──
    if (this.washStamp) {
      for (let i = 1; i < n - 2; i += 3) {
        const st = i / (n - 1);
        const w = fishHalfWidth(st, scale);
        const rad = w * 2.55;
        ctx.save();
        ctx.globalAlpha = opacity * (0.28 - st * 0.15);
        ctx.drawImage(this.washStamp, spine[i].x - rad, spine[i].y - rad, rad * 2, rad * 2);
        ctx.restore();
      }
    }

    // ── Layer 2: Translucent Silk Pectoral Fins (水墨蝉翼胸鳍) ──
    const drawPectoralFin = (side: -1 | 1, lag: number) => {
      const anchorIdx = Math.floor(n * 0.22);
      const anchor = spine[anchorIdx];
      const baseAngle = anchor.angle + Math.PI * 0.5 * side;
      const sweepBack = anchor.angle + Math.PI + side * (0.48 + lag);
      const rootW = fishHalfWidth(anchorIdx / (n - 1), scale) * 0.78;
      const rx = anchor.x + Math.cos(baseAngle) * rootW;
      const ry = anchor.y + Math.sin(baseAngle) * rootW;
      const finLen = 31 * scale;
      const finSpan = 16 * scale;

      const tipX = rx + Math.cos(sweepBack) * finLen;
      const tipY = ry + Math.sin(sweepBack) * finLen;
      const leadX = rx + Math.cos(baseAngle + side * 0.18) * (finLen * 0.72);
      const leadY = ry + Math.sin(baseAngle + side * 0.18) * (finLen * 0.72);
      const trailAnchor = spine[Math.min(n - 1, anchorIdx + 5)];
      const trX = trailAnchor.x + Math.cos(trailAnchor.angle + Math.PI * 0.5 * side) * (rootW * 0.65);
      const trY = trailAnchor.y + Math.sin(trailAnchor.angle + Math.PI * 0.5 * side) * (rootW * 0.65);

      const grad = ctx.createLinearGradient(rx, ry, tipX, tipY);
      grad.addColorStop(0, 'rgba(20, 20, 19, 0.52)');
      grad.addColorStop(0.42, 'rgba(28, 27, 25, 0.22)');
      grad.addColorStop(0.78, 'rgba(42, 41, 38, 0.08)');
      grad.addColorStop(1, 'rgba(42, 41, 38, 0)');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.bezierCurveTo(
        leadX,
        leadY,
        tipX + Math.cos(baseAngle) * finSpan * 0.45,
        tipY + Math.sin(baseAngle) * finSpan * 0.45,
        tipX,
        tipY,
      );
      ctx.quadraticCurveTo(
        (tipX + trX) * 0.5 + Math.cos(sweepBack) * 5 * scale,
        (tipY + trY) * 0.5 + Math.sin(sweepBack) * 5 * scale,
        trX,
        trY,
      );
      ctx.closePath();
      ctx.fill();

      // Delicate calligraphic fin rays (墨丝骨线)
      ctx.strokeStyle = 'rgba(20, 20, 19, 0.22)';
      ctx.lineWidth = 0.65 * scale;
      ctx.lineCap = 'round';
      for (let r = 0; r < 3; r++) {
        const frac = 0.24 + r * 0.26;
        const rayEndX = leadX * (1 - frac) + tipX * frac;
        const rayEndY = leadY * (1 - frac) + tipY * frac;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.quadraticCurveTo(
          (rx + rayEndX) * 0.5 + Math.cos(baseAngle) * 3 * scale,
          (ry + rayEndY) * 0.5 + Math.sin(baseAngle) * 3 * scale,
          rayEndX,
          rayEndY,
        );
        ctx.stroke();
      }
    };

    drawPectoralFin(-1, fish.finLeftLag);
    drawPectoralFin(1, fish.finRightLag);

    // Subtle pelvic fins (腹鳍)
    const drawPelvicFin = (side: -1 | 1) => {
      const idx = Math.floor(n * 0.52);
      const seg = spine[idx];
      const baseA = seg.angle + Math.PI * 0.5 * side;
      const backA = seg.angle + Math.PI + side * 0.56;
      const rw = fishHalfWidth(idx / (n - 1), scale) * 0.7;
      const rx = seg.x + Math.cos(baseA) * rw;
      const ry = seg.y + Math.sin(baseA) * rw;
      const ex = rx + Math.cos(backA) * 14 * scale;
      const ey = ry + Math.sin(backA) * 14 * scale;
      const grad = ctx.createLinearGradient(rx, ry, ex, ey);
      grad.addColorStop(0, 'rgba(20, 20, 19, 0.34)');
      grad.addColorStop(1, 'rgba(20, 20, 19, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.quadraticCurveTo(
        rx + Math.cos(baseA) * 9 * scale,
        ry + Math.sin(baseA) * 9 * scale,
        ex,
        ey,
      );
      ctx.lineTo(seg.x - Math.cos(seg.angle) * 7 * scale, seg.y - Math.sin(seg.angle) * 7 * scale);
      ctx.closePath();
      ctx.fill();
    };
    drawPelvicFin(-1);
    drawPelvicFin(1);

    // ── Layer 3: Flowing Double-Lobed Silk Caudal Tail (水墨纱尾) ──
    const tailBase = spine[n - 1];
    const drawTailLobe = (tips: TailTip[], widthFactor: number) => {
      const end = tips[tips.length - 1];
      const mid = tips[Math.floor(tips.length * 0.5)];
      const grad = ctx.createLinearGradient(tailBase.x, tailBase.y, end.x, end.y);
      grad.addColorStop(0, 'rgba(20, 20, 19, 0.68)');
      grad.addColorStop(0.38, 'rgba(24, 24, 22, 0.32)');
      grad.addColorStop(0.75, 'rgba(34, 33, 30, 0.11)');
      grad.addColorStop(1, 'rgba(34, 33, 30, 0)');

      const leftPts: Array<{ x: number; y: number }> = [];
      const rightPts: Array<{ x: number; y: number }> = [];
      for (let k = 0; k < tips.length; k++) {
        const cur = tips[k];
        const prev = k === 0 ? tailBase : tips[k - 1];
        const a = Math.atan2(cur.y - prev.y, cur.x - prev.x);
        const u = (k + 1) / tips.length;
        const spread = Math.sin(u * Math.PI * 0.78) * 11.5 * scale * widthFactor;
        leftPts.push({ x: cur.x + Math.cos(a - Math.PI * 0.5) * spread, y: cur.y + Math.sin(a - Math.PI * 0.5) * spread });
        rightPts.push({ x: cur.x + Math.cos(a + Math.PI * 0.5) * spread, y: cur.y + Math.sin(a + Math.PI * 0.5) * spread });
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(tailBase.x, tailBase.y);
      for (let k = 0; k < leftPts.length; k++) {
        ctx.lineTo(leftPts[k].x, leftPts[k].y);
      }
      ctx.quadraticCurveTo(end.x, end.y, rightPts[rightPts.length - 1].x, rightPts[rightPts.length - 1].y);
      for (let k = rightPts.length - 2; k >= 0; k--) {
        ctx.lineTo(rightPts[k].x, rightPts[k].y);
      }
      ctx.closePath();
      ctx.fill();

      // Calligraphic dry-brush tail veins (飞白墨丝)
      ctx.strokeStyle = 'rgba(20, 20, 19, 0.22)';
      ctx.lineWidth = 0.6 * scale;
      ctx.beginPath();
      ctx.moveTo(tailBase.x, tailBase.y);
      ctx.quadraticCurveTo(mid.x, mid.y, end.x, end.y);
      ctx.stroke();
    };

    drawTailLobe(fish.tailUpper, 1.0);
    drawTailLobe(fish.tailLower, 0.94);

    // Subtle veil webbing connecting upper and lower tail lobes
    const midU = fish.tailUpper[2];
    const midL = fish.tailLower[2];
    const veilGrad = ctx.createLinearGradient(tailBase.x, tailBase.y, (midU.x + midL.x) * 0.5, (midU.y + midL.y) * 0.5);
    veilGrad.addColorStop(0, 'rgba(20, 20, 19, 0.44)');
    veilGrad.addColorStop(1, 'rgba(20, 20, 19, 0.03)');
    ctx.fillStyle = veilGrad;
    ctx.beginPath();
    ctx.moveTo(tailBase.x, tailBase.y);
    ctx.lineTo(midU.x, midU.y);
    ctx.quadraticCurveTo(
      (midU.x + midL.x) * 0.5 - Math.cos(tailBase.angle) * 4 * scale,
      (midU.y + midL.y) * 0.5 - Math.sin(tailBase.angle) * 4 * scale,
      midL.x,
      midL.y,
    );
    ctx.closePath();
    ctx.fill();

    // ── Layer 4: Outer Wet-Wash Torso Silhouette (淡墨外廓) ──
    const buildBodyContour = (widthMul: number) => {
      const left: Array<{ x: number; y: number }> = [];
      const right: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < n; i++) {
        const s = spine[i];
        const w = fishHalfWidth(i / (n - 1), scale) * widthMul;
        const nx = -Math.sin(s.angle);
        const ny = Math.cos(s.angle);
        left.push({ x: s.x + nx * w, y: s.y + ny * w });
        right.push({ x: s.x - nx * w, y: s.y - ny * w });
      }
      const head = spine[0];
      const noseX = head.x + Math.cos(head.angle) * 6.5 * scale * widthMul;
      const noseY = head.y + Math.sin(head.angle) * 6.5 * scale * widthMul;

      ctx.beginPath();
      ctx.moveTo(noseX, noseY);
      ctx.quadraticCurveTo(
        head.x + Math.cos(head.angle) * 4 * scale + -Math.sin(head.angle) * fishHalfWidth(0.05, scale) * widthMul,
        head.y + Math.sin(head.angle) * 4 * scale + Math.cos(head.angle) * fishHalfWidth(0.05, scale) * widthMul,
        left[1].x,
        left[1].y,
      );
      for (let i = 1; i < n - 1; i++) {
        const mx = (left[i].x + left[i + 1].x) * 0.5;
        const my = (left[i].y + left[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(left[i].x, left[i].y, mx, my);
      }
      ctx.lineTo(tailBase.x, tailBase.y);
      for (let i = n - 2; i >= 1; i--) {
        const mx = (right[i].x + right[i - 1].x) * 0.5;
        const my = (right[i].y + right[i - 1].y) * 0.5;
        ctx.quadraticCurveTo(right[i].x, right[i].y, mx, my);
      }
      ctx.quadraticCurveTo(
        head.x + Math.cos(head.angle) * 4 * scale - -Math.sin(head.angle) * fishHalfWidth(0.05, scale) * widthMul,
        head.y + Math.sin(head.angle) * 4 * scale - Math.cos(head.angle) * fishHalfWidth(0.05, scale) * widthMul,
        noseX,
        noseY,
      );
      ctx.closePath();
    };

    const head = spine[0];
    const bodyGradOuter = ctx.createLinearGradient(head.x, head.y, tailBase.x, tailBase.y);
    bodyGradOuter.addColorStop(0, 'rgba(20, 20, 19, 0.34)');
    bodyGradOuter.addColorStop(0.45, 'rgba(24, 24, 22, 0.24)');
    bodyGradOuter.addColorStop(1, 'rgba(30, 29, 27, 0.10)');
    ctx.fillStyle = bodyGradOuter;
    buildBodyContour(1.12);
    ctx.fill();

    // ── Layer 5: Mid-Body Rich Sumi Brush Wash (浓墨中腹) ──
    const bodyGradMid = ctx.createLinearGradient(head.x, head.y, tailBase.x, tailBase.y);
    bodyGradMid.addColorStop(0, 'rgba(20, 20, 19, 0.84)');
    bodyGradMid.addColorStop(0.28, 'rgba(20, 20, 19, 0.78)');
    bodyGradMid.addColorStop(0.68, 'rgba(24, 24, 22, 0.58)');
    bodyGradMid.addColorStop(1, 'rgba(24, 24, 22, 0.30)');
    ctx.fillStyle = bodyGradMid;
    buildBodyContour(0.88);
    ctx.fill();

    // ── Layer 6: Deep Calligraphic Dorsal Spine Stroke (焦墨中锋脊笔) ──
    for (let i = 1; i < n - 2; i++) {
      const st = i / (n - 1);
      const p0 = spine[i - 1];
      const p1 = spine[i];
      const brushW = Math.max(0.9, fishHalfWidth(st, scale) * 0.92);
      const a = 0.88 - st * 0.44;
      ctx.strokeStyle = `rgba(16, 16, 15, ${a.toFixed(3)})`;
      ctx.lineWidth = brushW;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }

    // ── Layer 7: Swaying Calligraphic Dorsal Fin Ribbon (水墨背鳍) ──
    const dStart = Math.floor(n * 0.26);
    const dEnd = Math.floor(n * 0.64);
    ctx.strokeStyle = 'rgba(20, 20, 19, 0.34)';
    ctx.lineWidth = 1.6 * scale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = dStart; i <= dEnd; i++) {
      const s = spine[i];
      const u = (i - dStart) / Math.max(1, dEnd - dStart);
      const ridgeOffset = Math.sin(fish.swimPhase - u * 2.8) * Math.sin(u * Math.PI) * 5.2 * scale;
      const rx = s.x - Math.sin(s.angle) * ridgeOffset;
      const ry = s.y + Math.cos(s.angle) * ridgeOffset;
      if (i === dStart) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
    }
    ctx.stroke();

    // ── Layer 8: Subtle Museum Vermilion Crown Dot (丹顶朱砂点) & Eyes ──
    if (fish.hasVermilionCrown) {
      const brow = spine[2];
      const crownR = (isLive ? 3.2 + Math.sin(this.t * 6.5) * 0.55 : 2.5) * scale;
      const vg = ctx.createRadialGradient(brow.x, brow.y, 0, brow.x, brow.y, crownR * 1.5);
      vg.addColorStop(0, isLive ? 'rgba(184, 50, 39, 0.92)' : 'rgba(184, 50, 39, 0.72)');
      vg.addColorStop(0.65, isLive ? 'rgba(184, 50, 39, 0.42)' : 'rgba(184, 50, 39, 0.24)');
      vg.addColorStop(1, 'rgba(184, 50, 39, 0)');
      ctx.fillStyle = vg;
      ctx.beginPath();
      ctx.arc(brow.x, brow.y, crownR * 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp subtle eyes on head flanks
    const eyeSeg = spine[1];
    const eyeW = fishHalfWidth(0.06, scale) * 0.78;
    const enx = -Math.sin(eyeSeg.angle);
    const eny = Math.cos(eyeSeg.angle);
    ctx.fillStyle = 'rgba(244, 243, 238, 0.65)';
    for (const side of [-1, 1]) {
      const ex = eyeSeg.x + enx * eyeW * side;
      const ey = eyeSeg.y + eny * eyeW * side;
      ctx.beginPath();
      ctx.arc(ex, ey, 1.35 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(16, 16, 15, 0.92)';
      ctx.beginPath();
      ctx.arc(ex, ey, 0.82 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(244, 243, 238, 0.65)';
    }

    ctx.restore();
  }

  updateAndDrawDots(
    dots: InkDot[],
    fish: KinematicFish,
    awake: boolean,
    isPrimary: boolean,
    aiActive: boolean,
    ambientFade: number,
    particleVisibility: number,
  ) {
    const ctx = this.ctx;
    for (let i = 0; i < dots.length; i++) {
      const d = dots[i];
      let gx: number;
      let gy: number;
      let alpha: number;
      let radius: number;

      if (awake) {
        const breathX = Math.cos(this.t * 2.0 + d.phase) * 0.35;
        let breathY = Math.sin(this.t * 2.0 + d.phase) * 0.35;
        if (isPrimary && aiActive) {
          breathY += Math.sin(this.t * 16 + d.tx * 0.08) * (d.isPerimeter ? 2.6 : 1.4);
        }
        gx = d.tx + breathX;
        gy = d.ty + breathY;
        alpha = d.isPerimeter ? 0.68 : 0.11;
        radius = d.isPerimeter ? 1.02 : 0.76;
      } else {
        const seg = fish.spine[d.segIdx];
        const cos = Math.cos(seg.angle);
        const sin = Math.sin(seg.angle);
        gx = seg.x + d.xOff * cos - d.yOff * sin;
        gy = seg.y + d.xOff * sin + d.yOff * cos;
        alpha = d.alphaBase * (isPrimary ? 0.32 : 0.22) * ambientFade;
        radius = d.r;
      }

      const dx = gx - d.x;
      const dy = gy - d.y;
      const dist = Math.hypot(dx, dy);
      let swirlX = 0;
      let swirlY = 0;
      if (dist > 5 && dist < 260) {
        swirlX = -dy * d.swirlDir;
        swirlY = dx * d.swirlDir;
      }

      d.vx = (d.vx + (dx + swirlX) * d.stagger) * 0.72;
      d.vy = (d.vy + (dy + swirlY) * d.stagger) * 0.72;
      d.x += d.vx;
      d.y += d.vy;

      const finalAlpha = alpha * particleVisibility;
      if (finalAlpha <= 0.012) continue;

      // Slight ink-drop elongation along velocity during vortex flight for organic brush splatter look
      const speed = Math.hypot(d.vx, d.vy);
      if (speed > 2.2) {
        const a = Math.atan2(d.vy, d.vx);
        ctx.save();
        ctx.translate(d.x, d.y);
        ctx.rotate(a);
        ctx.fillStyle = `rgba(20, 20, 19, ${finalAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, radius * Math.min(2.6, 1 + speed * 0.09), radius * 0.78, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = `rgba(20, 20, 19, ${finalAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(d.x, d.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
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
    const aiVoiceOn = snap.aiHolding || snap.aiVoiceActive || snap.aiVoiceToggled;
    const isLive = snap.isLive || aiVoiceOn || snap.trRunning || snap.trMicActive;
    const ambientFade = isAmbient ? 0.62 : 1.0;

    // Smoothly transition between painted Sumi-e fish (0) and morphed ink-particle controls (1)
    const morphTarget = awake ? 1 : 0;
    this.morphBlend += (morphTarget - this.morphBlend) * (awake ? 0.14 : 0.085);
    if (Math.abs(this.morphBlend - morphTarget) < 0.004) this.morphBlend = morphTarget;

    if (!this.reducedMotion) {
      this.t += 0.016;
      this.updateFish(this.mainFish, this.compFish, isLive, true, awake, isAmbient);
      this.updateFish(this.compFish, this.mainFish, isLive, false, awake, isAmbient);
    }

    // 1. Concentric Water Ripples (double fine ring on Xuan paper)
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += 0.68;
      rp.alpha *= 0.972;
      ctx.strokeStyle = `rgba(20, 20, 19, ${rp.alpha.toFixed(3)})`;
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.stroke();
      if (rp.doubleRing && rp.r > 12) {
        ctx.strokeStyle = `rgba(20, 20, 19, ${(rp.alpha * 0.52).toFixed(3)})`;
        ctx.lineWidth = 0.4;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r * 0.66, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (rp.r >= rp.maxR || rp.alpha < 0.008) this.ripples.splice(i, 1);
    }

    // 2. Xuan-Paper Wet Ink-Cloud Wake Trails (宣纸游墨尾迹)
    for (let i = this.inkClouds.length - 1; i >= 0; i--) {
      const cl = this.inkClouds[i];
      cl.x += cl.vx;
      cl.y += cl.vy;
      cl.r += (cl.maxR - cl.r) * 0.032;
      cl.alpha *= 0.968;
      if (this.washStamp) {
        ctx.save();
        ctx.translate(cl.x, cl.y);
        ctx.rotate(cl.rot);
        ctx.scale(1, cl.aspect);
        ctx.globalAlpha = cl.alpha;
        ctx.drawImage(this.washStamp, -cl.r, -cl.r, cl.r * 2, cl.r * 2);
        ctx.restore();
      }
      if (cl.alpha < 0.006) this.inkClouds.splice(i, 1);
    }

    // 3. Painted Traditional Sumi-e Fish (fades seamlessly into swirling ink particles on morph)
    const paintedVis = (1 - smoothstep(0.08, 0.62, this.morphBlend)) * ambientFade;
    if (paintedVis > 0.015) {
      this.drawSumiFish(this.compFish, paintedVis * 0.66, false);
      this.drawSumiFish(this.mainFish, paintedVis * 0.96, isLive);
    }

    // 4. Calligraphic Ink-Particle Vortex & 1:1 Morphed Controls Architecture
    // Subtle dry-brush grain accents accompany the swimming fish, then intensify smoothly during morph
    const particleVis = Math.max(0.28 * ambientFade, smoothstep(0.04, 0.55, this.morphBlend));
    this.updateAndDrawDots(this.compDots, this.compFish, awake, false, false, ambientFade, particleVis);
    this.updateAndDrawDots(this.mainDots, this.mainFish, awake, true, aiVoiceOn, ambientFade, particleVis);

    // 5. Cubic Bezier Ink Filaments (carrying ink from dock up to freshly written AI / translation text)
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
      grad.addColorStop(0.62, 'rgba(20, 20, 19, 0.38)');
      grad.addColorStop(1, 'rgba(20, 20, 19, 0.86)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = f.width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.quadraticCurveTo(mid.x, mid.y, head.x, head.y);
      ctx.stroke();

      ctx.fillStyle = 'rgba(20, 20, 19, 0.84)';
      ctx.beginPath();
      ctx.arc(head.x, head.y, 1.05, 0, Math.PI * 2);
      ctx.fill();

      if (f.rawP >= 1) {
        f.onDone();
        this.filaments.splice(i, 1);
      }
    }

    // 6. 200ms Ink-Settling Micro-Halos
    for (let i = this.halos.length - 1; i >= 0; i--) {
      const hl = this.halos[i];
      hl.age++;
      const k = hl.age / hl.duration;
      ctx.strokeStyle = `rgba(20, 20, 19, ${((1 - k) * 0.28).toFixed(3)})`;
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.arc(hl.x, hl.y, 0.8 + k * 2.8, 0, Math.PI * 2);
      ctx.stroke();
      if (hl.age >= hl.duration) this.halos.splice(i, 1);
    }
  }

  start() {
    if (this.rafId !== null) return;
    let lastDrawTs = 0;
    const loop = (now: number) => {
      if (!document.hidden) {
        const isActive =
          this.filaments.length > 0 ||
          this.ripples.length > 0 ||
          this.halos.length > 0 ||
          atelierInkBus.getSnapshot().awake;
        const minInterval = isActive ? 16 : 33; // 60fps during interactions, 30fps when idle (saves 50% CPU/GPU)
        if (now - lastDrawTs >= minInterval) {
          lastDrawTs = now;
          this.renderFrame();
        }
      }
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

  // Pointer-capture refs for reliable dual Hold-to-Speak & Click-to-Record
  const pressStartMsRef = useRef<number>(0);
  const pressPointerIdRef = useRef<number | null>(null);
  const startedInThisPressRef = useRef<boolean>(false);

  // Sync delayed 170ms fade-in of hit controls after fish vortex-morph starts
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

  // Recompute 1:1 morph targets when dock mode or sidebar offset changes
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
      engine?.spawnRipple(req.x, req.y, req.maxR ?? 68);
    });

    let dragOrigin: { x: number; y: number } | null = null;

    const onWheel = () => {
      const cur = atelierInkBus.getSnapshot();
      if (cur.dockMode === 'ai' || cur.dockMode === 'translate') {
        atelierInkBus.wakeControls();
      }
    };

    const onTouchMove = () => {
      const cur = atelierInkBus.getSnapshot();
      if (cur.dockMode === 'ai' || cur.dockMode === 'translate') {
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

      const wakeZoneTop = cur.dockMode === 'home' ? window.innerHeight * 0.64 : window.innerHeight * 0.54;
      // Also wake if clicking directly near the swimming primary fish anywhere
      const nearFish =
        engine &&
        Math.hypot(e.clientX - engine.mainFish.x, e.clientY - engine.mainFish.y) < 88;

      if (cur.dockMode !== 'ambient' && !cur.awake && (e.clientY > wakeZoneTop || nearFish)) {
        engine?.spawnRipple(e.clientX, e.clientY, 72, true);
        atelierInkBus.wakeControls();
      } else if (cur.dockMode !== 'ambient' && cur.awake) {
        atelierInkBus.scheduleSleep();
      } else if (cur.dockMode === 'ambient' && (e.clientY > window.innerHeight * 0.72 || nearFish)) {
        engine?.spawnRipple(e.clientX, e.clientY, 58, true);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!engine) return;
      engine.pointer.vx = e.clientX - engine.pointer.x;
      engine.pointer.vy = e.clientY - engine.pointer.y;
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

  const isInteractiveDock = snap.dockMode === 'home' || snap.dockMode === 'ai' || snap.dockMode === 'translate';
  const isHome = snap.dockMode === 'home';
  const isTranslate = snap.dockMode === 'translate';
  const isAi = snap.dockMode === 'ai';
  const isAiRecording = isAi && (snap.aiHolding || snap.aiVoiceActive || snap.aiVoiceToggled);

  const pillLabel =
    snap.pillLabelOverride ||
    (isHome
      ? lang === 'en'
        ? 'Enter AI Center'
        : lang === 'ar'
          ? 'مركز الذكاء'
          : '进入 AI 中心'
      : isAi
        ? snap.aiVoiceToggled
          ? lang === 'en'
            ? 'Recording · Tap to Send'
            : '正在录音 · 点击发送'
          : snap.aiHolding || snap.aiVoiceActive
            ? lang === 'en'
              ? 'Listening · Release to Send'
              : '正在聆听 · 松开发送'
            : lang === 'en'
              ? 'Hold or Tap to Speak'
              : '按住说话 · 轻点录音'
        : snap.trRunning
          ? lang === 'en'
            ? 'Stop Translation'
            : '停止翻译'
          : lang === 'en'
            ? 'Start Translation'
            : '开始翻译');

  const handleAiPillPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isAi) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    atelierInkBus.clearSleepTimer();
    pressPointerIdRef.current = e.pointerId;
    pressStartMsRef.current = Date.now();

    const cur = atelierInkBus.getSnapshot();
    if (cur.aiVoiceToggled || cur.aiVoiceActive) {
      startedInThisPressRef.current = false;
      return;
    }

    startedInThisPressRef.current = true;
    atelierInkBus.setState({ aiHolding: true, aiVoiceActive: true, aiVoiceToggled: false });
    const h = atelierInkBus.getHandlers();
    if (h.onAiVoiceStart) h.onAiVoiceStart();
    else h.onAiVoiceDown?.();
  };

  const handleAiPillPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isAi) return;
    if (pressPointerIdRef.current !== null && e.pointerId !== pressPointerIdRef.current) return;
    e.preventDefault();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
    pressPointerIdRef.current = null;

    const heldMs = Date.now() - pressStartMsRef.current;
    const h = atelierInkBus.getHandlers();

    if (!startedInThisPressRef.current) {
      atelierInkBus.setState({ aiHolding: false, aiVoiceToggled: false });
      if (h.onAiVoiceStop) h.onAiVoiceStop();
      else h.onAiVoiceUp?.();
      atelierInkBus.scheduleSleep();
      return;
    }

    // Short tap (< 280ms) -> Click-to-Record hands-free mode
    if (heldMs < 280) {
      atelierInkBus.setState({ aiHolding: false, aiVoiceActive: true, aiVoiceToggled: true });
      return;
    }

    // Hold-to-Speak release (>= 280ms) -> stop & send immediately
    atelierInkBus.setState({ aiHolding: false, aiVoiceToggled: false });
    if (h.onAiVoiceStop) h.onAiVoiceStop();
    else h.onAiVoiceUp?.();
    atelierInkBus.scheduleSleep();
  };

  const handleAiPillPointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isAi) return;
    if (pressPointerIdRef.current !== null && e.pointerId !== pressPointerIdRef.current) return;
    pressPointerIdRef.current = null;
    const cur = atelierInkBus.getSnapshot();
    if (cur.aiHolding && !cur.aiVoiceToggled) {
      atelierInkBus.setState({ aiHolding: false });
      const h = atelierInkBus.getHandlers();
      if (h.onAiVoiceStop) h.onAiVoiceStop();
      else h.onAiVoiceUp?.();
      atelierInkBus.scheduleSleep();
    }
  };

  const handlePillClick = () => {
    if (snap.dockMode === 'translate') {
      atelierInkBus.getHandlers().onTrToggleStream?.();
      atelierInkBus.scheduleSleep();
    } else if (snap.dockMode === 'home') {
      atelierInkBus.sleepControls();
      atelierInkBus.getHandlers().onHomeOpenAi?.();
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
    } else if (snap.dockMode === 'home') {
      atelierInkBus.sleepControls();
      atelierInkBus.getHandlers().onHomeQuickAsk?.(trimmed);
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

      {/* Swiss Print Registration Marks (desktop/tablet subtle corner cues) */}
      <span className="atelier-reg-mark atelier-reg-tl hidden sm:block" aria-hidden="true" />
      <span className="atelier-reg-mark atelier-reg-tr hidden sm:block" aria-hidden="true" />
      <span className="atelier-reg-mark atelier-reg-bl hidden sm:block" aria-hidden="true" />
      <span className="atelier-reg-mark atelier-reg-br hidden sm:block" aria-hidden="true" />

      {/* Persistent 60fps Authentic Sumi-e Ink Fish + Vortex Morph Canvas
          Swims quietly beneath content cards (z-[5]) when idle, rises (z-[36]) when morphed into dock */}
      <canvas
        ref={canvasRef}
        id="atelier-global-canvas"
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 block h-full w-full ${
          snap.awake || snap.kbOpen ? 'z-[36]' : 'z-[5]'
        }`}
      />

      {/* Interactive Morphed Dock Layer (Home, AI Center & Live Translate — dissolves back to fish when idle) */}
      {isInteractiveDock && (
        <>
          {/* Live Voice Recognition Preview / Feedback */}
          {snap.whisperText && (
            <div
              style={dockContainerStyle}
              className="pointer-events-none fixed bottom-[86px] z-[44] flex justify-center px-4"
            >
              <div className="max-w-[min(520px,calc(100vw-32px))] truncate rounded-full border border-[var(--hairline-strong)] bg-[rgba(244,243,238,0.94)] px-4 py-1.5 text-[13px] text-[var(--ink-primary)] backdrop-blur-md">
                {snap.whisperText}
              </div>
            </div>
          )}

          {/* Borderless Underlined Keyboard Input Bar */}
          <form
            onSubmit={handleKbSubmit}
            style={{
              left:
                typeof window !== 'undefined' && window.innerWidth >= 1024 && snap.sidebarOffsetPx > 0
                  ? `calc(50% + ${snap.sidebarOffsetPx / 2}px)`
                  : '50%',
            }}
            className={`fixed bottom-[88px] z-[46] flex w-[min(640px,calc(100vw-36px))] -translate-x-1/2 items-center gap-1.5 border-b border-[var(--ink-primary)]/45 bg-transparent px-2 py-1.5 backdrop-blur-[4px] transition-all duration-200 ${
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
                isHome
                  ? lang === 'en'
                    ? 'Quick ask ONE AI…'
                    : '快速向 ONE AI 发问…'
                  : isAi
                    ? lang === 'en'
                      ? 'Ask a question…'
                      : '输入问题…'
                    : lang === 'en'
                      ? 'Type text to translate…'
                      : '输入文字立即翻译…'
              }
              className="min-w-0 flex-1 border-none bg-transparent px-1 py-1 text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
            />
            <button
              type="submit"
              title={lang === 'en' ? 'Send' : '发送'}
              className="cursor-pointer px-2 py-1 text-[13px] font-medium text-[var(--ink-primary)] transition-colors hover:text-[var(--accent-vermilion)]"
            >
              {lang === 'en' ? 'Send' : '发送'}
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

          {/* 1:1 Aligned Morphed Controls Hit Layer (Only visible when fish morphs awake) */}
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
                title={lang === 'en' ? 'Pause / Resume Mic' : '暂停或继续麦克风'}
                aria-label={lang === 'en' ? 'Pause / Resume Mic' : '暂停或继续麦克风'}
                className={`inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-full border transition-colors ${
                  dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
                } ${
                  snap.trMicActive
                    ? 'border-[var(--accent-vermilion)] bg-[rgba(244,243,238,0.74)] text-[var(--accent-vermilion)]'
                    : 'border-[rgba(20,20,19,0.24)] bg-[rgba(244,243,238,0.6)] text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)]'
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

            {isHome && (
              <button
                type="button"
                onClick={() => {
                  atelierInkBus.sleepControls();
                  atelierInkBus.getHandlers().onHomeOpenTranslate?.();
                }}
                title={lang === 'en' ? 'Live Translation' : '实时翻译'}
                aria-label={lang === 'en' ? 'Live Translation' : '实时翻译'}
                className={`inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-full border border-[rgba(20,20,19,0.24)] bg-[rgba(244,243,238,0.62)] text-[var(--ink-primary)] transition-colors hover:border-[var(--ink-primary)] hover:bg-[rgba(244,243,238,0.82)] ${
                  dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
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
                  <path d="m5 8 6 6" />
                  <path d="m4 14 6-6 2-3" />
                  <path d="M2 5h12" />
                  <path d="M7 2h1" />
                  <path d="m22 22-5-10-5 10" />
                  <path d="M14 18h6" />
                </svg>
              </button>
            )}

            {/* Wrapper keeps optional cancel button anchored to left without shifting 1:1 morphed pill & circle */}
            <div className="relative flex items-center">
              {isAi && snap.aiVoiceToggled && dockVisible && (
                <button
                  type="button"
                  onClick={() => {
                    atelierInkBus.setState({
                      aiHolding: false,
                      aiVoiceActive: false,
                      aiVoiceToggled: false,
                      whisperText: '',
                    });
                    atelierInkBus.getHandlers().onAiVoiceCancel?.();
                    atelierInkBus.scheduleSleep();
                  }}
                  title={lang === 'en' ? 'Cancel recording' : '取消录音'}
                  aria-label={lang === 'en' ? 'Cancel recording' : '取消录音'}
                  className="pointer-events-auto absolute -left-[54px] inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-full border border-[rgba(20,20,19,0.24)] bg-[rgba(244,243,238,0.78)] text-[13px] text-[var(--ink-stone)] transition-colors hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)]"
                >
                  ✕
                </button>
              )}

              <button
                type="button"
                onPointerDown={isAi ? handleAiPillPointerDown : undefined}
                onPointerUp={isAi ? handleAiPillPointerUp : undefined}
                onPointerCancel={isAi ? handleAiPillPointerCancel : undefined}
                onClick={isTranslate || isHome ? handlePillClick : undefined}
                className={`inline-flex h-[48px] w-[220px] select-none touch-none cursor-pointer items-center justify-center gap-2 rounded-full border text-[13px] font-medium tracking-[0.06em] whitespace-nowrap transition-colors ${
                  dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
                } ${
                  isAiRecording || (isTranslate && snap.trRunning)
                    ? 'border-[var(--accent-vermilion)]/75 bg-transparent text-[var(--accent-vermilion)] backdrop-blur-[4px]'
                    : 'border-[rgba(20,20,19,0.22)] bg-transparent text-[var(--ink-primary)] backdrop-blur-[4px] hover:border-[rgba(20,20,19,0.48)] hover:bg-[rgba(20,20,19,0.03)]'
                }`}
              >
                {(isAiRecording || (isTranslate && snap.trRunning)) && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-vermilion)]" />
                )}
                <span>{pillLabel}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => (snap.kbOpen ? atelierInkBus.closeKeyboard() : atelierInkBus.openKeyboard())}
              title={lang === 'en' ? 'Keyboard input' : '键盘输入'}
              aria-label={lang === 'en' ? 'Keyboard input' : '键盘输入'}
              className={`inline-flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full border transition-colors ${
                dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
              } ${
                snap.kbOpen
                  ? 'border-[var(--ink-primary)] bg-[#141413]/85 text-[var(--bg-paper)]'
                  : 'border-[rgba(20,20,19,0.22)] bg-transparent text-[var(--ink-primary)] backdrop-blur-[4px] hover:border-[rgba(20,20,19,0.48)] hover:bg-[rgba(20,20,19,0.03)]'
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

          {/* Subtle Functional Wake Hint (shown once before first wake, hidden when full composer is open or on tiny-height screens) */}
          {!snap.hasWokenOnce && !snap.awake && snap.bottomClearancePx === 0 && (
            <div
              style={dockContainerStyle}
              className="pointer-events-none fixed bottom-[10px] z-[6] text-center text-[10.5px] tracking-[0.06em] text-[var(--ink-archive)]/85 [@media(max-height:700px)]:hidden"
            >
              {isHome
                ? lang === 'en'
                  ? 'Tap ink fish for quick controls'
                  : '轻触游鱼唤起快捷按键'
                : lang === 'en'
                  ? 'Tap or swipe bottom to open voice & keyboard'
                  : '轻触或滑动底部唤起语音与键盘'}
            </div>
          )}
        </>
      )}
    </>
  );
};
