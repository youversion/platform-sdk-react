export const INTER_FONT = '"Inter", sans-serif' as const;
export const UNTITLED_SERIF_FONT = '"Untitled Serif", "Source Serif 4", serif' as const;
/** @deprecated retained for the localStorage migration; not offered in the picker */
export const SOURCE_SERIF_FONT = '"Source Serif 4", serif' as const;
export type FontFamily =
  | typeof INTER_FONT
  | typeof UNTITLED_SERIF_FONT
  | typeof SOURCE_SERIF_FONT
  | (string & {});

// Readers persist the picker values above, so they stay unchanged. Rendering
// swaps in these stacks, which add the metric-matched fallbacks that
// `yv-fonts.tsx` declares, so the web font swap does not shift the text.
export function readerFontStack(fontFamily: FontFamily): string {
  switch (fontFamily) {
    case INTER_FONT:
      return '"Inter", "YV Inter Fallback", sans-serif';
    case UNTITLED_SERIF_FONT:
      return '"Untitled Serif", "YV Untitled Serif Fallback", "Source Serif 4", serif';
    default:
      return fontFamily;
  }
}

/** Only call on a detached document or a copy of the live verse. */
export function stripVerseAnnotations(root: Element): void {
  root.querySelectorAll('.yv-h, .yv-vlbl, .va, [data-verse-footnote]').forEach((el) => el.remove());
}
