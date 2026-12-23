import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { Modal } from '../ui/Modal';

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */
const BTN_BASE =
  'inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed';

const BTN_VARIANTS = {
  primary: 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs',
  secondary: 'bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 shadow-xs',
  pressed: 'bg-blue-50 border border-blue-300 text-blue-800 shadow-xs',
  ghost: 'text-slate-600 hover:bg-slate-100',
  danger: 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs',
  dangerGhost: 'bg-white border border-slate-300 text-slate-600 hover:text-rose-700 hover:border-rose-300 hover:bg-rose-50 shadow-xs'
} as const;

export type ButtonVariant = keyof typeof BTN_VARIANTS;

const BTN_SIZES = { md: 'h-9 px-3.5', sm: 'h-8 px-2.5', icon: 'h-9 w-9', iconSm: 'h-8 w-8' } as const;

/** Class string for a button: md is 36px high, sm 32px; icon and iconSm are square. */
export const btn = (variant: ButtonVariant = 'secondary', size: keyof typeof BTN_SIZES = 'md') => `${BTN_BASE} ${BTN_VARIANTS[variant]} ${BTN_SIZES[size]}`;

/* ------------------------------------------------------------------ */
/* Status badge                                                        */
/* ------------------------------------------------------------------ */
export type BadgeTone = 'brand' | 'info' | 'warn' | 'muted';

const BADGE_TONES: Record<BadgeTone, string> = {
  brand: 'bg-blue-600 text-white',
  info: 'bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200',
  warn: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200',
  muted: 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200'
};

export const Badge: React.FC<{ tone: BadgeTone; title?: string; children: React.ReactNode }> = ({ tone, title, children }) => (
  <span title={title} className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold leading-4 whitespace-nowrap shrink-0 ${BADGE_TONES[tone]}`}>
    {children}
  </span>
);

/* ------------------------------------------------------------------ */
/* Callout                                                             */
/* ------------------------------------------------------------------ */
type CalloutTone = 'info' | 'warn' | 'error' | 'success';

const CALLOUT: Record<CalloutTone, { box: string; icon: React.ElementType; iconCls: string }> = {
  info: { box: 'bg-blue-50 border-blue-200 text-blue-950', icon: Info, iconCls: 'text-blue-600' },
  warn: { box: 'bg-amber-50 border-amber-200 text-amber-950', icon: AlertCircle, iconCls: 'text-amber-600' },
  error: { box: 'bg-rose-50 border-rose-200 text-rose-900', icon: AlertCircle, iconCls: 'text-rose-600' },
  success: { box: 'bg-emerald-50 border-emerald-200 text-emerald-950', icon: CheckCircle2, iconCls: 'text-emerald-600' }
};

/** Message box with an optional title, actions and a dismiss button. */
export const Callout: React.FC<{
  tone: CalloutTone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
  role?: 'status' | 'alert';
}> = ({ tone, title, children, actions, onDismiss, className = '', role }) => {
  const t = CALLOUT[tone];
  const Icon = t.icon;
  return (
    <div role={role} className={`flex items-start gap-2.5 p-3 border rounded-2xl text-xs leading-relaxed min-w-0 ${t.box} ${className}`}>
      <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${t.iconCls}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <div className="font-bold">{title}</div>}
        {children && <div className="break-words">{children}</div>}
        {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="p-1 -m-1 rounded-lg hover:bg-black/5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          aria-label="Dismiss"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Dropdown menu                                                       */
/* ------------------------------------------------------------------ */
export type MenuEntry =
  | {
      key: string;
      label: string;
      hint?: string;
      icon?: React.ElementType;
      badge?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { key: string; heading: string };

/**
 * Button with a pop-up menu (WAI-ARIA menu button).
 * Opens on click, Enter, Space or ArrowDown; Arrow keys, Home and End move between items; Escape and Tab close it
 * (Escape returns focus to the button); a click outside closes it.
 */
export const DropdownMenu: React.FC<{
  /** Accessible name of the menu (and the button when it has no visible text). */
  label: string;
  /** Button content (icon and text). */
  trigger: React.ReactNode;
  triggerClassName: string;
  entries: MenuEntry[];
  align?: 'left' | 'right';
  footer?: React.ReactNode;
  menuClassName?: string;
  triggerTitle?: string;
  /** The trigger shows only an icon: `label` becomes its accessible name. */
  iconOnly?: boolean;
}> = ({ label, trigger, triggerClassName, entries, align = 'right', footer, menuClassName = 'w-64', triggerTitle, iconOnly }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();

  const [shift, setShift] = useState(0);
  const [up, setUp] = useState(false);

  // Keep the menu inside the viewport on narrow screens, and open it upwards when there is no room below.
  useLayoutEffect(() => {
    if (!open || !menuRef.current) return setShift(0), setUp(false);
    const r = menuRef.current.getBoundingClientRect();
    const btn = btnRef.current?.getBoundingClientRect();
    setUp(!!btn && btn.bottom + r.height + 14 > window.innerHeight && btn.top - r.height > 80);
    const left = r.left - shift;
    const right = r.right - shift;
    setShift(left < 8 ? 8 - left : right > window.innerWidth - 8 ? window.innerWidth - 8 - right : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const items = (): HTMLButtonElement[] => (menuRef.current ? [...menuRef.current.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])')] : []);

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => items()[0]?.focus());
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    // Escape closes the menu even before focus has moved into it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      btnRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  };

  const onMenuKey = (e: React.KeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => list[(n + list.length) % list.length]?.focus();
    switch (e.key) {
      case 'ArrowDown':
        go(i + 1);
        break;
      case 'ArrowUp':
        go(i - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(list.length - 1);
        break;
      case 'Escape':
        e.stopPropagation();
        close();
        break;
      case 'Tab':
        close(false);
        return;
      default:
        return;
    }
    e.preventDefault();
  };

  return (
    <div className="relative shrink-0" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        aria-label={iconOnly ? label : undefined}
        title={triggerTitle}
        onClick={() => setOpen(v => !v)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={menuRef}
          id={`${id}-menu`}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKey}
          style={shift ? { transform: `translateX(${shift}px)` } : undefined}
          className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} ${up ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} z-40 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 ${menuClassName}`}
        >
          {entries.map(en =>
            'heading' in en ? (
              <div key={en.key} role="presentation" className="px-2.5 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 first:pt-1">
                {en.heading}
              </div>
            ) : (
              <button
                key={en.key}
                type="button"
                role="menuitem"
                tabIndex={-1}
                disabled={en.disabled}
                data-menu-item={en.key}
                onClick={() => {
                  close();
                  en.onSelect();
                }}
                className={`w-full text-left flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-xs focus:outline-none focus-visible:bg-slate-100 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed ${
                  en.danger ? 'text-rose-700' : 'text-slate-800'
                }`}
              >
                {en.icon && <en.icon className={`w-4 h-4 mt-px shrink-0 ${en.danger ? 'text-rose-600' : 'text-blue-600'}`} aria-hidden="true" />}
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{en.label}</span>
                  {en.hint && <span className="block text-[11px] text-slate-500">{en.hint}</span>}
                </span>
                {en.badge && (
                  <span className="text-[10px] font-bold uppercase text-emerald-700 bg-emerald-50 rounded-full px-1.5 py-0.5 whitespace-nowrap shrink-0">{en.badge}</span>
                )}
              </button>
            )
          )}
          {footer && <div className="px-2.5 pt-2 pb-1 mt-1 border-t border-slate-100 text-[11px] text-slate-500">{footer}</div>}
        </div>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Media query                                                         */
/* ------------------------------------------------------------------ */
/** True while the media query matches (e.g. '(min-width: 1024px)' for Tailwind's lg). */
export const useMediaQuery = (query: string): boolean => {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches;
  const [match, setMatch] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  return match;
};

/* ------------------------------------------------------------------ */
/* Popover dismissal                                                   */
/* ------------------------------------------------------------------ */
/** While `open`, Escape and a pointer press outside `ref` call `onClose` (Escape also returns focus to `returnFocus`). */
export const useDismiss = (
  open: boolean,
  ref: React.RefObject<HTMLElement | null>,
  onClose: () => void,
  returnFocus?: React.RefObject<HTMLElement | null>
) => {
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      cb.current();
      returnFocus?.current?.focus();
    };
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !returnFocus?.current?.contains(e.target as Node)) cb.current();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open, ref, returnFocus]);
};

/* ------------------------------------------------------------------ */
/* Confirmation dialog                                                 */
/* ------------------------------------------------------------------ */
/** Small modal asking the user to confirm an action. Cancel has the initial focus. */
export const ConfirmDialog: React.FC<{
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  icon?: React.ElementType;
  onConfirm: () => void;
  onClose: () => void;
}> = ({ title, children, confirmLabel, cancelLabel = 'Cancel', danger, icon: Icon = AlertCircle, onConfirm, onClose }) => {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <Modal onClose={onClose} labelledBy={`cd-${id}`} className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md" bodyClassName="p-5 sm:p-6 space-y-4">
      <div className="flex items-start gap-3 pr-8">
        <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${danger ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-600'}`}>
          <Icon className="w-5 h-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 id={`cd-${id}`} className="text-base font-bold text-slate-900">
            {title}
          </h2>
          <div className="text-xs text-slate-600 mt-1 break-words">{children}</div>
        </div>
      </div>
      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
        <button type="button" onClick={onClose} className={btn('secondary')} data-autofocus>
          {cancelLabel}
        </button>
        <button type="button" onClick={onConfirm} className={btn(danger ? 'danger' : 'primary')}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
};
