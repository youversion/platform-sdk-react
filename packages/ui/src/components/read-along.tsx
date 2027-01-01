import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useBibleReaderContext } from './bible-reader-context';

export function ReadAlong({
  verses,
  follow,
}: {
  verses?: number[];
  follow: boolean;
}): React.ReactNode {
  const { passageHost } = useBibleReaderContext();
  const marker = useRef<HTMLSpanElement>(null);

  // Only add a keyboard scroll target during Read Along. Otherwise verse taps
  // can give the scrollport focus and change where Notes restores it on close.
  useLayoutEffect(() => {
    const scrollport = passageHost?.closest('main');
    if (!scrollport) return;
    scrollport.tabIndex = 0;
    return () => scrollport.removeAttribute('tabindex');
  }, [passageHost]);

  useLayoutEffect(() => {
    const scrollport = passageHost?.closest('main');
    const bar = marker.current;
    if (!scrollport || !passageHost || !bar || !verses) return;
    // Measure in passage coordinates. Scrolling the text moves the marker with it
    // and never schedules another reveal.
    const measure = (reveal: boolean) => {
      const fragments = verses.flatMap((verse) =>
        Array.from(passageHost.querySelectorAll(`.yv-v[v="${verse}"]`)),
      );
      const rects = fragments
        .flatMap((node) => Array.from(node.getClientRects()))
        .filter((rect) => rect.height);
      if (!rects.length) {
        bar.hidden = true;
        return;
      }
      const top = Math.min(...rects.map((rect) => rect.top));
      const bottom = Math.max(...rects.map((rect) => rect.bottom));
      const offset = top - passageHost.getBoundingClientRect().top;
      bar.hidden = false;
      bar.style.transform = `translateY(${offset}px)`;
      bar.style.height = bottom - top + 'px';
      if (!reveal) return;
      const viewport = scrollport.getBoundingClientRect();
      if (top < viewport.top || bottom > viewport.bottom) {
        scrollport.scrollTop += top - viewport.top;
      }
    };
    measure(follow);
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(passageHost);
    observer.observe(scrollport);
    return () => observer.disconnect();
  }, [passageHost, verses, follow]);
  return passageHost && verses
    ? createPortal(
        <span
          ref={marker}
          aria-hidden="true"
          className="yv:absolute yv:top-0 yv:-start-3 yv:w-1 yv:rounded-full yv:bg-[var(--yv-bible-card-audio-progress)] yv:pointer-events-none yv:motion-safe:transition-[transform,height] yv:motion-safe:duration-200"
        />,
        passageHost,
      )
    : null;
}
