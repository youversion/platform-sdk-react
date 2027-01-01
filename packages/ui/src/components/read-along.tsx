import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useBibleReaderContext } from './bible-reader-context';

export function ReadAlong({ verses }: { verses?: number[] }): React.ReactNode {
  const { drawerHost, passageHost } = useBibleReaderContext();
  const marker = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const scrollport = passageHost?.closest('main');
    if (!drawerHost || !scrollport || !passageHost) return;
    // Measure in passage coordinates. Scrolling the text moves the marker with it
    // and never schedules another reveal.
    function measure() {
      if (!scrollport || !drawerHost || !passageHost) return;
      const drawerHeight = drawerHost.offsetHeight;
      scrollport.style.setProperty('--yv-drawer-height', drawerHeight + 'px');
      const bar = marker.current;
      if (!bar || !verses) return;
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
      const viewport = scrollport.getBoundingClientRect();
      if (top < viewport.top || bottom > viewport.bottom - drawerHeight) {
        scrollport.scrollTop += top - viewport.top;
      }
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(passageHost);
    observer.observe(drawerHost);
    observer.observe(scrollport);
    return () => {
      observer.disconnect();
      scrollport.style.removeProperty('--yv-drawer-height');
    };
  }, [drawerHost, passageHost, verses]);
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
