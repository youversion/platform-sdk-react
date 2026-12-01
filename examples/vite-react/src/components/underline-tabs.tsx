import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

export interface UnderlineTab<Id extends string> {
  readonly id: Id;
  readonly label: string;
  /** Link tabs navigate (`aria-current`); tabs without `href` are buttons in a tablist. */
  readonly href?: string;
}

/**
 * Text tabs with a red underline that slides to the selected tab, like the rail indicator.
 * Pair the panel with `tab-panel` (index.css) so the new panel fades in as the underline moves.
 */
export function UnderlineTabs<Id extends string>({
  label,
  tabs,
  value,
  onSelect,
  className = 'gap-6 text-base',
  transitionName,
}: {
  label: string;
  tabs: readonly UnderlineTab<Id>[];
  value: Id;
  onSelect?: (id: Id) => void;
  className?: string;
  /**
   * `view-transition-name` for the underline. Tabs that live on separate pages (Videos and
   * Images) share one name, so a view transition morphs the underline from page to page.
   */
  transitionName?: string;
}) {
  const list = useRef<HTMLDivElement | null>(null);
  // Left edge and width of the selected tab; null until measured on screen. It slides only when
  // the selection changes; first paint, resizes, and late font loads place it without motion.
  const [underline, setUnderline] = useState<{ x: number; width: number; slide: boolean } | null>(
    null,
  );
  const shownValue = useRef<Id | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const selected = list.current?.querySelector<HTMLElement>('[data-selected]');
      // A hidden screen measures 0px; wait until it is shown.
      if (!selected || selected.offsetWidth === 0) return;
      const changed = shownValue.current !== null && shownValue.current !== value;
      shownValue.current = value;
      const x = selected.offsetLeft;
      const width = selected.offsetWidth;
      // A repeat measurement at the same spot (such as the observer's first callback) keeps a
      // slide that is under way; only a real move without a new selection lands without motion.
      setUnderline((previous) => ({
        x,
        width,
        slide:
          changed || (previous?.slide === true && previous.x === x && previous.width === width),
      }));
    };
    measure();
    // A hidden screen measures 0px; observing the list re-measures once it is shown again,
    // and on any resize, even one that happened while this screen was hidden.
    const observer = new ResizeObserver(measure);
    if (list.current) observer.observe(list.current);
    return () => observer.disconnect();
  }, [value]);

  const links = tabs.some((tab) => tab.href !== undefined);
  return (
    <div
      ref={list}
      role={links ? 'navigation' : 'tablist'}
      aria-label={label}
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
          style={underlineStyle(underline, transitionName)}
          className={`tab-underline pointer-events-none absolute left-0 bottom-0 h-0.5 w-px origin-left bg-[#ff3d4d] ${underline.slide ? 'slide' : ''}`}
        />
      )}
    </div>
  );
}

function underlineStyle(
  { x, width }: { x: number; width: number },
  transitionName: string | undefined,
): CSSProperties & Record<'--underline-x' | '--underline-width', string> {
  return {
    '--underline-x': `${x}px`,
    '--underline-width': `${width}`,
    viewTransitionName: transitionName,
  };
}
