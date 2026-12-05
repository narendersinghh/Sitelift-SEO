import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

/**
 * Accessible modal dialog.
 * - Rendered in a portal on <body>, so it always sits above the app shell (sidebar, sticky headers).
 * - role="dialog", aria-modal, aria-labelledby (or aria-label).
 * - Escape and backdrop click close it (both can be turned off).
 * - Focus moves into the dialog on open, Tab is trapped inside, focus returns to the opener on close.
 * - Body scroll is locked while open.
 * - A close X (aria-label="Close") is pinned to the top-right corner of the panel, outside the scroll
 *   area, so it stays visible on narrow phones and when the content is scrolled.
 * - The panel is never taller than the viewport (100dvh minus padding); content scrolls inside it.
 */

const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

// Stack of open modals so only the top one reacts to Escape / Tab and owns the scroll lock.
const openStack: symbol[] = [];
let lockCount = 0;
let savedOverflow = '';

const lockScroll = () => {
  if (lockCount++ === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
};
const unlockScroll = () => {
  if (--lockCount <= 0) {
    lockCount = 0;
    document.body.style.overflow = savedOverflow;
  }
};

const visibleFocusables = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    el => !el.hasAttribute('inert') && el.getAttribute('aria-hidden') !== 'true' && (el.offsetParent !== null || el === document.activeElement)
  );

export interface ModalProps {
  /** Called when the user asks to close (X, Escape, backdrop). */
  onClose: () => void;
  children: React.ReactNode;
  /** id of the element that names the dialog (usually its heading). */
  labelledBy?: string;
  /** Accessible name when there is no visible heading to point at. */
  ariaLabel?: string;
  /** Panel look: background, border, radius, shadow, max width… */
  className?: string;
  /**
   * 'scroll' (default): children are wrapped in a scrolling body that gets `bodyClassName`.
   * 'custom': children are rendered as-is inside a flex column; give the part that should scroll
   *           `flex-1 min-h-0 overflow-y-auto` (header / footer stay put).
   */
  layout?: 'scroll' | 'custom';
  /** Classes for the scrolling body when layout="scroll" (padding, spacing). */
  bodyClassName?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  showCloseButton?: boolean;
  /** Extra classes for the close X (e.g. to line it up with a header). */
  closeButtonClassName?: string;
  /** Element to focus on open; defaults to the first [data-autofocus] element, else the panel. */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
}

export const Modal: React.FC<ModalProps> = ({
  onClose,
  children,
  labelledBy,
  ariaLabel,
  className = 'bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-xl',
  layout = 'scroll',
  bodyClassName = 'p-6',
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = true,
  closeButtonClassName = 'top-3 right-3',
  initialFocusRef
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const idRef = useRef<symbol>(Symbol('modal'));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pointerDownOnBackdrop = useRef(false);

  useEffect(() => {
    const id = idRef.current;
    const opener = document.activeElement as HTMLElement | null;
    openStack.push(id);
    lockScroll();

    const panel = panelRef.current;
    const focusInitial = () => {
      if (!panel) return;
      if (panel.contains(document.activeElement) && document.activeElement !== document.body) return;
      const target = initialFocusRef?.current || panel.querySelector<HTMLElement>('[data-autofocus]') || panel;
      target.focus({ preventScroll: true });
    };
    // after paint so lazily rendered children exist
    const raf = requestAnimationFrame(focusInitial);

    const onKeyDown = (e: KeyboardEvent) => {
      if (openStack[openStack.length - 1] !== id || !panel) return;
      if (e.key === 'Escape') {
        if (!closeOnEscape) return;
        e.stopPropagation();
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = visibleFocusables(panel);
      if (items.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !panel.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    // Pull focus back if it escapes (e.g. a click on something outside that is focusable).
    const onFocusIn = (e: FocusEvent) => {
      if (openStack[openStack.length - 1] !== id || !panel) return;
      if (e.target instanceof Node && !panel.contains(e.target)) panel.focus({ preventScroll: true });
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
      const idx = openStack.lastIndexOf(id);
      if (idx >= 0) openStack.splice(idx, 1);
      unlockScroll();
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
      onMouseDown={e => {
        pointerDownOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={e => {
        if (closeOnBackdrop && pointerDownOnBackdrop.current && e.target === e.currentTarget) onCloseRef.current();
        pointerDownOnBackdrop.current = false;
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : ariaLabel}
        tabIndex={-1}
        className={`relative flex flex-col w-full min-w-0 max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2rem)] overflow-hidden outline-none animate-in zoom-in-95 duration-150 ${className}`}
      >
        {layout === 'scroll' ? (
          <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${bodyClassName}`}>{children}</div>
        ) : (
          children
        )}
        {showCloseButton && (
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            aria-label="Close"
            title="Close"
            className={`absolute z-10 p-1.5 rounded-xl text-slate-500 hover:text-slate-800 bg-white/80 hover:bg-slate-200 backdrop-blur-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${closeButtonClassName}`}
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>
    </div>,
    document.body
  );
};

export default Modal;
