import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';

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
  // Left edge and width of the selected tab; null until measured on screen. It slides only when
  // the selection changes or it continues from a twin tab bar; first paint, resizes, and late
  // font loads place it without motion.
  const [underline, setUnderline] = useState<Underline | null>(null);
  const shownValue = useRef<Id | null>(null);
  const hidden = useRef(true);
  // Target of a slide-in from a twin tab bar that is about to start.
  const slideTarget = useRef<{ x: number; width: number } | null>(null);
  useLayoutEffect(() => {
    let frame = 0;
    const measure = (update: (apply: () => void) => void) => {
      const selected = list.current?.querySelector<HTMLElement>('[data-selected]');
      // A hidden screen measures 0px; remember it, and wait until it is shown again.
      if (!selected || selected.offsetWidth === 0) {
        hidden.current = true;
        return;
      }
      const changed = shownValue.current !== null && shownValue.current !== value;
      shownValue.current = value;
      const x = selected.offsetLeft;
      const width = selected.getBoundingClientRect().width;
      const shown = hidden.current;
      hidden.current = false;
      const twin = continueFrom === undefined ? undefined : lastUnderline.get(continueFrom);
      if (continueFrom !== undefined) lastUnderline.set(continueFrom, { x, width });
      if (shown && twin && (twin.x !== x || twin.width !== width)) {
        // Just shown: paint at the twin's spot, then slide from there on the next frame.
        slideTarget.current = { x, width };
        update(() => setUnderline({ ...twin, slide: false }));
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => {
            slideTarget.current = null;
            setUnderline({ x, width, slide: true });
          });
        });
        return;
      }
      // The same spot as a slide-in about to start (the observer's first callback): leave it.
      const pending = slideTarget.current;
      if (pending && pending.x === x && pending.width === width) return;
      // A repeat measurement at the same spot keeps a slide that is under way; only a real move
      // without a new selection lands without motion.
      update(() =>
        setUnderline((previous) => ({
          x,
          width,
          slide:
            changed || (previous?.slide === true && previous.x === x && previous.width === width),
        })),
      );
    };
    measure((apply) => apply());
    // A hidden screen measures 0px; observing the list re-measures once it is shown again,
    // and on any resize, even one that happened while this screen was hidden. The observer runs
    // after layout and before paint, so its update renders at once rather than a frame late.
    const observer = new ResizeObserver(() => measure(flushSync));
    if (list.current) observer.observe(list.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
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
      className={`relative flex pb-1 ${className}`}
    >
      {tabs.map((tab) => {
        const selected = tab.id === value;
        const common = {
          'data-selected': selected ? '' : undefined,
          className: `pb-0.5 hover:text-foreground ${selected ? 'font-semibold' : 'text-foreground/80'}`,
        };
        return tab.href !== undefined ? (
          <a
            key={tab.id}
            href={tab.href}
            aria-current={selected ? 'page' : undefined}
            onClick={() => onSelect?.(tab.id)}
            {...common}
          >
            {tab.label}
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
          </button>
        );
      })}
      {underline === null ? null : (
        <span
          aria-hidden="true"
          style={underlineStyle(underline)}
          className={`tab-underline pointer-events-none absolute bottom-0 left-0 h-0.5 w-[100px] origin-left bg-[#ff3d4d] ${underline.slide ? 'slide' : ''}`}
        />
      )}
    </div>
  );
}

interface Underline {
  readonly x: number;
  readonly width: number;
  readonly slide: boolean;
}

/** Last underline spot of each `continueFrom` key, so a twin tab bar can slide on from it. */
const lastUnderline = new Map<string, { x: number; width: number }>();

/**
 * A 100px bar scaled to the tab's width. Scaling a 1px bar instead lets browsers round that 1px
 * to whole device pixels first (Safari, zoomed pages), which made the line overshoot the text.
 */
function underlineStyle({
  x,
  width,
}: Underline): CSSProperties & Record<'--underline-x' | '--underline-scale', string> {
  return { '--underline-x': `${x}px`, '--underline-scale': `${width / 100}` };
}
