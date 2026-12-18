import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Without the SDK scale, text-caption conflicts with text colors instead of sizes.
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ['micro', 'label', 'caption'], radius: ['cell', 'control'] },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
