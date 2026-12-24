import { useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

export interface Segment<Value extends string> {
  readonly value: Value;
  readonly label: string;
}

/**
 * A pill of equal-width options with a thumb that slides to the selected one. A radio group:
 * arrow keys, Home, and End move the selection.
 */
export function SegmentedControl<Value extends string>({
  'aria-label': label,
  items,
  value,
  onValueChange,
  className = '',
}: {
  'aria-label': string;
  items: readonly Segment<Value>[];
  value: Value;
  onValueChange: (value: Value) => void;
  className?: string;
}) {
  const group = useRef<HTMLDivElement | null>(null);
  const index = Math.max(
    0,
    items.findIndex((item) => item.value === value),
  );

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = items.length - 1;
    const step = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
    const next =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? index + (event.key === 'ArrowDown' ? 1 : step)
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? index - (event.key === 'ArrowUp' ? 1 : step)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    const wrapped = (next + items.length) % items.length;
    const item = items[wrapped];
    if (!item) return;
    onValueChange(item.value);
    group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[wrapped]?.focus();
  }

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      className={cn(
        'relative inline-grid h-9 rounded-full bg-muted p-1 text-caption font-semibold sm:text-sm',
        className,
      )}
    >
      <span
        aria-hidden="true"
        style={thumbStyle(index, items.length)}
        className="segment-thumb pointer-events-none absolute inset-y-1 start-1 rounded-full bg-background shadow-xs"
      />
      {items.map((item) => {
        const checked = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onValueChange(item.value)}
            className={cn(
              'relative truncate rounded-full px-2 focus-visible:outline-2 focus-visible:outline-ring',
              checked ? 'font-bold' : 'text-foreground/80 hover:text-foreground',
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

/** The thumb is one column wide and steps a whole column per option (see `.segment-thumb`). */
function thumbStyle(index: number, count: number): CSSProperties & Record<'--segment', number> {
  return { width: `calc((100% - 0.5rem) / ${count})`, '--segment': index };
}
