import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

export type AiOverlaySide = 'left' | 'right' | 'center';

interface AiOverlayProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  side?: AiOverlaySide;
  zIndex?: number;
  panelClassName?: string;
  backdropClassName?: string;
  closeOnBackdrop?: boolean;
  children: React.ReactNode;
}

const overlayStack: symbol[] = [];
let bodyLockCount = 0;
let previousBodyOverflow = '';
let previousBodyOverscroll = '';

function lockBodyScroll(): () => void {
  if (bodyLockCount === 0) {
    previousBodyOverflow = document.body.style.overflow;
    previousBodyOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'contain';
  }
  bodyLockCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    bodyLockCount = Math.max(0, bodyLockCount - 1);
    if (bodyLockCount === 0) {
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.overscrollBehavior = previousBodyOverscroll;
    }
  };
}

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true');
}

const PresenceLayer: React.FC<AiOverlayProps> = ({
  onClose,
  ariaLabel,
  side = 'right',
  zIndex = 100,
  panelClassName = '',
  backdropClassName = '',
  closeOnBackdrop = true,
  children,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const reducedMotion = useReducedMotion();
  const tokenRef = useRef<symbol>(Symbol('one-ai-overlay'));
  onCloseRef.current = onClose;

  useEffect(() => {
    const token = tokenRef.current;
    const releaseBodyLock = lockBodyScroll();
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlayStack.push(token);

    const focusFrame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const autofocus = panel.querySelector<HTMLElement>('[data-ai-autofocus]');
      const firstFocusable = getFocusableElements(panel)[0];
      (autofocus || firstFocusable || panel).focus({ preventScroll: true });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (overlayStack[overlayStack.length - 1] !== token) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = getFocusableElements(panelRef.current);
      if (focusable.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panelRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panelRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handleKeyDown, true);
      const index = overlayStack.lastIndexOf(token);
      if (index >= 0) overlayStack.splice(index, 1);
      releaseBodyLock();

      window.requestAnimationFrame(() => {
        if (overlayStack.length > 0) {
          const activePanel = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
          if (activePanel && !activePanel.contains(document.activeElement)) {
            activePanel.focus({ preventScroll: true });
          }
        } else if (previousFocus?.isConnected) {
          previousFocus.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  const slideFrom =
    side === 'left'
      ? { x: '-100%', opacity: 0.98 }
      : side === 'right'
        ? { x: '100%', opacity: 0.98 }
        : { y: 12, scale: 0.985, opacity: 0 };

  const panelTransition = reducedMotion
    ? { duration: 0.01 }
    : { type: 'tween' as const, duration: 0.22, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <div
      className={`fixed inset-0 flex overflow-hidden ${side === 'center' ? 'items-center justify-center p-3 sm:p-5' : 'items-stretch'}`}
      style={{ zIndex }}
    >
      <motion.div
        aria-hidden="true"
        className={`absolute inset-0 bg-black/32 backdrop-blur-[2px] ${backdropClassName}`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={reducedMotion ? { duration: 0.01 } : { duration: 0.18, ease: 'easeOut' }}
        onMouseDown={(event) => {
          if (closeOnBackdrop && event.target === event.currentTarget) onCloseRef.current();
        }}
      />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={`relative z-10 flex min-h-0 min-w-0 flex-col overflow-hidden outline-none ${side === 'left' ? 'mr-auto' : side === 'right' ? 'ml-auto' : 'm-auto'} ${panelClassName}`}
        initial={slideFrom}
        animate={side === 'center' ? { y: 0, scale: 1, opacity: 1 } : { x: 0, opacity: 1 }}
        exit={slideFrom}
        transition={panelTransition}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {children}
      </motion.div>
    </div>
  );
};

/**
 * A single interaction contract for ONE AI overlays:
 * animated enter/exit, nested-dialog stacking, scroll locking and keyboard focus management.
 */
export const AiOverlay: React.FC<AiOverlayProps> = ({ open, ...props }) => (
  <AnimatePresence>
    {open ? <PresenceLayer key="one-ai-overlay" open={open} {...props} /> : null}
  </AnimatePresence>
);
