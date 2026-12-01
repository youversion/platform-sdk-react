import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Layers } from 'lucide-react';
import type { VerseImage } from '@youversion/platform-react-ui';

/** Resting pose for each depth: the top card is flat, the next two fan out behind it. */
const poses = [
  'rotate(0deg) scale(1)',
  'translateX(-4%) rotate(-5deg) scale(0.96)',
  'translateX(4%) translateY(2%) rotate(6deg) scale(0.93)',
];
const SWIPE_DISTANCE = 100;
const SWIPE_VELOCITY = 0.11;
/** Matches the `.stack-card` transform duration in index.css. */
const FLIGHT_MS = 240;

function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * A deck of verse images, each sized to its own proportions (square art and 9:16 wallpapers).
 * Release a dragged card and it slides straight behind the others; Next image lifts the top
 * card out to the left, then to the right on the next press, and tucks it behind.
 */
export function ImageStack({ images, alt }: { images: readonly VerseImage[]; alt: string }) {
  const [order, setOrder] = useState(() => images.map((image) => image.id));
  const [leaving, setLeaving] = useState<{ id: string; direction: 1 | -1 } | null>(null);
  const drag = useRef<{ x: number; time: number; dx: number; pointer: number } | null>(null);
  const topCard = useRef<HTMLDivElement | null>(null);
  // Next image sends the top card out to alternating sides: left, then right, then left again.
  const nextSide = useRef<1 | -1>(-1);
  const byId = new Map(images.map((image) => [image.id, image]));
  const topId = order[0];
  const reduce = reducedMotion();

  function cycle(direction: 1 | -1) {
    if (leaving || order.length < 2 || topId === undefined) return;
    setLeaving({ id: topId, direction });
    window.setTimeout(() => {
      setOrder(([first, ...rest]) => (first === undefined ? rest : [...rest, first]));
      setLeaving(null);
    }, FLIGHT_MS);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (leaving || drag.current || order.length < 2 || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, time: Date.now(), dx: 0, pointer: event.pointerId };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    const card = topCard.current;
    if (!state || state.pointer !== event.pointerId || !card) return;
    state.dx = event.clientX - state.x;
    // Move the dragged card directly instead of rendering React on every pointer move.
    card.style.transition = 'none';
    card.style.transform = `translateX(${state.dx}px) rotate(${state.dx / 24}deg)`;
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (!state || state.pointer !== event.pointerId) return;
    drag.current = null;
    const card = topCard.current;
    const velocity = Math.abs(state.dx) / Math.max(1, Date.now() - state.time);
    const swiped = Math.abs(state.dx) >= SWIPE_DISTANCE || velocity > SWIPE_VELOCITY;
    if (!card) return;
    card.style.transition = '';
    if (!swiped) {
      card.style.transform = '';
      return;
    }
    // Keep the card where it was let go; the reorder drops it to the back, and React's new
    // pose transitions it from there into its place behind the stack.
    setOrder(([first, ...rest]) => (first === undefined ? rest : [...rest, first]));
  }

  return (
    <div className="relative size-full">
      <div
        className="absolute inset-0 touch-pan-y select-none [container-type:size]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {order.map((id, depth) => {
          const image = byId.get(id);
          if (!image) return null;
          const isLeaving = leaving?.id === id;
          // The top card keeps its image's proportions. Cards behind it take the same frame,
          // cropped, so their tilted edges always show around it, even a tall wallpaper behind a
          // square card.
          const framed = depth === 0 || isLeaving ? image : (byId.get(topId ?? '') ?? image);
          const ratio = framed.width && framed.height ? framed.width / framed.height : 1;
          const style: CSSProperties = {
            width: `min(100cqw, calc(100cqh * ${ratio}))`,
            height: `min(100cqh, calc(100cqw / ${ratio}))`,
            zIndex: isLeaving ? order.length + 1 : order.length - depth,
            opacity: depth < poses.length && !(isLeaving && reduce) ? 1 : 0,
            transform:
              isLeaving && !reduce
                ? `translateX(${leaving.direction * 110}%) rotate(${leaving.direction * 10}deg)`
                : (poses[depth] ?? poses[poses.length - 1]),
          };
          return (
            <div
              key={id}
              ref={depth === 0 ? topCard : undefined}
              aria-hidden={depth === 0 ? undefined : true}
              style={style}
              className={`stack-card absolute inset-0 m-auto ${order.length > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
            >
              <img
                src={withSize(image.image_url)}
                alt={depth === 0 ? alt : ''}
                draggable={false}
                className="size-full rounded-[1.25rem] border border-black/15 bg-muted object-cover shadow-sm"
              />
            </div>
          );
        })}
      </div>
      {order.length > 1 ? (
        <div className="absolute inset-x-0 top-full mt-3 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (leaving) return;
              cycle(nextSide.current);
              nextSide.current = nextSide.current === 1 ? -1 : 1;
            }}
            className="flex h-10 items-center gap-2 rounded-full border bg-background px-4 text-sm font-bold hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Layers className="size-4" aria-hidden="true" />
            Next image
          </button>
          <span className="text-[13px] text-muted-foreground" aria-live="polite">
            Image {images.findIndex((image) => image.id === topId) + 1} of {images.length}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function withSize(imageUrl: string): string {
  const url = new URL(imageUrl);
  url.searchParams.set('size', 'full');
  return url.toString();
}
