import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { cn } from '@/lib/utils';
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
/** A fast flick still has to travel this far, so a tremor during a tap doesn't swipe. */
const FLICK_DISTANCE = 24;
/** Each step of sending a card to the back; matches the `.stack-card` transition in index.css. */
const STEP_MS = 240;

function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Moves the first card to the back. */
const toBack = ([first, ...rest]: readonly string[]) =>
  first === undefined ? rest : [...rest, first];

/**
 * A deck of verse images, each at its own proportions (square art and 9:16 wallpapers). Swiping
 * the top card, or pressing Next image, sends it to the back like shuffling a real deck: it
 * slides out clear of the stack while the next card moves up, then drops behind, shrinking and
 * fading as it tucks in at the bottom. Next image alternates sides: left, then right.
 */
export function ImageStack({ images, alt }: { images: readonly VerseImage[]; alt: string }) {
  const [order, setOrder] = useState(() => images.map((image) => image.id));
  // The card sliding out clear of the deck, and the cards dropping behind it afterward.
  const [out, setOut] = useState<{ id: string; direction: 1 | -1 } | null>(null);
  const [tucking, setTucking] = useState<readonly string[]>([]);
  // Presses made while a card is still sliding out; each sends the next card once it clears.
  const queued = useRef<(1 | -1)[]>([]);
  const orderNow = useRef(order);
  orderNow.current = order;
  const drag = useRef<{ x: number; time: number; dx: number; pointer: number } | null>(null);
  const topCard = useRef<HTMLDivElement | null>(null);
  const nextSide = useRef<1 | -1>(-1);
  // Slide and tuck timers, cleared if the deck unmounts mid-shuffle.
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) window.clearTimeout(timer);
    };
  }, []);

  function later(run: () => void) {
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      run();
    }, STEP_MS);
    timers.current.add(timer);
  }
  const reduce = reducedMotion();
  // While a card slides out, the card under it is already the one on top.
  const shownOrder = out ? toBack(order) : order;
  const topId = shownOrder[0];

  function slideOut(id: string, direction: 1 | -1) {
    setOut({ id, direction });
    later(() => {
      // The card under it becomes the top; read it before the reorder renders.
      const nextId = orderNow.current[1];
      setOrder(toBack);
      setOut(null);
      setTucking((ids) => [...ids, id]);
      later(() => setTucking((ids) => ids.filter((tucked) => tucked !== id)));
      const next = queued.current.shift();
      if (next !== undefined && nextId !== undefined) slideOut(nextId, next);
    });
  }

  function sendToBack(direction: 1 | -1) {
    const id = order[0];
    if (order.length < 2 || id === undefined) return;
    if (reduce) {
      setOrder(toBack);
      return;
    }
    if (out) queued.current.push(direction);
    else slideOut(id, direction);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    // The new top card can be grabbed while the last one is still sliding out.
    if (drag.current || order.length < 2 || event.button !== 0) return;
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
    const distance = Math.abs(state.dx);
    // A cancelled pointer (the browser took over to scroll the page) never swipes.
    const swiped =
      event.type !== 'pointercancel' &&
      (distance >= SWIPE_DISTANCE || (distance >= FLICK_DISTANCE && velocity > SWIPE_VELOCITY));
    if (!card) return;
    card.style.transition = '';
    if (!swiped) {
      card.style.transform = '';
      return;
    }
    // The card carries on from where it was let go, out the side it was thrown, then tucks
    // behind. The out pose replaces the drag transform on the next render.
    sendToBack(state.dx > 0 ? 1 : -1);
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
        {/* Cards keep one DOM order: moving a node would cancel its transition, so `order`
            only sets each card's depth and stacking. */}
        {images.map((image) => {
          const id = image.id;
          // A card still tucking that is back on top (a short deck cycled quickly) rises
          // straight to the top instead of finishing its fade.
          const step =
            out?.id === id ? 'out' : tucking.includes(id) && id !== topId ? 'tuck' : null;
          const depth = step === 'out' ? -1 : shownOrder.indexOf(id);
          const pose = poses[depth] ?? poses[poses.length - 1];
          const ratio = image.width && image.height ? image.width / image.height : 1;
          // Out, the card's near edge clears the deck's frame (half the deck plus half the
          // card, with room for its tilt), so it is beside every card when it drops behind.
          const style: CSSProperties = {
            width: `min(100cqw, calc(100cqh * ${ratio}))`,
            height: `min(100cqh, calc(100cqw / ${ratio}))`,
            zIndex: step === 'out' ? order.length + 1 : step === 'tuck' ? 0 : order.length - depth,
            opacity: step === 'tuck' || depth >= poses.length ? 0 : 1,
            // While it tucks behind, it stays visible longer and fades out as it settles.
            transition:
              step === 'tuck'
                ? `transform ${STEP_MS}ms cubic-bezier(0.23, 1, 0.32, 1), opacity ${STEP_MS}ms cubic-bezier(0.77, 0, 0.175, 1)`
                : undefined,
            transform:
              step === 'out' && out
                ? `translateX(calc(${out.direction} * (50cqw + 56%))) rotate(${out.direction * 8}deg)`
                : step === 'tuck'
                  ? `${pose} scale(0.85)`
                  : pose,
          };
          return (
            <div
              key={id}
              ref={depth === 0 ? topCard : undefined}
              aria-hidden={depth === 0 ? undefined : true}
              style={style}
              className={cn(
                'stack-card absolute inset-0 m-auto',
                order.length > 1 && 'cursor-grab active:cursor-grabbing',
              )}
            >
              <img
                src={withSize(image.image_url)}
                alt={depth === 0 ? alt : ''}
                draggable={false}
                className="size-full rounded-artwork border border-black/15 bg-muted object-cover shadow-sm"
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
              sendToBack(nextSide.current);
              nextSide.current = nextSide.current === 1 ? -1 : 1;
            }}
            className="flex h-10 items-center gap-2 rounded-full border bg-background px-4 text-sm font-bold hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Layers className="size-4" aria-hidden="true" />
            Next image
          </button>
          <span className="text-caption text-muted-foreground" aria-live="polite">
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
