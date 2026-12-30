/**
 * ONE · Quantum Tactile & Specular Interaction Engine
 * Global zero-dependency 60fps micro-physics layer:
 *  - Tracks pointer coordinates onto interactive surfaces (.one-quantum-surface, buttons, cards)
 *    for Apple Vision Pro / Linear-grade brushed-gold specular rim illumination
 *  - Spawns crisp gold micro-impulse ripple rings on click/press across the entire app
 *  - Respects prefers-reduced-motion cleanly
 */

let installed = false;

export function installQuantumInteractionEngine(): () => void {
  if (typeof window === 'undefined' || installed) return () => {};
  installed = true;

  const prefersReduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let rafId = 0;
  let lastX = window.innerWidth / 2;
  let lastY = window.innerHeight / 3;
  let activeSurface: HTMLElement | null = null;

  const updatePointerCss = () => {
    rafId = 0;
    const root = document.documentElement;
    root.style.setProperty('--q-mouse-x', `${Math.round(lastX)}px`);
    root.style.setProperty('--q-mouse-y', `${Math.round(lastY)}px`);

    if (activeSurface && activeSurface.isConnected) {
      const rect = activeSurface.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        activeSurface.style.setProperty('--q-sx', `${Math.round(lastX - rect.left)}px`);
        activeSurface.style.setProperty('--q-sy', `${Math.round(lastY - rect.top)}px`);
      }
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (prefersReduced) return;
    lastX = e.clientX;
    lastY = e.clientY;
    const target = e.target as HTMLElement | null;
    const surface = target?.closest?.(
      '.one-quantum-card, .one-quantum-console, .one-quantum-btn, nav button, aside button',
    ) as HTMLElement | null;
    if (activeSurface && activeSurface !== surface) {
      activeSurface.removeAttribute('data-q-hover');
    }
    activeSurface = surface;
    if (activeSurface) {
      activeSurface.setAttribute('data-q-hover', '1');
    }
    if (!rafId) {
      rafId = window.requestAnimationFrame(updatePointerCss);
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (prefersReduced) return;
    // Skip active reading prose to keep long-form reading serene
    if (document.documentElement.classList.contains('one-reader-active')) return;
    const target = e.target as HTMLElement | null;
    const clickable = target?.closest?.('button, a, [role="button"], .one-quantum-card');
    if (!clickable) return;

    const ring = document.createElement('span');
    ring.className = 'one-quantum-pulse';
    ring.style.left = `${e.clientX}px`;
    ring.style.top = `${e.clientY}px`;
    document.body.appendChild(ring);
    window.setTimeout(() => {
      ring.remove();
    }, 520);
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });

  return () => {
    installed = false;
    if (rafId) window.cancelAnimationFrame(rafId);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerdown', onPointerDown);
  };
}
