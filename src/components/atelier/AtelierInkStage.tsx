import React, { useEffect, useRef, useState } from 'react';
import type { Language } from '../../types/index.ts';
import { atelierInkBus, useAtelierInkState } from './atelierInkBus.ts';

interface SpineNode {
  x: number;
  y: number;
  angle: number;
}

interface SumiKoi {
  segCount: number;
  segLen: number;
  scale: number;
  baseSpeed: number;
  speed: number;
  x: number;
  y: number;
  angle: number;
  targetAngle: number;
  swimPhase: number;
  wanderTimer: number;
  turnVel: number;
  isPrimary: boolean;
  /** Ink richness 0..1 */
  inkTone: number;
  spine: SpineNode[];
  /** Delayed smooth trail angles for silky flowing veil tail */
  tailLagAngle: number;
}

interface Ripple {
  x: number;
  y: number;
  r: number;
  maxR: number;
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

function lerpAngle(a: number, b: number, t: number): number {
  const diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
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
 * Anatomical koi body half-width profile along normalized spine t in [0..1].
 * Graceful rounded snout -> sleek muscular shoulder at t=0.20 -> slender tapered waist -> fine caudal peduncle.
 */
function koiHalfWidth(t: number, maxHalfW: number): number {
  if (t <= 0) return 0;
  if (t < 0.21) {
    // Rounded head & broad shoulders
    const u = t / 0.21;
    return Math.pow(Math.sin(u * Math.PI * 0.5), 0.78) * maxHalfW;
  }
  // Smooth tapering body into slender peduncle
  const u = (t - 0.21) / 0.79;
  const taper = Math.pow(1 - u, 1.48);
  const waist = 0.095 + 0.905 * taper;
  return maxHalfW * waist * (1 - u * 0.74);
}

/**
 * Exquisite Traditional Chinese Sumi-e Ink-Wash Koi Canvas Engine.
 * Renders a pair of fluid calligraphic koi (Dan-Ding Vermilion-Crowned Sumi Koi + Pale Ink Companion)
 * with layered wet-ink wash silhouettes, tapered dorsal brush strokes, silky Bezier pectoral fins
 * with delicate fin rays, flowing double-lobed veil tails, barbels, and subtle water ripples.
 */
class SumiKoiEngine {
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
  filaments: InkFilament[] = [];

  mainKoi: SumiKoi;
  compKoi: SumiKoi;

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

    // Primary Dan-Ding Sumi Koi (24 spine nodes, graceful ~145px length + flowing veil tail)
    this.mainKoi = this.createKoi(24, 5.6, 1.0, 0.74, true, 0.92);
    // Companion Pale-Ink Koi (20 spine nodes, ~95px length, gentle yin-yang orbit)
    this.compKoi = this.createKoi(20, 4.4, 0.72, 0.62, false, 0.56);
  }

  private getStageCenterX(): number {
    const snap = atelierInkBus.getSnapshot();
    const sidebar = this.w >= 1024 ? snap.sidebarOffsetPx : 0;
    return sidebar + (this.w - sidebar) * 0.5;
  }

  private createKoi(
    segCount: number,
    segLen: number,
    scale: number,
    speed: number,
    isPrimary: boolean,
    inkTone: number,
  ): SumiKoi {
    const cx = this.getStageCenterX();
    const sx = cx + (isPrimary ? -60 : 72);
    const sy = this.h * (isPrimary ? 0.76 : 0.81);
    const ang = isPrimary ? -0.18 : Math.PI - 0.25;
    const spine: SpineNode[] = [];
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
      baseSpeed: speed,
      speed,
      x: sx,
      y: sy,
      angle: ang,
      targetAngle: ang,
      swimPhase: isPrimary ? 0 : Math.PI * 0.85,
      wanderTimer: 80 + Math.random() * 140,
      turnVel: 0,
      isPrimary,
      inkTone,
      spine,
      tailLagAngle: ang,
    };
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  addRipple(x: number, y: number, maxR = 68) {
    if (this.ripples.length > 10) this.ripples.shift();
    this.ripples.push({ x, y, r: 5, maxR, alpha: 0.24 });
  }

  launchFilaments(tx: number, ty: number, onArrive?: () => void, count = 2) {
    let arrived = false;
    const n = Math.max(1, Math.min(count, 4));
    const head = this.mainKoi.spine[2] || this.mainKoi;
    const ox = head.x;
    const oy = head.y;
    for (let i = 0; i < n; i++) {
      const spread = (i - (n - 1) / 2) * 38;
      const midX = (ox + tx) * 0.5 + spread + (Math.random() - 0.5) * 32;
      const midY = (oy + ty) * 0.5 - 24 + (Math.random() - 0.5) * 28;
      this.filaments.push({
        sx: ox,
        sy: oy,
        c1x: ox + (midX - ox) * 0.65,
        c1y: oy - 36,
        c2x: tx + (midX - tx) * 0.55,
        c2y: ty + 24,
        tx,
        ty,
        rawP: -i * 0.09,
        speed: 0.032 + Math.random() * 0.01,
        width: 0.8 + Math.random() * 0.55,
        onDone: () => {
          if (!arrived) {
            arrived = true;
            this.addRipple(tx, ty, 42);
            onArrive?.();
          }
        },
      });
    }
  }

  private updateKoi(koi: SumiKoi, partner: SumiKoi, isLive: boolean) {
    const snap = atelierInkBus.getSnapshot();
    const leftBound = (this.w >= 1024 ? snap.sidebarOffsetPx : 0) + 74;
    const rightBound = this.w - 74;
    const topBound =
      snap.dockMode === 'ambient'
        ? Math.max(130, this.h * 0.56)
        : Math.max(150, this.h * 0.66);
    const bottomBound =
      snap.dockMode === 'ambient' ? this.h - 62 : Math.max(topBound + 80, this.h - 118);

    const speedMul = isLive ? 1.38 : 1.0;
    koi.speed += (koi.baseSpeed * speedMul - koi.speed) * 0.04;
    koi.swimPhase += (isLive ? 0.095 : 0.058) * (koi.isPrimary ? 1.0 : 1.12);

    koi.wanderTimer -= 1;
    if (koi.wanderTimer <= 0) {
      koi.wanderTimer = 95 + Math.random() * 165;
      // Companion koi gently curves toward a graceful yin-yang offset from primary koi
      if (!koi.isPrimary && Math.random() < 0.65) {
        const dx = partner.x - koi.x;
        const dy = partner.y - koi.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 220) {
          koi.targetAngle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.45;
        } else if (dist < 82) {
          koi.targetAngle = Math.atan2(-dy, -dx) + 0.5;
        } else {
          koi.targetAngle += (Math.random() - 0.5) * 1.15;
        }
      } else {
        koi.targetAngle += (Math.random() - 0.5) * 1.25;
      }
    }

    // Gentle attraction / curiosity toward pointer in the lower water
    if (this.pointer.active && this.pointer.y > topBound - 50) {
      const dx = this.pointer.x - koi.x;
      const dy = this.pointer.y - koi.y;
      const d = Math.hypot(dx, dy);
      if (d > 48 && d < 260) {
        koi.targetAngle = lerpAngle(koi.targetAngle, Math.atan2(dy, dx), 0.045);
      } else if (d <= 48) {
        koi.targetAngle = lerpAngle(koi.targetAngle, Math.atan2(-dy, -dx) + 0.6, 0.09);
      }
    }

    // Smooth boundary steering (keep koi serenely swimming in the lower water margin)
    const cx = (leftBound + rightBound) * 0.5;
    const cy = (topBound + bottomBound) * 0.5;
    if (
      koi.x < leftBound ||
      koi.x > rightBound ||
      koi.y < topBound ||
      koi.y > bottomBound
    ) {
      const toCenter = Math.atan2(cy - koi.y, cx - koi.x);
      koi.targetAngle = lerpAngle(koi.targetAngle, toCenter, 0.08);
    }

    const prevAngle = koi.angle;
    koi.angle = lerpAngle(koi.angle, koi.targetAngle, 0.036);
    const deltaTurn = ((koi.angle - prevAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    koi.turnVel = koi.turnVel * 0.88 + deltaTurn * 0.12;

    // Subtle sinusoidal head yaw like a real swimming koi
    const headYaw = Math.sin(koi.swimPhase) * 0.075;
    const moveAngle = koi.angle + headYaw;
    koi.x += Math.cos(moveAngle) * koi.speed;
    koi.y += Math.sin(moveAngle) * koi.speed;

    // Keep inside viewport even after resize
    koi.x = clamp(koi.x, leftBound - 40, rightBound + 40);
    koi.y = clamp(koi.y, topBound - 40, bottomBound + 40);

    // Update 24-node kinematic spine with progressive sinusoidal S-wave
    const s0 = koi.spine[0];
    s0.x = koi.x;
    s0.y = koi.y;
    s0.angle = moveAngle;

    for (let i = 1; i < koi.segCount; i++) {
      const prev = koi.spine[i - 1];
      const cur = koi.spine[i];
      const t = i / (koi.segCount - 1);
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      let segAngle = Math.atan2(dy, dx);

      // Progressive natural S-curve wave grows smoothly from shoulder to tail
      const waveAmp = (0.008 + Math.pow(t, 1.55) * 0.055) * (isLive ? 1.2 : 1.0);
      segAngle += Math.sin(koi.swimPhase - i * 0.34) * waveAmp;

      // Prevent unnatural sharp kinks by constraining angular step between adjacent segments
      const backwardOfPrev = prev.angle + Math.PI;
      const maxBend = 0.24 + t * 0.12;
      const diff = ((segAngle - backwardOfPrev + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      const clampedDiff = clamp(diff, -maxBend, maxBend);
      segAngle = backwardOfPrev + clampedDiff;

      cur.x = prev.x + Math.cos(segAngle) * koi.segLen;
      cur.y = prev.y + Math.sin(segAngle) * koi.segLen;
      cur.angle = segAngle + Math.PI; // Forward-facing tangent
    }

    const tailNode = koi.spine[koi.segCount - 1];
    koi.tailLagAngle = lerpAngle(koi.tailLagAngle, tailNode.angle, 0.14);
  }

  /** Build left & right contour points along the spine */
  private computeBodyContours(koi: SumiKoi, widthScale: number): {
    left: Array<{ x: number; y: number }>;
    right: Array<{ x: number; y: number }>;
  } {
    const left: Array<{ x: number; y: number }> = [];
    const right: Array<{ x: number; y: number }> = [];
    const maxHalfW = 14.5 * koi.scale * widthScale;

    for (let i = 0; i < koi.segCount; i++) {
      const node = koi.spine[i];
      const t = i / (koi.segCount - 1);
      const hw = koiHalfWidth(t, maxHalfW);
      const nx = -Math.sin(node.angle);
      const ny = Math.cos(node.angle);
      left.push({ x: node.x + nx * hw, y: node.y + ny * hw });
      right.push({ x: node.x - nx * hw, y: node.y - ny * hw });
    }
    return { left, right };
  }

  private traceSmoothClosedBody(
    ctx: CanvasRenderingContext2D,
    koi: SumiKoi,
    left: Array<{ x: number; y: number }>,
    right: Array<{ x: number; y: number }>,
  ) {
    const head = koi.spine[0];
    const snoutExtend = 6.5 * koi.scale;
    const snoutX = head.x + Math.cos(head.angle) * snoutExtend;
    const snoutY = head.y + Math.sin(head.angle) * snoutExtend;

    ctx.beginPath();
    ctx.moveTo(snoutX, snoutY);

    // Smooth quadratic curve down left flank
    for (let i = 0; i < left.length - 1; i++) {
      const cur = left[i];
      const nxt = left[i + 1];
      const mx = (cur.x + nxt.x) * 0.5;
      const my = (cur.y + nxt.y) * 0.5;
      ctx.quadraticCurveTo(cur.x, cur.y, mx, my);
    }
    const lastL = left[left.length - 1];
    const lastR = right[right.length - 1];
    ctx.lineTo(lastL.x, lastL.y);
    ctx.lineTo(lastR.x, lastR.y);

    // Smooth quadratic curve back up right flank to snout
    for (let i = right.length - 1; i > 0; i--) {
      const cur = right[i];
      const prv = right[i - 1];
      const mx = (cur.x + prv.x) * 0.5;
      const my = (cur.y + prv.y) * 0.5;
      ctx.quadraticCurveTo(cur.x, cur.y, mx, my);
    }
    ctx.quadraticCurveTo(right[0].x, right[0].y, snoutX, snoutY);
    ctx.closePath();
  }

  private drawPectoralFins(ctx: CanvasRenderingContext2D, koi: SumiKoi, alphaMul: number) {
    const anchor = koi.spine[4];
    const s = koi.scale;
    const baseFwd = anchor.angle;
    const sway = Math.sin(koi.swimPhase - 0.9) * 0.14;

    for (const side of [-1, 1]) {
      const nx = -Math.sin(baseFwd) * side;
      const ny = Math.cos(baseFwd) * side;
      const rootX = anchor.x + nx * (10.5 * s);
      const rootY = anchor.y + ny * (10.5 * s);

      // Sweep gracefully backward & outward like a silk koi pectoral fin
      const finAngle = baseFwd + side * (1.18 + sway * side) - koi.turnVel * 2.4;
      const finLen = 30 * s;
      const tipX = rootX + Math.cos(finAngle) * finLen;
      const tipY = rootY + Math.sin(finAngle) * finLen;

      const leadAngle = finAngle - side * 0.42;
      const trailAngle = finAngle + side * 0.52;
      const c1x = rootX + Math.cos(leadAngle) * (finLen * 0.72);
      const c1y = rootY + Math.sin(leadAngle) * (finLen * 0.72);
      const backRootX = rootX - Math.cos(baseFwd) * (10 * s);
      const backRootY = rootY - Math.sin(baseFwd) * (10 * s);
      const c2x = backRootX + Math.cos(trailAngle) * (finLen * 0.62);
      const c2y = backRootY + Math.sin(trailAngle) * (finLen * 0.62);

      const grad = ctx.createLinearGradient(rootX, rootY, tipX, tipY);
      grad.addColorStop(0, `rgba(22, 22, 20, ${(0.34 * koi.inkTone * alphaMul).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(38, 37, 34, ${(0.15 * koi.inkTone * alphaMul).toFixed(3)})`);
      grad.addColorStop(1, `rgba(38, 37, 34, ${(0.02 * koi.inkTone * alphaMul).toFixed(3)})`);

      ctx.beginPath();
      ctx.moveTo(rootX, rootY);
      ctx.quadraticCurveTo(c1x, c1y, tipX, tipY);
      ctx.quadraticCurveTo(c2x, c2y, backRootX, backRootY);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Delicate radiating calligraphy fin rays
      ctx.strokeStyle = `rgba(20, 20, 19, ${(0.18 * koi.inkTone * alphaMul).toFixed(3)})`;
      ctx.lineWidth = 0.65;
      for (let r = 0; r < 3; r++) {
        const frac = 0.25 + r * 0.28;
        const rx = rootX + (backRootX - rootX) * (r * 0.32);
        const ry = rootY + (backRootY - rootY) * (r * 0.32);
        const ex = tipX + (c2x - tipX) * (frac - 0.18);
        const ey = tipY + (c2y - tipY) * (frac - 0.18);
        const cx = (rx + ex) * 0.5 + (c1x - tipX) * 0.16;
        const cy = (ry + ey) * 0.5 + (c1y - tipY) * 0.16;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.quadraticCurveTo(cx, cy, ex, ey);
        ctx.stroke();
      }
    }
  }

  private drawPelvicFins(ctx: CanvasRenderingContext2D, koi: SumiKoi, alphaMul: number) {
    const anchor = koi.spine[Math.floor(koi.segCount * 0.52)];
    const s = koi.scale;
    const fwd = anchor.angle;
    for (const side of [-1, 1]) {
      const nx = -Math.sin(fwd) * side;
      const ny = Math.cos(fwd) * side;
      const rx = anchor.x + nx * (5.5 * s);
      const ry = anchor.y + ny * (5.5 * s);
      const ang = fwd + side * 1.48;
      const len = 15.5 * s;
      const tx = rx + Math.cos(ang) * len;
      const ty = ry + Math.sin(ang) * len;
      const bx = rx - Math.cos(fwd) * (6.5 * s);
      const by = ry - Math.sin(fwd) * (6.5 * s);

      const grad = ctx.createLinearGradient(rx, ry, tx, ty);
      grad.addColorStop(0, `rgba(24, 24, 22, ${(0.22 * koi.inkTone * alphaMul).toFixed(3)})`);
      grad.addColorStop(1, `rgba(24, 24, 22, 0.01)`);

      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.quadraticCurveTo(
        rx + Math.cos(ang - side * 0.3) * (len * 0.65),
        ry + Math.sin(ang - side * 0.3) * (len * 0.65),
        tx,
        ty,
      );
      ctx.quadraticCurveTo(
        bx + Math.cos(ang + side * 0.35) * (len * 0.55),
        by + Math.sin(ang + side * 0.35) * (len * 0.55),
        bx,
        by,
      );
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }
  }

  /**
   * Flowing silk double-lobed veil tail (水墨凤尾) with delayed harmonic wave
   */
  private drawVeilTail(ctx: CanvasRenderingContext2D, koi: SumiKoi, alphaMul: number) {
    const tailBase = koi.spine[koi.segCount - 1];
    const s = koi.scale;
    const backDir = tailBase.angle + Math.PI;
    const lagBack = koi.tailLagAngle + Math.PI;
    const flutter = Math.sin(koi.swimPhase - koi.segCount * 0.34 - 0.8) * 0.24;

    const tailLen = 46 * s;
    const notchLen = 20 * s;

    // Two graceful flowing lobes (upper & lower in top-down perspective, fanning slightly asymmetrically as fish turns)
    for (const side of [-1, 1]) {
      const lobeAngle = lagBack + side * 0.36 + flutter * 0.7;
      const tipAngle = lagBack + side * 0.44 + flutter * 1.15;

      const tipX = tailBase.x + Math.cos(tipAngle) * tailLen;
      const tipY = tailBase.y + Math.sin(tipAngle) * tailLen;
      const outerCtrlX = tailBase.x + Math.cos(lobeAngle + side * 0.26) * (tailLen * 0.58);
      const outerCtrlY = tailBase.y + Math.sin(lobeAngle + side * 0.26) * (tailLen * 0.58);
      const notchX = tailBase.x + Math.cos(backDir + flutter * 0.55) * notchLen;
      const notchY = tailBase.y + Math.sin(backDir + flutter * 0.55) * notchLen;
      const innerCtrlX = tailBase.x + Math.cos(lobeAngle - side * 0.08) * (tailLen * 0.62);
      const innerCtrlY = tailBase.y + Math.sin(lobeAngle - side * 0.08) * (tailLen * 0.62);

      // Soft translucent wet-ink tail wash
      const grad = ctx.createLinearGradient(tailBase.x, tailBase.y, tipX, tipY);
      grad.addColorStop(0, `rgba(20, 20, 19, ${(0.42 * koi.inkTone * alphaMul).toFixed(3)})`);
      grad.addColorStop(0.5, `rgba(32, 32, 30, ${(0.18 * koi.inkTone * alphaMul).toFixed(3)})`);
      grad.addColorStop(1, `rgba(32, 32, 30, ${(0.015 * koi.inkTone * alphaMul).toFixed(3)})`);

      ctx.beginPath();
      ctx.moveTo(tailBase.x, tailBase.y);
      ctx.quadraticCurveTo(outerCtrlX, outerCtrlY, tipX, tipY);
      ctx.quadraticCurveTo(innerCtrlX, innerCtrlY, notchX, notchY);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Delicate silk tail veins (4 flowing hairlines per lobe)
      ctx.strokeStyle = `rgba(20, 20, 19, ${(0.19 * koi.inkTone * alphaMul).toFixed(3)})`;
      ctx.lineWidth = 0.6;
      for (let v = 0; v < 4; v++) {
        const u = v / 3;
        const ex = tipX * (1 - u * 0.42) + notchX * (u * 0.42);
        const ey = tipY * (1 - u * 0.42) + notchY * (u * 0.42);
        const cx = outerCtrlX * (1 - u * 0.55) + innerCtrlX * (u * 0.55);
        const cy = outerCtrlY * (1 - u * 0.55) + innerCtrlY * (u * 0.55);
        ctx.beginPath();
        ctx.moveTo(tailBase.x, tailBase.y);
        ctx.quadraticCurveTo(cx, cy, ex, ey);
        ctx.stroke();
      }
    }
  }

  /** Expressive undulating dorsal fin ribbon along the middle spine */
  private drawDorsalFin(ctx: CanvasRenderingContext2D, koi: SumiKoi, alphaMul: number) {
    const startIdx = Math.floor(koi.segCount * 0.28);
    const endIdx = Math.floor(koi.segCount * 0.72);
    const s = koi.scale;
    ctx.save();
    ctx.beginPath();
    for (let i = startIdx; i <= endIdx; i++) {
      const n = koi.spine[i];
      const frac = (i - startIdx) / (endIdx - startIdx);
      const wave = Math.sin(koi.swimPhase - i * 0.34 - 0.5) * Math.sin(frac * Math.PI) * 7.5 * s;
      const nx = -Math.sin(n.angle);
      const ny = Math.cos(n.angle);
      const px = n.x + nx * wave;
      const py = n.y + ny * wave;
      if (i === startIdx) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = `rgba(20, 20, 19, ${(0.28 * koi.inkTone * alphaMul).toFixed(3)})`;
    ctx.lineWidth = 2.4 * s;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  /** Render one complete multi-layered traditional Chinese sumi-e ink-wash koi */
  private drawSumiKoi(koi: SumiKoi, alphaMul: number) {
    if (alphaMul <= 0.01) return;
    const ctx = this.ctx;
    const s = koi.scale;
    const head = koi.spine[0];
    const tail = koi.spine[koi.segCount - 1];

    ctx.save();

    // 1. Subtle soft water shadow directly beneath the koi (gives floating depth over cotton paper)
    ctx.save();
    ctx.translate(4 * s, 9 * s);
    const shadowContours = this.computeBodyContours(koi, 0.96);
    this.traceSmoothClosedBody(ctx, koi, shadowContours.left, shadowContours.right);
    ctx.fillStyle = `rgba(20, 20, 19, ${(0.042 * alphaMul).toFixed(3)})`;
    ctx.fill();
    ctx.restore();

    // 2. Flowing translucent fins & double-lobed veil tail (drawn beneath the main body)
    this.drawPelvicFins(ctx, koi, alphaMul);
    this.drawPectoralFins(ctx, koi, alphaMul);
    this.drawVeilTail(ctx, koi, alphaMul);

    // 3. Outer wet-ink wash bleed halo (淡墨晕染)
    const washContours = this.computeBodyContours(koi, 1.14);
    this.traceSmoothClosedBody(ctx, koi, washContours.left, washContours.right);
    const washGrad = ctx.createLinearGradient(head.x, head.y, tail.x, tail.y);
    washGrad.addColorStop(0, `rgba(24, 24, 22, ${(0.11 * koi.inkTone * alphaMul).toFixed(3)})`);
    washGrad.addColorStop(0.55, `rgba(34, 33, 30, ${(0.07 * koi.inkTone * alphaMul).toFixed(3)})`);
    washGrad.addColorStop(1, `rgba(34, 33, 30, 0.01)`);
    ctx.fillStyle = washGrad;
    ctx.fill();

    // 4. Core anatomical koi body with graded sumi ink wash (中墨鱼身)
    const bodyContours = this.computeBodyContours(koi, 1.0);
    this.traceSmoothClosedBody(ctx, koi, bodyContours.left, bodyContours.right);
    const bodyGrad = ctx.createLinearGradient(head.x, head.y, tail.x, tail.y);
    bodyGrad.addColorStop(0, `rgba(22, 22, 20, ${(0.84 * koi.inkTone * alphaMul).toFixed(3)})`);
    bodyGrad.addColorStop(0.32, `rgba(26, 26, 24, ${(0.76 * koi.inkTone * alphaMul).toFixed(3)})`);
    bodyGrad.addColorStop(0.68, `rgba(42, 41, 38, ${(0.52 * koi.inkTone * alphaMul).toFixed(3)})`);
    bodyGrad.addColorStop(1, `rgba(54, 52, 48, ${(0.28 * koi.inkTone * alphaMul).toFixed(3)})`);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // 5. Calligraphic dark-ink dorsal spine brushstroke (浓墨脊线 — thick at shoulder, fine toward tail)
    const spineStart = 1;
    const spineEnd = koi.segCount - 3;
    for (let i = spineStart; i < spineEnd; i++) {
      const a = koi.spine[i];
      const b = koi.spine[i + 1];
      const frac = (i - spineStart) / (spineEnd - spineStart);
      const w = (1 - frac * 0.85) * 6.8 * s * Math.sin(Math.min(1, frac * 3.4) * Math.PI * 0.5);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = `rgba(14, 14, 13, ${((0.46 - frac * 0.28) * koi.inkTone * alphaMul).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, w);
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // 6. Signature subtle Dan-Ding Vermilion Crown Mark (丹顶朱砂印) on the primary koi's head
    if (koi.isPrimary) {
      const crown = koi.spine[1];
      const crownGrad = ctx.createRadialGradient(
        crown.x,
        crown.y,
        0.5,
        crown.x,
        crown.y,
        7.8 * s,
      );
      crownGrad.addColorStop(0, `rgba(184, 50, 39, ${(0.88 * alphaMul).toFixed(3)})`);
      crownGrad.addColorStop(0.68, `rgba(184, 50, 39, ${(0.56 * alphaMul).toFixed(3)})`);
      crownGrad.addColorStop(1, `rgba(184, 50, 39, 0)`);
      ctx.beginPath();
      ctx.ellipse(crown.x, crown.y, 7.2 * s, 5.2 * s, crown.angle, 0, Math.PI * 2);
      ctx.fillStyle = crownGrad;
      ctx.fill();
    }

    // 7. Undulating dorsal fin ribbon
    this.drawDorsalFin(ctx, koi, alphaMul);

    // 8. Delicate koi barbels (鱼须) & subtle calm eyes
    const fwdX = Math.cos(head.angle);
    const fwdY = Math.sin(head.angle);
    const normX = -Math.sin(head.angle);
    const normY = Math.cos(head.angle);

    ctx.strokeStyle = `rgba(20, 20, 19, ${(0.34 * koi.inkTone * alphaMul).toFixed(3)})`;
    ctx.lineWidth = 0.75 * s;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      // Barbel starting near snout
      const bx = head.x + fwdX * (4.2 * s) + normX * (side * 3.8 * s);
      const by = head.y + fwdY * (4.2 * s) + normY * (side * 3.8 * s);
      const bCtrlX = bx + fwdX * (2.5 * s) + normX * (side * 7.5 * s);
      const bCtrlY = by + fwdY * (2.5 * s) + normY * (side * 7.5 * s);
      const bTipX = bx - fwdX * (3.5 * s) + normX * (side * 12.5 * s);
      const bTipY = by - fwdY * (3.5 * s) + normY * (side * 12.5 * s);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bCtrlX, bCtrlY, bTipX, bTipY);
      ctx.stroke();

      // Subtle eye positioned cleanly on head flank
      const eyeNode = koi.spine[1];
      const ex = eyeNode.x + normX * (side * 6.8 * s);
      const ey = eyeNode.y + normY * (side * 6.8 * s);
      ctx.beginPath();
      ctx.arc(ex, ey, 1.55 * s, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(244, 243, 238, ${(0.72 * alphaMul).toFixed(3)})`;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + fwdX * 0.35 * s, ey + fwdY * 0.35 * s, 0.9 * s, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(16, 16, 15, ${(0.9 * alphaMul).toFixed(3)})`;
      ctx.fill();
    }

    ctx.restore();
  }

  private drawRipples() {
    const ctx = this.ctx;
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += 0.95;
      rp.alpha *= 0.962;
      if (rp.alpha < 0.008 || rp.r > rp.maxR) {
        this.ripples.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(20, 20, 19, ${rp.alpha.toFixed(3)})`;
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }
  }

  private drawFilaments() {
    const ctx = this.ctx;
    for (let i = this.filaments.length - 1; i >= 0; i--) {
      const f = this.filaments[i];
      f.rawP += f.speed;
      if (f.rawP < 0) continue;

      if (f.rawP >= 1) {
        f.onDone();
        this.filaments.splice(i, 1);
        continue;
      }

      const p = 1 - Math.pow(1 - f.rawP, 2.3);
      const tailP = Math.max(0, p - 0.34);
      const steps = 16;

      ctx.beginPath();
      for (let s = 0; s <= steps; s++) {
        const u = tailP + (p - tailP) * (s / steps);
        const pt = cubicBezier(f.sx, f.sy, f.c1x, f.c1y, f.c2x, f.c2y, f.tx, f.ty, u);
        if (s === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      const alpha = Math.sin(f.rawP * Math.PI) * 0.42;
      ctx.strokeStyle = `rgba(20, 20, 19, ${alpha.toFixed(3)})`;
      ctx.lineWidth = f.width;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }

  tick = () => {
    const snap = atelierInkBus.getSnapshot();
    if (snap.suspended) {
      this.rafId = null;
      return;
    }

    this.t += 1;
    this.ctx.clearRect(0, 0, this.w, this.h);

    const isLive = snap.isLive || snap.aiHolding || snap.aiVoiceActive || snap.trRunning;

    if (!this.reducedMotion) {
      this.updateKoi(this.mainKoi, this.compKoi, isLive);
      this.updateKoi(this.compKoi, this.mainKoi, isLive);
    }

    // Subtle organic water ripples behind swimming koi
    if (!this.reducedMotion && this.t % 115 === 0) {
      const tail = this.mainKoi.spine[this.mainKoi.segCount - 1];
      this.addRipple(tail.x, tail.y, 44);
    }

    // Keep koi gently recessed in opacity during active AI/Translate reading so text stays ultra-crisp
    const koiAlpha = snap.dockMode === 'ambient' ? 0.92 : 0.62;

    this.drawRipples();
    this.drawSumiKoi(this.compKoi, koiAlpha * 0.86);
    this.drawSumiKoi(this.mainKoi, koiAlpha);
    this.drawFilaments();

    this.rafId = window.requestAnimationFrame(this.tick);
  };

  start() {
    if (this.rafId !== null) return;
    this.resize();
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  stop() {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.ctx.clearRect(0, 0, this.w, this.h);
  }
}

export const AtelierInkStage: React.FC<{ lang: Language }> = ({ lang }) => {
  const snap = useAtelierInkState();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<SumiKoiEngine | null>(null);
  const kbInputRef = useRef<HTMLInputElement | null>(null);
  const [kbValue, setKbValue] = useState('');

  // Track pointer down timestamp & active pointerId to support BOTH Hold-to-Speak and Click-to-Record reliably
  const pressStartMsRef = useRef<number>(0);
  const pressPointerIdRef = useRef<number | null>(null);
  const startedInThisPressRef = useRef<boolean>(false);

  const dockVisible = snap.dockMode !== 'ambient' && !snap.suspended;

  useEffect(() => {
    if (snap.kbOpen) {
      window.setTimeout(() => kbInputRef.current?.focus(), 60);
    }
  }, [snap.kbOpen]);

  useEffect(() => {
    if (snap.suspended) {
      engineRef.current?.stop();
      engineRef.current = null;
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    let engine: SumiKoiEngine | null = null;
    try {
      engine = new SumiKoiEngine(canvas);
      engineRef.current = engine;
      engine.start();
    } catch {
      return;
    }

    const onResize = () => engine?.resize();

    const onPointerDown = (e: PointerEvent) => {
      if (!engine) return;
      engine.pointer.x = e.clientX;
      engine.pointer.y = e.clientY;
      engine.pointer.active = true;
      if (e.clientY > window.innerHeight * 0.58) {
        engine.addRipple(e.clientX, e.clientY, 56);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!engine) return;
      engine.pointer.x = e.clientX;
      engine.pointer.y = e.clientY;
      engine.pointer.active = true;
    };

    const onPointerUp = () => {
      if (!engine) return;
      engine.pointer.active = false;
    };

    const onPointerLeave = () => {
      if (!engine) return;
      engine.pointer.active = false;
    };

    const unsubFilament = atelierInkBus.onFilament((req) => {
      engine?.launchFilaments(req.tx, req.ty, req.onArrive, req.count ?? 2);
    });
    const unsubRipple = atelierInkBus.onRipple((req) => {
      engine?.addRipple(req.x, req.y, req.maxR ?? 60);
    });

    window.addEventListener('resize', onResize);
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave, { passive: true });

    return () => {
      engine?.stop();
      window.removeEventListener('resize', onResize);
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
  const isAi = snap.dockMode === 'ai';
  const isAiRecording = isAi && (snap.aiHolding || snap.aiVoiceActive || snap.aiVoiceToggled);

  const pillLabel =
    snap.pillLabelOverride ||
    (isAi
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

  /**
   * Unified Pointer-Capture handler supporting BOTH Hold-to-Speak AND Click-to-Record cleanly:
   * - If currently in click-toggled recording mode: pressing & releasing stops recording and sends immediately.
   * - If idle: pressing starts recording immediately (zero latency).
   *   - Releasing within 280ms enters Click-to-Record mode (hands-free until tapped again).
   *   - Releasing after >= 280ms behaves as Hold-to-Speak: stops recording and sends immediately.
   */
  const handleAiPillPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isAi) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    pressPointerIdRef.current = e.pointerId;
    pressStartMsRef.current = Date.now();

    const cur = atelierInkBus.getSnapshot();
    // If already in click-toggled recording mode, this press intends to stop & send on pointerup
    if (cur.aiVoiceToggled || cur.aiVoiceActive) {
      startedInThisPressRef.current = false;
      return;
    }

    // Start recording immediately on press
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

    // Case 1: User tapped while already in click-toggled recording mode -> stop & send!
    if (!startedInThisPressRef.current) {
      atelierInkBus.setState({ aiHolding: false, aiVoiceToggled: false });
      if (h.onAiVoiceStop) h.onAiVoiceStop();
      else h.onAiVoiceUp?.();
      return;
    }

    // Case 2: Short tap (< 280ms) -> stay recording in Click-to-Record mode until next tap!
    if (heldMs < 280) {
      atelierInkBus.setState({ aiHolding: false, aiVoiceActive: true, aiVoiceToggled: true });
      return;
    }

    // Case 3: Press & hold (>= 280ms) -> Hold-to-Speak release -> stop & send immediately!
    atelierInkBus.setState({ aiHolding: false, aiVoiceToggled: false });
    if (h.onAiVoiceStop) h.onAiVoiceStop();
    else h.onAiVoiceUp?.();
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
    }
  };

  const handlePillClick = () => {
    if (snap.dockMode === 'translate') {
      atelierInkBus.getHandlers().onTrToggleStream?.();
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
      {/* Cotton Paper Fiber Micro-Noise & Soft Vignette */}
      <div className="atelier-paper-veil" aria-hidden="true" />

      {/* Subtle Registration Marks */}
      <span className="atelier-reg-mark atelier-reg-tl" aria-hidden="true" />
      <span className="atelier-reg-mark atelier-reg-tr" aria-hidden="true" />
      <span className="atelier-reg-mark atelier-reg-bl" aria-hidden="true" />
      <span className="atelier-reg-mark atelier-reg-br" aria-hidden="true" />

      {/* Persistent 60fps Traditional Sumi-e Ink Koi Canvas */}
      <canvas
        ref={canvasRef}
        id="atelier-global-canvas"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[36] block h-full w-full"
      />

      {/* Interactive Bottom Controls Layer (AI Center & Live Translate) */}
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
            className={`fixed bottom-[88px] z-[46] flex w-[min(420px,calc(100vw-32px))] -translate-x-1/2 items-center gap-1.5 border-b border-[var(--ink-primary)] bg-[rgba(244,243,238,0.96)] px-2 py-1.5 backdrop-blur-md transition-all duration-200 ${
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
                    ? 'Ask a question…'
                    : '输入问题…'
                  : lang === 'en'
                    ? 'Type text to translate…'
                    : '输入文字立即翻译…'
              }
              className="min-w-0 flex-1 border-none bg-transparent px-1 py-1 text-[14.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
            />
            <button
              type="submit"
              title={lang === 'en' ? 'Send' : '发送'}
              className="cursor-pointer px-2.5 py-1 text-[13px] font-medium text-[var(--ink-primary)] transition-colors hover:text-[var(--accent-vermilion)]"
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

          {/* Always-Reachable Clean Floating Control Pill Bar */}
          <div
            style={dockContainerStyle}
            aria-hidden={!dockVisible}
            className={`fixed bottom-[24px] z-[42] flex items-center justify-center gap-[10px] transition-opacity duration-200 ${
              dockVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            {isTranslate && (
              <button
                type="button"
                onClick={() => {
                  atelierInkBus.getHandlers().onTrToggleMic?.();
                }}
                title={lang === 'en' ? 'Pause / Resume Mic' : '暂停或继续麦克风'}
                aria-label={lang === 'en' ? 'Pause / Resume Mic' : '暂停或继续麦克风'}
                className={`inline-flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                  dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
                } ${
                  snap.trMicActive
                    ? 'border-[var(--accent-vermilion)] bg-[rgba(244,243,238,0.92)] text-[var(--accent-vermilion)]'
                    : 'border-[rgba(20,20,19,0.28)] bg-[rgba(244,243,238,0.84)] text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" y1="19" x2="12" y2="22" />
                </svg>
              </button>
            )}

            {/* Cancel recording button when in Click-to-Record mode */}
            {isAi && snap.aiVoiceToggled && (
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
                }}
                title={lang === 'en' ? 'Cancel recording' : '取消录音'}
                aria-label={lang === 'en' ? 'Cancel recording' : '取消录音'}
                className="pointer-events-auto inline-flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full border border-[rgba(20,20,19,0.28)] bg-[rgba(244,243,238,0.88)] text-[13px] text-[var(--ink-stone)] backdrop-blur-md transition-colors hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)]"
              >
                ✕
              </button>
            )}

            <button
              type="button"
              onPointerDown={isAi ? handleAiPillPointerDown : undefined}
              onPointerUp={isAi ? handleAiPillPointerUp : undefined}
              onPointerCancel={isAi ? handleAiPillPointerCancel : undefined}
              onClick={isTranslate ? handlePillClick : undefined}
              className={`inline-flex h-[48px] min-w-[216px] px-6 select-none touch-none cursor-pointer items-center justify-center gap-2.5 rounded-full border backdrop-blur-md text-[13.5px] font-medium tracking-[0.04em] whitespace-nowrap transition-colors ${
                dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
              } ${
                isAiRecording || (isTranslate && snap.trRunning)
                  ? 'border-[var(--accent-vermilion)] bg-[rgba(244,243,238,0.95)] text-[var(--accent-vermilion)]'
                  : 'border-[rgba(20,20,19,0.3)] bg-[rgba(244,243,238,0.86)] text-[var(--ink-primary)] hover:border-[var(--ink-primary)] hover:bg-[rgba(244,243,238,0.96)]'
              }`}
            >
              {(isAiRecording || (isTranslate && snap.trRunning)) && (
                <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent-vermilion)]" />
              )}
              <span>{pillLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => (snap.kbOpen ? atelierInkBus.closeKeyboard() : atelierInkBus.openKeyboard())}
              title={lang === 'en' ? 'Keyboard input' : '键盘输入'}
              aria-label={lang === 'en' ? 'Keyboard input' : '键盘输入'}
              className={`inline-flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                dockVisible ? 'pointer-events-auto' : 'pointer-events-none'
              } ${
                snap.kbOpen
                  ? 'border-[var(--ink-primary)] bg-[var(--ink-primary)] text-[var(--bg-paper)]'
                  : 'border-[rgba(20,20,19,0.28)] bg-[rgba(244,243,238,0.84)] text-[var(--ink-primary)] hover:border-[var(--ink-primary)] hover:bg-[rgba(244,243,238,0.96)]'
              }`}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="2" y="5" width="20" height="14" rx="2.5" />
                <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8" />
              </svg>
            </button>
          </div>
        </>
      )}
    </>
  );
};
