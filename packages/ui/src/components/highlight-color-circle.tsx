import { cn } from '@/lib/utils';
import type { ReactElement } from 'react';
import { highlightFillColorMix } from '@/lib/highlight-colors';
import { CheckIcon } from './icons/check';
import { isDarkHighlightHex } from './verse';

type HighlightColorCircleProps = {
  color: string;
  selected: boolean | 'mixed';
  toggle?: boolean;
  label: string;
  onClick: () => void;
  theme: 'light' | 'dark';
  size?: 'default' | 'large';
};

export function HighlightColorCircle({
  color,
  selected,
  toggle = false,
  label,
  onClick,
  theme,
  size = 'default',
}: HighlightColorCircleProps): ReactElement {
  const isDark = theme === 'dark';
  // Palette fills mix against the card surface; dark fills need a white
  // checkmark, while light fills use the palette's contrast-aware checkmark.
  const backgroundColor = highlightFillColorMix(color, 'card') ?? undefined;
  // Keep the swatch outline when the standalone popover shares the host document.
  const border = '1px solid color-mix(in oklab, var(--yv-card-foreground) 20%, transparent)';
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        size === 'large' ? 'yv:size-9' : 'yv:size-8',
        'yv:shrink-0 yv:rounded-full yv:flex yv:items-center yv:justify-center',
        'yv:motion-safe:transition-transform yv:motion-safe:hover:scale-110',
        'yv:focus-visible:outline-none yv:focus-visible:ring-2 yv:focus-visible:ring-ring yv:focus-visible:ring-offset-2',
      )}
      style={{ backgroundColor, border }}
      aria-label={label}
      aria-pressed={toggle ? selected : undefined}
    >
      {selected && (
        <CheckIcon
          className={cn(
            'yv:size-6',
            isDark || isDarkHighlightHex(color) ? 'yv:text-white' : 'yv:text-(--yv-gray-50)',
          )}
        />
      )}
    </button>
  );
}
