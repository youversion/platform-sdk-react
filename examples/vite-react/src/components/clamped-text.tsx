import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Long text clamped to four lines, with Show more when it overflows. The text expands and
 * collapses in place without animating its height, since motion here sticks to transform and
 * opacity.
 */
export function ClampedText({ text, className = '' }: { text: string; className?: string }) {
  const paragraph = useRef<HTMLParagraphElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const element = paragraph.current;
      if (element && !expanded) setOverflows(element.scrollHeight > element.clientHeight + 1);
    };
    measure();
    // Also re-measures when a hidden pane it loaded in is shown, since it measured 0 there.
    const observer = new ResizeObserver(measure);
    if (paragraph.current) observer.observe(paragraph.current);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <div className="flex flex-col items-start gap-1">
      <p ref={paragraph} className={cn(!expanded && 'line-clamp-4', className)}>
        {text}
      </p>
      {overflows || expanded ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="rounded text-sm font-bold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}
