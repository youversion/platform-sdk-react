import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

export interface UnderlineTab<Id extends string> {
  readonly id: Id;
  readonly label: string;
  /** Link tabs navigate (`aria-current`); tabs without `href` are buttons in a tablist. */
  readonly href?: string;
}

/**
 * Text tabs with a red underline that slides to the selected tab, like the rail indicator.
 * Pair the panel with `tab-panel` (index.css) so the new panel fades in as the underline moves,
 * or pass `continueFrom` when each panel renders its own copy of the tabs.
 */
export function UnderlineTabs<Id extends string>({
  label,
  tabs,
  value,
  onSelect,
  className = 'gap-6 text-base',
  continueFrom,
  panelId,
}: {
  label: string;
  tabs: readonly UnderlineTab<Id>[];
  value: Id;
  onSelect?: (id: Id) => void;
  className?: string;
  /**
   * Key shared by tab bars that render the same tabs on different screens (Videos and Images).
   * When one is shown, its underline starts where the other's was and slides to its own tab.
   */
  continueFrom?: string;
  /** ID of the `tabpanel` showing the selected tab (button tabs only). */
  panelId?: string;
}) {
  const list = useRef<HTMLDivElement | null>(null);
  // The bar sits inside the selected tab, so CSS keeps it under the text through resizes and
  // font loads. When the selection changes, or a twin tab bar is just shown, it slides from
  // where the underline last was (FLIP). First paint and resizes place it without motion.
  const last = useRef<Spot | null>(null);
  const shownValue = useRef<Id | null>(null);
  const hidden = useRef(true);
  useLayoutEffect(() => {
    const place = () => {
      const tab = list.current?.querySelector<HTMLElement>('[data-selected]');
      const bar = tab?.querySelector<HTMLElement>('.tab-underline');
      // A hidden screen measures 0px; remember it, and slide in from the twin once shown.
      if (!tab || !bar || tab.offsetWidth === 0) {
        hidden.current = true;
        return;
      }
      const to = { x: tab.offsetLeft, width: tab.offsetWidth };
      const changed = shownValue.current !== null && shownValue.current !== value;
      const from = changed
        ? last.current
        : hidden.current && continueFrom !== undefined
          ? lastSpot.get(continueFrom)
          : undefined;
      last.current = to;
      shownValue.current = value;
      hidden.current = false;
      if (continueFrom !== undefined) lastSpot.set(continueFrom, to);
      if (!from || (from.x === to.x && from.width === to.width)) return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      bar.animate(
        [
          { transform: `translateX(${from.x - to.x}px) scaleX(${from.width / to.width})` },
          { transform: 'none' },
        ],
        { duration: 260, easing: 'cubic-bezier(0.77, 0, 0.175, 1)' },
      );
    };
    place();
    // Re-place when a hidden screen is shown again; the observer runs after layout and before
    // paint, so the slide starts on the first frame.
    const observer = new ResizeObserver(place);
    if (list.current) observer.observe(list.current);
    return () => observer.disconnect();
  }, [value, continueFrom]);

  const links = tabs.some((tab) => tab.href !== undefined);
  // Button tabs follow the ARIA tabs pattern: one Tab stop, and the arrow keys, Home, and End
  // select and focus a neighboring tab.
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (links) return;
    const index = tabs.findIndex((tab) => tab.id === value);
    const forward = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
    const target =
      event.key === 'ArrowRight'
        ? index + forward
        : event.key === 'ArrowLeft'
          ? index - forward
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : null;
    if (target === null) return;
    event.preventDefault();
    const next = tabs[(target + tabs.length) % tabs.length];
    if (!next) return;
    onSelect?.(next.id);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[tabs.indexOf(next)]?.focus();
  }
  return (
    <div
      ref={list}
      role={links ? 'navigation' : 'tablist'}
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn('relative flex pb-1', className)}
    >
      {tabs.map((tab) => {
        const selected = tab.id === value;
        // The hidden ::after copy of the label in semibold keeps every tab at its selected
        // width, so selecting one doesn't widen it and push the tabs after it.
        const common = {
          'data-selected': selected ? '' : undefined,
          'data-label': tab.label,
          className: `relative pb-0.5 hover:text-foreground after:invisible after:block after:h-0 after:overflow-hidden after:font-semibold after:content-[attr(data-label)_/_''] ${selected ? 'font-semibold' : 'text-foreground/80'}`,
        };
        // Spans the tab's own width; -bottom-1 puts it on the list's bottom edge, under pb-1.
        const bar = selected ? (
          <span
            aria-hidden="true"
            className="tab-underline pointer-events-none absolute inset-x-0 -bottom-1 h-0.5 origin-left bg-[#ff3d4d]"
          />
        ) : null;
        return tab.href !== undefined ? (
          <a
            key={tab.id}
            href={tab.href}
            aria-current={selected ? 'page' : undefined}
            onClick={() => onSelect?.(tab.id)}
            {...common}
          >
            {tab.label}
            {bar}
          </a>
        ) : (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={selected ? panelId : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect?.(tab.id)}
            {...common}
          >
            {tab.label}
            {bar}
          </button>
        );
      })}
    </div>
  );
}

interface Spot {
  readonly x: number;
  readonly width: number;
}

/** Last underline spot of each `continueFrom` key, so a twin tab bar can slide on from it. */
const lastSpot = new Map<string, Spot>();
