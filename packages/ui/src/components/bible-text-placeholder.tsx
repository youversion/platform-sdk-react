import type { CSSProperties, ReactElement } from 'react';
import { readerFontStack, type FontFamily } from '@/lib/verse-html-utils';
import { YvReaderStyles } from '@/lib/yv-styles-reader';
import { LoaderIcon } from './icons/loader';

// Invisible stand-in for a typical verse: about 100 characters, the median Verse
// of the Day length. It wraps at the card's real width in the passage's own
// font, size, and line height, so the loading state is as tall as a typical
// loaded passage at every width.
const TYPICAL_VERSE_TEXT = Array.from({ length: 20 }, () => 'xxxx').join(' ');

type PlaceholderStyle = CSSProperties & {
  '--yv-reader-font-family': string;
  '--yv-reader-font-size': string;
};

/**
 * Loading state for a card's passage that reserves the space of a typical verse,
 * with the spinner centered over it, so the card does not grow when the passage
 * arrives.
 */
export function BibleTextPlaceholder({
  fontFamily,
  fontSize,
  label,
}: {
  fontFamily: FontFamily;
  fontSize: number;
  label: string;
}): ReactElement {
  const style: PlaceholderStyle = {
    '--yv-reader-font-family': readerFontStack(fontFamily),
    '--yv-reader-font-size': `${fontSize}px`,
  };
  return (
    <div role="status" aria-label={label} className="yv:grid">
      <YvReaderStyles />
      <div aria-hidden="true" className="yv:invisible yv:[grid-area:1/1]">
        <section data-slot="yv-bible-renderer" style={style}>
          {/* A `.p` paragraph like the loaded passage, so it gets the same indent and bottom margin. */}
          <div className="p">{TYPICAL_VERSE_TEXT}</div>
        </section>
      </div>
      <LoaderIcon
        className="yv:size-4 yv:animate-spin yv:text-muted-foreground yv:place-self-center yv:[grid-area:1/1]"
        aria-hidden="true"
      />
    </div>
  );
}
