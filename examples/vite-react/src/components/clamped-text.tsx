import { useLayoutEffect, useRef, useState } from 'react';

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
const DURATION_MS = 260;

/**
 * Long text clamped to four lines, with Show more when it overflows. The paragraph's height
 * animates between the clamped and full heights in both directions; collapsing re-applies the
 * clamp only once the paragraph has shrunk, so the ellipsis doesn't appear mid-animation.
 */
export function ClampedText({ text, className = '' }: { text: string; className?: string }) {
  const paragraph = useRef<HTMLParagraphElement | null>(null);
  const animation = useRef<Animation | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(true);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const element = paragraph.current;
      if (element && clamped) setOverflows(element.scrollHeight > element.clientHeight + 1);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [text, clamped]);

  function toggle() {
    const element = paragraph.current;
    const next = !expanded;
    setExpanded(next);
    if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setClamped(!next);
      return;
    }
    // Start from the height on screen now, even mid-animation, so a quick second tap reverses.
    const from = element.getBoundingClientRect().height;
    animation.current?.cancel();
    // Measure the full and clamped heights, then put the class back the way React rendered it.
    element.classList.remove('line-clamp-4');
    const full = element.scrollHeight;
    element.classList.add('line-clamp-4');
    const short = element.clientHeight;
    element.classList.toggle('line-clamp-4', clamped);
    if (next) {
      setClamped(false);
      run(element, from, full, () => undefined);
    } else {
      run(element, from, short, () => setClamped(true));
    }
  }

  function run(element: HTMLElement, from: number, to: number, done: () => void) {
    const motion = element.animate(
      [
        { height: `${from}px`, overflow: 'hidden' },
        { height: `${to}px`, overflow: 'hidden' },
      ],
      { duration: DURATION_MS, easing: EASE },
    );
    animation.current = motion;
    motion.onfinish = () => {
      animation.current = null;
      done();
    };
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <p ref={paragraph} className={`${clamped ? 'line-clamp-4' : ''} ${className}`}>
        {text}
      </p>
      {overflows || expanded ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={toggle}
          className="rounded text-sm font-bold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}
