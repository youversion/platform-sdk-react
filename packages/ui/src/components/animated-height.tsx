import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

export function AnimatedHeight({ children }: { children: ReactNode }): React.ReactElement {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | 'auto'>('auto');

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el || !('ResizeObserver' in globalThis)) {
      setHeight('auto');
      return;
    }

    setHeight(el.offsetHeight);

    const observer = new ResizeObserver(() => {
      if (el) {
        setHeight(el.offsetHeight);
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className="yv:overflow-x-visible yv:overflow-y-clip yv:transition-[height] yv:duration-200 yv:ease-[cubic-bezier(0.23,1,0.32,1)] yv:motion-reduce:transition-none"
      style={{ height }}
    >
      <div ref={innerRef} className="yv:flow-root">
        {children}
      </div>
    </div>
  );
}
