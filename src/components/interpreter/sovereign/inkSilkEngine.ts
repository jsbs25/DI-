/**
 * 60fps Living Ink-Silk & 220 Micro-Particles Field Engine
 * Supports Archival Cotton Paper (light) & Xuan-Ink Night Paper (dark),
 * pointer/touch air-current disturbance, live microphone RMS energy coupling,
 * ease-out cubic Bezier condensation strands, and 2px 180ms ink-settling halos.
 */

interface Strand {
  xRatio: number;
  yRatio: number;
  len: number;
  amp: number;
  width: number;
  vx: number;
  vy: number;
  ox: number;
  oy: number;
  alpha: number;
  phase: number;
}

interface Mote {
  xRatio: number;
  yRatio: number;
  size: number;
  vx: number;
  vy: number;
  ox: number;
  oy: number;
  alpha: number;
  phase: number;
}

interface FocusStrand {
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

interface Halo {
  x: number;
  y: number;
  age: number;
  duration: number;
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
  t: number
) {
  const inv = 1 - t;
  const inv2 = inv * inv;
  const t2 = t * t;
  return {
    x: inv2 * inv * sx + 3 * inv2 * t * c1x + 3 * inv * t2 * c2x + t2 * t * tx,
    y: inv2 * inv * sy + 3 * inv2 * t * c1y + 3 * inv * t2 * c2y + t2 * t * ty,
  };
}

export class InkSilkFieldEngine {
  private canvas: HTMLCanvasElement;
  private host: HTMLElement;
  private ctx: CanvasRenderingContext2D | null;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private t = 0;
  private rafId: number | null = null;
  private disposed = false;
  private reducedMotion = false;

  private isDark = false;
  private isActive = false;
  private targetMicEnergy = 0;
  private smoothMicEnergy = 0;
  private frontierY = 0;

  private pointer = { x: -999, y: -999, active: false };
  private strands: Strand[] = [];
  private motes: Mote[] = [];
  private focusStrands: FocusStrand[] = [];
  private halos: Halo[] = [];
  private resizeObserver: ResizeObserver | null = null;

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.host.getBoundingClientRect();
    this.pointer.x = e.clientX - rect.left;
    this.pointer.y = e.clientY - rect.top;
    this.pointer.active = true;
  };
  private onTouchMove = (e: TouchEvent) => {
    const rect = this.host.getBoundingClientRect();
    const pt = e.touches[0];
    if (!pt) return;
    this.pointer.x = pt.clientX - rect.left;
    this.pointer.y = pt.clientY - rect.top;
    this.pointer.active = true;
  };
  private onPointerLeave = () => {
    this.pointer.active = false;
  };

  constructor(canvas: HTMLCanvasElement, host: HTMLElement) {
    this.canvas = canvas;
    this.host = host;
    this.ctx = canvas.getContext('2d');
    this.reducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    this.initField();
    this.bindEvents();
    this.resize();
    this.rafId = requestAnimationFrame(this.tick);
  }

  private initField() {
    this.strands = [];
    for (let i = 0; i < 48; i++) {
      this.strands.push({
        xRatio: Math.random(),
        yRatio: 0.57 + Math.random() * 0.46,
        len: 64 + Math.random() * 130,
        amp: 4 + Math.random() * 11,
        width: 0.5 + Math.random() * 0.65,
        vx: (0.00016 + Math.random() * 0.00032) * (i % 2 === 0 ? 1 : -1),
        vy: -(0.00017 + Math.random() * 0.00032),
        ox: 0,
        oy: 0,
        alpha: 0.045 + Math.random() * 0.085,
        phase: Math.random() * Math.PI * 2,
      });
    }

    this.motes = [];
    for (let i = 0; i < 220; i++) {
      this.motes.push({
        xRatio: Math.random(),
        yRatio: 0.58 + Math.random() * 0.44,
        size: 0.55 + Math.random() * 0.95,
        vx: (0.00012 + Math.random() * 0.00028) * (i % 2 === 0 ? 1 : -1),
        vy: -(0.00015 + Math.random() * 0.00034),
        ox: 0,
        oy: 0,
        alpha: 0.075 + Math.random() * 0.175,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private bindEvents() {
    this.host.addEventListener('pointermove', this.onPointerMove, { passive: true });
    this.host.addEventListener('touchmove', this.onTouchMove, { passive: true });
    this.host.addEventListener('pointerleave', this.onPointerLeave);
    this.host.addEventListener('touchend', this.onPointerLeave);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.host);
    }
  }

  setTheme(isDark: boolean) {
    this.isDark = isDark;
  }

  setActive(active: boolean) {
    this.isActive = active;
  }

  setMicEnergy(level01: number) {
    this.targetMicEnergy = Math.max(0, Math.min(1, level01));
  }

  setFrontierY(y: number) {
    this.frontierY = Math.max(0, y);
  }

  resize() {
    if (this.disposed || !this.ctx) return;
    const rect = this.host.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = rect.width;
    this.h = rect.height;
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  launchCondensation(tx: number, ty: number, onArrive?: () => void) {
    if (this.disposed || this.reducedMotion || !this.w || !this.h) {
      onArrive?.();
      return;
    }

    const strandCount = 2 + (Math.random() > 0.45 ? 1 : 0);
    const oceanTop = Math.min(this.h - 54, Math.max(ty + 68, this.h * 0.62, this.frontierY + 28));
    let arrived = false;

    for (let i = 0; i < strandCount; i++) {
      const sx = Math.max(16, Math.min(this.w - 16, tx + (Math.random() - 0.5) * 165));
      const sy = oceanTop + Math.random() * Math.max(46, this.h - oceanTop - 22);
      const c1x = sx + (Math.random() - 0.5) * 72;
      const c1y = sy - (sy - ty) * (0.36 + Math.random() * 0.22);
      const c2x = tx + (Math.random() - 0.5) * 44;
      const c2y = ty + (sy - ty) * (0.18 + Math.random() * 0.16);

      this.focusStrands.push({
        sx,
        sy,
        c1x,
        c1y,
        c2x,
        c2y,
        tx,
        ty,
        rawP: 0,
        speed: 0.052 + Math.random() * 0.018,
        width: 0.65 + Math.random() * 0.5,
        onDone: () => {
          if (!arrived) {
            arrived = true;
            this.spawnHalo(tx, ty);
            onArrive?.();
          }
        },
      });
    }
  }

  private spawnHalo(x: number, y: number) {
    this.halos.push({ x, y, age: 0, duration: 11 });
  }

  private tick = () => {
    if (this.disposed) return;
    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    if (!ctx || !w || !h) {
      this.rafId = requestAnimationFrame(this.tick);
      return;
    }

    // Smooth acoustic envelope from live microphone RMS
    this.smoothMicEnergy += (this.targetMicEnergy - this.smoothMicEnergy) * 0.16;
    const e = this.smoothMicEnergy;

    const motionScale = this.reducedMotion ? 0.22 : 1.0;
    this.t += (0.016 + e * 0.022) * motionScale;

    ctx.clearRect(0, 0, w, h);

    // Ink RGB flips gracefully between Charcoal Ink (light cotton paper) & Warm Alabaster Ink (dark Xuan-ink paper)
    const inkRgb = this.isDark ? '234, 230, 221' : '21, 21, 19';
    const baseSpeed = (this.isActive ? 1.48 : 1.0) + e * 1.9;
    const speedMul = baseSpeed * motionScale;
    const ptr = this.pointer;
    const disturbRadius = 92;

    // 1. Ambient 48 ink-silk filaments (amp & drift breathe with live voice energy)
    for (let i = 0; i < this.strands.length; i++) {
      const s = this.strands[i];
      s.xRatio += s.vx * speedMul;
      s.yRatio += (s.vy * speedMul) - e * 0.00045 * motionScale;

      if (s.xRatio > 1.12) s.xRatio = -0.12;
      if (s.xRatio < -0.12) s.xRatio = 1.12;
      if (s.yRatio < 0.56) {
        s.yRatio = 1.04 + Math.random() * 0.08;
        s.xRatio = Math.random();
        s.ox = 0;
        s.oy = 0;
      }

      const bx = s.xRatio * w;
      const by = s.yRatio * h;

      if (ptr.active && by > h * 0.52) {
        const dx = bx - ptr.x;
        const dy = by - ptr.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist < disturbRadius) {
          const force = (1 - dist / disturbRadius) * 26;
          s.ox += ((dx / dist) * force - s.ox) * 0.16;
          s.oy += ((dy / dist) * force - s.oy) * 0.16;
        }
      }
      s.ox *= 0.92;
      s.oy *= 0.92;

      const x0 = bx + s.ox;
      const y0 = by + s.oy;
      const waveAmp = s.amp * (1 + e * 1.65);
      const x1 = x0 + s.len * 0.5;
      const y1 = y0 + Math.sin(this.t * (0.95 + e * 0.9) + s.phase) * waveAmp;
      const x2 = x0 + s.len;
      const y2 = y0 - Math.cos(this.t * (0.72 + e * 0.7) + s.phase) * (waveAmp * 0.55);

      const heightFade = Math.max(0, Math.min(1, (s.yRatio - 0.56) / 0.15));
      const a = Math.min(0.32, s.alpha * heightFade * (this.isActive ? 1.18 : 1.0) * (1 + e * 0.95) * (this.isDark ? 1.15 : 1.0));

      const grad = ctx.createLinearGradient(x0, y0, x2, y2);
      grad.addColorStop(0, `rgba(${inkRgb}, 0)`);
      grad.addColorStop(0.5, `rgba(${inkRgb}, ${a.toFixed(3)})`);
      grad.addColorStop(1, `rgba(${inkRgb}, 0)`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = s.width + e * 0.25;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(x1, y1, x2, y2);
      ctx.stroke();
    }

    // 2. 220 micro-particles (subtly energized by voice amplitude)
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.xRatio += m.vx * speedMul;
      m.yRatio += (m.vy * speedMul) - e * 0.00055 * motionScale;

      if (m.xRatio > 1.03) m.xRatio = -0.03;
      if (m.xRatio < -0.03) m.xRatio = 1.03;
      if (m.yRatio < 0.57) {
        m.yRatio = 1.03 + Math.random() * 0.05;
        m.xRatio = Math.random();
        m.ox = 0;
        m.oy = 0;
      }

      const bx = m.xRatio * w;
      const by = m.yRatio * h;

      if (ptr.active && by > h * 0.52) {
        const dx = bx - ptr.x;
        const dy = by - ptr.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist < disturbRadius) {
          const force = (1 - dist / disturbRadius) * 30;
          m.ox += ((dx / dist) * force - m.ox) * 0.2;
          m.oy += ((dy / dist) * force - m.oy) * 0.2;
        }
      }
      m.ox *= 0.91;
      m.oy *= 0.91;

      const heightFade = Math.max(0, Math.min(1, (m.yRatio - 0.57) / 0.14));
      const breath = 0.72 + 0.28 * Math.sin(this.t * 1.45 + m.phase);
      const a = Math.min(0.42, m.alpha * heightFade * breath * (1 + e * 0.85));

      ctx.fillStyle = `rgba(${inkRgb}, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(bx + m.ox, by + m.oy, m.size + e * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Soft center acoustic horizon filament when voice is actively speaking
    if (e > 0.035) {
      const cy = h * 0.81;
      const waveSpan = Math.min(w * 0.62, 420);
      const xStart = (w - waveSpan) * 0.5;
      const hGrad = ctx.createLinearGradient(xStart, cy, xStart + waveSpan, cy);
      const lineAlpha = Math.min(0.32, e * 0.42);
      hGrad.addColorStop(0, `rgba(${inkRgb}, 0)`);
      hGrad.addColorStop(0.5, `rgba(${inkRgb}, ${lineAlpha.toFixed(3)})`);
      hGrad.addColorStop(1, `rgba(${inkRgb}, 0)`);

      ctx.strokeStyle = hGrad;
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      const segs = 40;
      for (let k = 0; k <= segs; k++) {
        const u = k / segs;
        const env = Math.sin(u * Math.PI);
        const px = xStart + u * waveSpan;
        const py = cy + Math.sin(u * 14 + this.t * 5.2) * env * (e * 18);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // 4. Cubic Bezier condensation focus strands
    for (let i = this.focusStrands.length - 1; i >= 0; i--) {
      const f = this.focusStrands[i];
      f.rawP += f.speed;

      const pHead = 1 - Math.pow(1 - Math.min(1, f.rawP), 2.4);
      const pTail = Math.max(0, pHead - 0.34);

      const head = cubicBezier(f.sx, f.sy, f.c1x, f.c1y, f.c2x, f.c2y, f.tx, f.ty, pHead);
      const mid = cubicBezier(f.sx, f.sy, f.c1x, f.c1y, f.c2x, f.c2y, f.tx, f.ty, (pHead + pTail) * 0.5);
      const tail = cubicBezier(f.sx, f.sy, f.c1x, f.c1y, f.c2x, f.c2y, f.tx, f.ty, pTail);

      const grad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
      grad.addColorStop(0, `rgba(${inkRgb}, 0)`);
      grad.addColorStop(0.62, `rgba(${inkRgb}, 0.36)`);
      grad.addColorStop(1, `rgba(${inkRgb}, 0.82)`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = f.width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.quadraticCurveTo(mid.x, mid.y, head.x, head.y);
      ctx.stroke();

      ctx.fillStyle = `rgba(${inkRgb}, 0.78)`;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 1.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(${inkRgb}, 0.42)`;
      ctx.beginPath();
      ctx.arc(mid.x, mid.y, 0.75, 0, Math.PI * 2);
      ctx.fill();

      if (f.rawP >= 1) {
        f.onDone();
        this.focusStrands.splice(i, 1);
      }
    }

    // 5. Restrained 2px ink-settling micro-halos (~180ms)
    for (let i = this.halos.length - 1; i >= 0; i--) {
      const hl = this.halos[i];
      hl.age++;
      const k = hl.age / hl.duration;
      const r = 0.8 + k * 2.2;
      const alpha = (1 - k) * 0.34;

      ctx.strokeStyle = `rgba(${inkRgb}, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.arc(hl.x, hl.y, r, 0, Math.PI * 2);
      ctx.stroke();

      if (hl.age >= hl.duration) this.halos.splice(i, 1);
    }

    this.rafId = requestAnimationFrame(this.tick);
  };

  dispose() {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.host.removeEventListener('pointermove', this.onPointerMove);
    this.host.removeEventListener('touchmove', this.onTouchMove);
    this.host.removeEventListener('pointerleave', this.onPointerLeave);
    this.host.removeEventListener('touchend', this.onPointerLeave);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }
}
