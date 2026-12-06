import React, { useId, useRef } from 'react';

/**
 * Selectable capsule (pill) tabs.
 * - Tabs wrap onto new lines (flex-wrap) instead of scrolling sideways, so nothing is ever cut off.
 * - WAI-ARIA tabs: role="tablist" / role="tab" / aria-selected, roving tabindex,
 *   Arrow keys (Left/Up = previous, Right/Down = next), Home and End move and select.
 * - Visible focus ring for keyboard users.
 * - Optional icon, count badge and colour dot per tab.
 *
 * Pass `idBase` to link tabs to their panels: each tab gets id `${idBase}-tab-${id}` and
 * aria-controls `${idBase}-panel-${id}`; spread `capsuleTabPanelProps(idBase, id)` on the panel.
 */

export interface CapsuleTab<T extends string = string> {
  id: T;
  label: React.ReactNode;
  /** Icon component (e.g. a lucide icon) or a ready element. */
  icon?: React.ElementType | React.ReactElement;
  /** Small count badge after the label. */
  count?: number | string;
  /** Tailwind background class for a small colour dot before the label (e.g. 'bg-rose-500'). */
  dotClassName?: string;
  title?: string;
  disabled?: boolean;
}

export interface CapsuleTabsProps<T extends string = string> {
  tabs: ReadonlyArray<CapsuleTab<T>>;
  value: T;
  onChange: (id: T) => void;
  /** Accessible name of the tab list (used when there is no visible `label`). */
  ariaLabel?: string;
  /** Optional visible label shown before the tabs (e.g. "Priority:"); it names the tab list. */
  label?: React.ReactNode;
  /** Deterministic id prefix to connect tabs with panels (see capsuleTabPanelProps). */
  idBase?: string;
  /** Extra classes for the outer wrapper. */
  className?: string;
}

/** Tab ids can be free text (e.g. category names); keep generated DOM ids valid. */
const safe = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_');

export const capsuleTabPanelProps = (idBase: string, id: string) => ({
  id: `${idBase}-panel-${safe(id)}`,
  role: 'tabpanel' as const,
  'aria-labelledby': `${idBase}-tab-${safe(id)}`
});

const BASE =
  'inline-flex items-center gap-1.5 shrink-0 max-w-full whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] focus-visible:ring-offset-2 ' +
  'disabled:opacity-50 disabled:cursor-not-allowed';
const SELECTED = 'bg-[#101ec5] text-white border-[#101ec5] shadow-xs';
const IDLE = 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50';

export function CapsuleTabs<T extends string = string>({
  tabs,
  value,
  onChange,
  ariaLabel,
  label,
  idBase,
  className = ''
}: CapsuleTabsProps<T>) {
  const autoId = useId();
  const base = idBase ?? `ct${autoId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const labelId = `${base}-label`;
  const refs = useRef(new Map<string, HTMLButtonElement | null>());

  const enabled = tabs.filter(t => !t.disabled);
  // If the current value is not one of the tabs, keep the first tab reachable with Tab.
  const focusableId = tabs.some(t => t.id === value && !t.disabled) ? value : enabled[0]?.id;

  const move = (to: CapsuleTab<T> | undefined) => {
    if (!to) return;
    refs.current.get(to.id)?.focus();
    if (to.id !== value) onChange(to.id);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, id: T) => {
    const i = enabled.findIndex(t => t.id === id);
    if (i < 0 || enabled.length === 0) return;
    let next: CapsuleTab<T> | undefined;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = enabled[(i + 1) % enabled.length];
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = enabled[(i - 1 + enabled.length) % enabled.length];
        break;
      case 'Home':
        next = enabled[0];
        break;
      case 'End':
        next = enabled[enabled.length - 1];
        break;
      default:
        return;
    }
    e.preventDefault();
    move(next);
  };

  const list = (
    <div
      role="tablist"
      aria-label={label ? undefined : ariaLabel}
      aria-labelledby={label ? labelId : undefined}
      aria-orientation="horizontal"
      className={`flex flex-wrap items-center gap-2 min-w-0 ${label ? '' : className}`}
    >
      {tabs.map(t => {
        const selected = t.id === value;
        const Icon = t.icon;
        return (
          <button
            key={t.id}
            ref={el => {
              refs.current.set(t.id, el);
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${safe(t.id)}`}
            aria-selected={selected}
            aria-controls={idBase ? `${idBase}-panel-${safe(t.id)}` : undefined}
            tabIndex={t.id === focusableId ? 0 : -1}
            disabled={t.disabled}
            title={t.title}
            onClick={() => !selected && onChange(t.id)}
            onKeyDown={e => onKeyDown(e, t.id)}
            className={`${BASE} ${selected ? SELECTED : IDLE}`}
          >
            {t.dotClassName && (
              <span aria-hidden="true" className={`w-2 h-2 rounded-full shrink-0 ${t.dotClassName} ${selected ? 'ring-2 ring-white/80' : ''}`} />
            )}
            {Icon &&
              (React.isValidElement(Icon) ? (
                Icon
              ) : (
                <Icon aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              ))}
            <span className="truncate">{t.label}</span>
            {t.count !== undefined && t.count !== null && (
              <span
                className={`inline-flex items-center justify-center min-w-[1.25rem] px-1.5 py-px rounded-full text-[11px] font-bold tabular-nums ${
                  selected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  if (!label) return list;
  return (
    <div className={`flex flex-wrap items-center gap-x-2.5 gap-y-2 min-w-0 ${className}`}>
      <span id={labelId} className="text-xs font-bold text-slate-700 whitespace-nowrap">
        {label}
      </span>
      {list}
    </div>
  );
}
