'use client';

import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FC,
  type ReactNode,
} from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import i18n from '@/i18n';
import { cn } from '../lib/utils';
import { BoxStackIcon } from './icons/box-stack';
import { Share } from './icons/share';
import { BookmarkIcon } from './icons/bookmark';
import { HighlightColorCircle } from './highlight-color-circle';
import { useShadowPortalState } from './ui/use-shadow-portal-state';
import { buildVerseActionSwatches, highlightColorNameKey } from '@/lib/highlight-colors';
import {
  getOwnShadowRoot,
  isElementFromOwnerDocument,
  useShadowFocusRestoreTarget,
} from '@/lib/shadow-root-host';
import { useInterfaceDirection } from '@/lib/direction';
import { YvComponentStyles } from '@/lib/yv-styles-components';
import { useTakeVerseActionPopoverFocusRestoreTarget } from '@/lib/verse-action-popover-focus';
import { handleShadowPopoverTabLoop } from './ui/shadow-popover-tab-loop';

/** Re-export for back-compat; prefer `@/lib/highlight-colors` for new code. */
export { HIGHLIGHT_COLORS, type HighlightColor } from '@/lib/highlight-colors';

type PopoverMotionStyle = CSSProperties & {
  '--tw-animation-duration'?: string;
  '--tw-ease'?: string;
};

const popoverMotionStyle: PopoverMotionStyle = {
  '--tw-animation-duration': '180ms',
  '--tw-ease': 'cubic-bezier(0.16, 1, 0.3, 1)',
};

/** Width, in px, of the fade applied at each overflowing edge of the swatch row. */
const SCROLL_FADE_PX = 20;

type HorizontalRect = Pick<DOMRectReadOnly, 'left' | 'right'>;
type ScrollFade = { left: boolean; right: boolean };

type ScrollFadeGeometry = {
  firstSwatch: HorizontalRect;
  lastSwatch: HorizontalRect;
  viewport: HorizontalRect;
  direction: 'ltr' | 'rtl';
};

/**
 * Decide which physical edges of a horizontally scrollable row should fade.
 * First and last swatches are the logical start and end because a flex row
 * follows its `dir`. Measuring their visible clipping avoids the browser's
 * incompatible RTL `scrollLeft` coordinate models.
 */
export function computeScrollFade({
  firstSwatch,
  lastSwatch,
  viewport,
  direction,
}: ScrollFadeGeometry): ScrollFade {
  const slack = 1;
  const start =
    direction === 'ltr'
      ? firstSwatch.left < viewport.left - slack
      : firstSwatch.right > viewport.right + slack;
  const end =
    direction === 'ltr'
      ? lastSwatch.right > viewport.right + slack
      : lastSwatch.left < viewport.left - slack;

  return {
    left: direction === 'ltr' ? start : end,
    right: direction === 'ltr' ? end : start,
  };
}

/**
 * Build the `mask-image` that fades the overflowing edge(s). Returns `undefined`
 * when neither edge fades so the element carries no mask at all (nothing to hint).
 */
function scrollFadeMask({
  left: fadeLeft,
  right: fadeRight,
}: ScrollFade): React.CSSProperties | undefined {
  if (!fadeLeft && !fadeRight) return undefined;
  const left = fadeLeft ? 'transparent' : '#000';
  const right = fadeRight ? 'transparent' : '#000';
  const mask = `linear-gradient(to right, ${left} 0, #000 ${SCROLL_FADE_PX}px, #000 calc(100% - ${SCROLL_FADE_PX}px), ${right} 100%)`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

function isVerseEvent(event: Event, owner: HTMLElement): boolean {
  return event
    .composedPath()
    .some(
      (target) =>
        isElementFromOwnerDocument(target, owner, 'Element') && target.matches('.yv-v[v]'),
    );
}

function isDurableFocusRestoreTarget(
  target: HTMLElement | null | undefined,
  ownerDocument?: Document,
): target is HTMLElement {
  return Boolean(
    target?.isConnected &&
      (!ownerDocument || target.ownerDocument === ownerDocument) &&
      !target.closest('[data-yv-shadow-local-overlay], [data-yv-shadow-inline-overlay]'),
  );
}

/** The configurable built-in actions supported by the published action-item types. */
export type BuiltInVerseAction = 'highlights' | 'copy' | 'share';

/** A built-in or host-provided action for a standalone {@link VerseActionPopover}. */
export type VerseActionPopoverItem =
  | BuiltInVerseAction
  | {
      /** Stable ID unique among the custom actions. */
      id: string;
      /** Visible and accessible label, localized by the host. */
      label: string;
      /** Decorative icon for the action button. */
      icon: ReactNode;
      /** Zero-argument activation callback. The caller owns selection and dismissal. */
      onSelect: () => void;
    };

/** Narrow a configured action to one of the published built-in IDs. */
export function isBuiltInVerseAction(
  item: BuiltInVerseAction | { readonly id: string },
): item is BuiltInVerseAction {
  return item === 'highlights' || item === 'copy' || item === 'share';
}

const DEFAULT_ACTION_ITEMS: readonly (BuiltInVerseAction | 'save')[] = [
  'highlights',
  'save',
  'copy',
  'share',
];

type VerseActionPopoverProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeHighlights: Set<string>;
  /** @deprecated No longer used. The caller owns verse selection. */
  selectedVerses?: number[];
  /** @deprecated No longer used. Supply selected colors with `activeHighlights`. */
  highlightedVerses?: Record<number, string>;
  anchorElement?: HTMLElement | null;
  /**
   * The reader's scroll container. When provided, the bar docks to the edge of
   * this element that the anchored verse scrolls out through, so the actions stay
   * reachable instead of leaving with the verse. Omit for a purely anchored bar.
   */
  scrollRoot?: HTMLElement | null;
  /**
   * Whether the Highlights action is available. When `false`, the swatches are
   * omitted and the other configured actions remain. Defaults to `true`.
   */
  highlightsEnabled?: boolean;
  /** Actions in display order. Each built-in and each custom ID should appear once. */
  actionItems?: readonly VerseActionPopoverItem[];
  /** Append Save to a custom action list when `onSave` is available. */
  includeSave?: boolean;
  /** Number of distinct saved notes overlapping the selected verses. */
  savedNoteCount?: number;
  onHighlight: (color: string) => void;
  onClearHighlight: (color: string) => void;
  /** Enables the Save action. The Reader opens its Notes composer here. */
  onSave?: (restoreFocusTarget: HTMLElement | null) => void;
  onCopy: () => void;
  onShare: () => void;
  theme?: 'light' | 'dark';
};

/**
 * Names the swatch color ("Add yellow highlight") when the active locale has
 * both the template and the color name. Otherwise keeps the generic label, so a
 * non-palette color or a locale without color names never mixes in English.
 */
function highlightSwatchLabel(t: TFunction, color: string, showRemove: boolean): string {
  const templateKey = showRemove ? 'removeHighlightAriaLabel' : 'addHighlightAriaLabel';
  const colorKey = highlightColorNameKey(color);
  const lng = i18n.resolvedLanguage;
  const isLocalized = (key: string) => lng !== undefined && i18n.exists(key, { lngs: [lng] });
  if (colorKey === null || !isLocalized(templateKey) || !isLocalized(colorKey)) {
    return showRemove ? t('clearHighlightAriaLabel') : t('applyHighlightAriaLabel');
  }
  return t(templateKey, { color: t(colorKey) });
}
type ActionButtonProps = {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  onClickCapture?: () => void;
  description?: ReactNode;
};

function ActionButton({ icon, label, onClick, onClickCapture, description }: ActionButtonProps) {
  const descriptionId = useId();
  return (
    <button
      type="button"
      aria-label={label}
      aria-describedby={description ? descriptionId : undefined}
      onClick={onClick}
      onClickCapture={onClickCapture}
      className={cn(
        'yv:flex yv:max-w-full yv:flex-col yv:items-center yv:gap-1 yv:px-2 yv:py-1',
        'yv:text-xs yv:text-foreground',
        'yv:rounded-md yv:transition-colors yv:hover:bg-muted',
        'yv:focus-visible:outline-none yv:focus-visible:ring-2 yv:focus-visible:ring-ring',
      )}
    >
      <span aria-hidden="true" className="yv:inline-flex">
        {icon}
      </span>
      <span className="yv:max-w-full yv:[overflow-wrap:anywhere]">{label}</span>
      {description && (
        <span id={descriptionId} className="yv:sr-only">
          {description}
        </span>
      )}
    </button>
  );
}

export const VerseActionPopover: FC<VerseActionPopoverProps> = ({
  open: requestedOpen,
  onOpenChange,
  activeHighlights,
  anchorElement,
  scrollRoot,
  highlightsEnabled = true,
  actionItems,
  includeSave = false,
  savedNoteCount = 0,
  onHighlight,
  onClearHighlight,
  onSave,
  onCopy,
  onShare,
  theme = 'light',
}) => {
  const { t } = useTranslation(undefined, { i18n });
  const direction = useInterfaceDirection();
  const configuredItems = actionItems
    ? includeSave
      ? [...actionItems, 'save' as const]
      : actionItems
    : DEFAULT_ACTION_ITEMS;
  const visibleActionItems = configuredItems.filter(
    (item) => (item !== 'highlights' || highlightsEnabled) && (item !== 'save' || onSave),
  );
  const open = requestedOpen && visibleActionItems.length > 0;
  const portal = useShadowPortalState({ open, onOpenChange });
  const getShadowFocusRestoreTarget = useShadowFocusRestoreTarget();
  const takeReaderFocusRestoreTarget = useTakeVerseActionPopoverFocusRestoreTarget();

  // On open, Radix's FocusScope would autofocus the first swatch. Because the bar
  // opens from a mouse/tap on non-focusable verse text, Chromium treats that
  // delayed programmatic focus as keyboard-like and paints a `:focus-visible`
  // ring on the swatch — a stray ring the user never asked for. Redirect the
  // initial focus to the content container instead (see `onOpenAutoFocus`): focus
  // still enters the popover (Escape closes; screen readers announce the dialog),
  // but the ring only appears once the user actually Tabs to a swatch.
  const [popoverAnchor, setPopoverAnchor] = useState<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const focusRestoreTargetRef = useRef<HTMLElement | null>(null);
  const documentFocusRestoreTargetRef = useRef<HTMLElement | null>(null);
  const versePointerEventsRef = useRef(new WeakSet<Event>());
  const retainOutsideFocusRef = useRef(false);
  const customActionActivatedRef = useRef(false);
  const markOverlayAction = (): void => {
    customActionActivatedRef.current = true;
  };
  const allowPriorFocusRestoration = (): void => {
    retainOutsideFocusRef.current = false;
    customActionActivatedRef.current = false;
  };

  // The swatch row is capped to the viewport width (see the Content max-width
  // below) and scrolls horizontally when it overflows. Track which edges have
  // hidden content so we can fade only those edges, hinting there's more to
  // scroll toward. Recomputed on scroll and on resize/content changes.
  //
  // The node is held in state (set via a callback ref) rather than a plain ref
  // so the measuring effect is keyed on the element's actual mount/unmount.
  // Radix's Portal/Presence commits the Content DOM in a deferred pass, so on
  // the `open` flip the element isn't attached yet — an effect keyed on `open`
  // alone would run against a null ref and never re-run to wire up the listener.
  const [swatchRow, setSwatchRow] = useState<HTMLDivElement | null>(null);
  const [scrollFade, setScrollFade] = useState<ScrollFade>({ left: false, right: false });

  // When the anchored verse scrolls out of the container, dock the bar to the
  // edge it exited through: scroll down (verse leaves the top) → dock top; scroll
  // up (verse leaves the bottom) → dock bottom. `null` = anchored (verse visible,
  // or docking disabled). The bar always passes through the visible/anchored state
  // when reversing direction, so it never jumps directly top↔bottom.
  const [dockEdge, setDockEdge] = useState<'top' | 'bottom' | null>(null);
  useEffect(() => {
    // Closing: leave dockEdge as-is so the frozen snapshot (below) animates out
    // in place. The prior effect's cleanup already disconnected the observer.
    if (!open) return;
    if (!anchorElement || !scrollRoot || !('IntersectionObserver' in globalThis)) {
      setDockEdge(null);
      return;
    }
    // The just-tapped verse is on screen, so start anchored and let the observer
    // flip us to docked only after the user scrolls it away.
    setDockEdge(null);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.isIntersecting) {
          setDockEdge(null);
          return;
        }
        // Off-screen: figure out which edge it exited through. rootBounds is
        // populated because we pass an explicit root.
        const rootTop = entry.rootBounds?.top ?? scrollRoot.getBoundingClientRect().top;
        setDockEdge(entry.boundingClientRect.bottom <= rootTop ? 'top' : 'bottom');
      },
      { root: scrollRoot, threshold: 0 },
    );
    observer.observe(anchorElement);
    return () => observer.disconnect();
  }, [open, anchorElement, scrollRoot]);

  const anchorRef = useMemo(
    () => (anchorElement ? { current: anchorElement } : undefined),
    [anchorElement],
  );

  // A virtual anchor pinned to the top- or bottom-center of the scroll container,
  // in viewport coordinates. Read live so it stays put as the reader scrolls.
  const dockedRef = useMemo(() => {
    if (!scrollRoot || !dockEdge) return undefined;
    return {
      current: {
        getBoundingClientRect: () => {
          const r = scrollRoot.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const y = dockEdge === 'top' ? r.top : r.bottom;
          return new DOMRect(cx, y, 0, 0);
        },
      },
    };
  }, [scrollRoot, dockEdge]);

  const docked = Boolean(dockedRef);
  const virtualRef = docked ? dockedRef : anchorRef;
  // Top-edge anchor → render below it (side bottom); bottom-edge anchor → render
  // above it (side top). Both place the bar just inside the reader edge.
  const dockedSide = dockEdge === 'top' ? 'bottom' : 'top';

  const colorCircles = buildVerseActionSwatches({
    activeHighlights,
  });

  // Snapshot of the anchor and everything the Content renders. While open we
  // keep it fresh; the moment `open` flips false (apply / outside-click) the
  // parent clears the selection and anchor, so the still-animating bar
  // would lose its anchor (jump to a fallback position) and flash the empty
  // layout. Freezing the last snapshot lets it simply fade out where it was.
  const dockSide: 'top' | 'bottom' = docked ? dockedSide : 'bottom';
  const live = {
    anchorElement,
    virtualRef,
    side: dockSide,
    sideOffset: docked ? 24 : 20,
    showCaret: !docked,
    colorCircles,
    actionItems: visibleActionItems,
    savedNoteCount,
    scrollAllActions: actionItems !== undefined,
  };
  const frozenView = useRef(live);
  if (open) frozenView.current = live;
  const view = open ? live : frozenView.current;
  const savedNoteCountLabel =
    view.savedNoteCount > 0
      ? new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language).format(view.savedNoteCount)
      : undefined;

  // Radix renders no Anchor element when given a virtual ref. Use the actual
  // verse in that case, including the frozen anchor while closed, so document
  // focus tracking survives the reader clearing its selection between opens.
  const anchor = view.anchorElement ?? popoverAnchor;
  const interactionRoot = anchor ? (getOwnShadowRoot(anchor) ?? anchor.ownerDocument) : null;
  const ownerDocument = anchor && !getOwnShadowRoot(anchor) ? anchor.ownerDocument : null;

  // Capture before Radix's passive autofocus, including a mount already open
  // with a virtual anchor. Key on the document, not each newly selected verse,
  // so re-anchoring doesn't replace the remembered control with document.body.
  useLayoutEffect(() => {
    if (!ownerDocument) return;

    const rememberFocusedElement = (target: EventTarget | null): void => {
      if (
        !isElementFromOwnerDocument(target, ownerDocument.documentElement, 'HTMLElement') ||
        target.closest('[data-slot="verse-action-popover"]') ||
        target.hasAttribute('data-radix-focus-guard')
      ) {
        return;
      }
      documentFocusRestoreTargetRef.current = target;
    };
    const handleFocusIn = (event: FocusEvent): void => rememberFocusedElement(event.target);

    rememberFocusedElement(ownerDocument.activeElement);
    ownerDocument.addEventListener('focusin', handleFocusIn);
    return () => ownerDocument.removeEventListener('focusin', handleFocusIn);
  }, [ownerDocument]);

  useEffect(() => {
    if (!open || !interactionRoot) return;
    const rememberVersePointer = (event: Event): void => {
      const content = contentRef.current;
      if (content && isVerseEvent(event, content)) {
        versePointerEventsRef.current.add(event);
      }
    };
    // Radix defers touch outside handling to click, after pointerdown's composed
    // path is cleared and its target may be retargeted to the shadow host. Keep
    // only a verdict keyed to that event, not DOM paths or a sticky pointer flag.
    interactionRoot.addEventListener('pointerdown', rememberVersePointer, true);
    return () => interactionRoot.removeEventListener('pointerdown', rememberVersePointer, true);
  }, [open, interactionRoot]);

  // Measure the swatch row's overflow and keep the fade in sync. Keyed on the
  // state-held node so it (re)attaches the listener the moment Radix commits the
  // row into the DOM, and on the swatch count so a content-width change re-measures.
  const swatchCount = view.colorCircles.length;
  useEffect(() => {
    const el = swatchRow;
    if (!el) {
      setScrollFade({ left: false, right: false });
      return;
    }
    const update = () => {
      const firstSwatch = el.firstElementChild;
      const lastSwatch = el.lastElementChild;
      if (!(firstSwatch instanceof HTMLElement) || !(lastSwatch instanceof HTMLElement)) {
        setScrollFade({ left: false, right: false });
        return;
      }
      setScrollFade(
        computeScrollFade({
          firstSwatch: firstSwatch.getBoundingClientRect(),
          lastSwatch: lastSwatch.getBoundingClientRect(),
          viewport: el.getBoundingClientRect(),
          direction,
        }),
      );
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    let observer: ResizeObserver | undefined;
    if ('ResizeObserver' in globalThis) {
      observer = new ResizeObserver(update);
      observer.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [direction, swatchRow, swatchCount]);

  const swatches = view.actionItems.includes('highlights') && (
    <div
      ref={view.scrollAllActions ? undefined : setSwatchRow}
      // Pad all sides of the scroll area so enlarged swatches and
      // focus rings fit. Negative margins keep the row in place.
      className={cn(
        'yv:flex yv:items-center yv:gap-2',
        view.scrollAllActions
          ? 'yv:shrink-0'
          : 'yv:justify-center-safe yv:overflow-x-auto yv:scrollbar-hide yv:p-1 yv:-m-1',
      )}
      style={view.scrollAllActions ? undefined : scrollFadeMask(scrollFade)}
      role="group"
      aria-label={t('highlightColorsAriaLabel')}
    >
      {view.colorCircles.map(({ color, showRemove }) => (
        <HighlightColorCircle
          key={color}
          color={color}
          selected={showRemove}
          theme={theme}
          label={highlightSwatchLabel(t, color, showRemove)}
          onClick={() => (showRemove ? onClearHighlight(color) : onHighlight(color))}
        />
      ))}
    </div>
  );

  const actions = view.actionItems.map((item, index) => {
    if (item === 'save') {
      return (
        <ActionButton
          key={item}
          icon={
            <span className="yv:relative yv:inline-flex">
              <BookmarkIcon className="yv:size-5" />
              {savedNoteCountLabel && (
                <span
                  data-slot="saved-note-count"
                  className="yv:absolute yv:[inset-block-start:-0.375rem] yv:[inset-inline-end:-0.5rem] yv:flex yv:h-4 yv:min-w-4 yv:items-center yv:justify-center yv:rounded-full yv:bg-foreground yv:px-1 yv:text-[10px] yv:leading-none yv:text-background"
                >
                  {savedNoteCountLabel}
                </span>
              )}
            </span>
          }
          description={
            savedNoteCountLabel ? (
              <bdi>
                {t('notesCount', {
                  count: view.savedNoteCount,
                  replace: { count: savedNoteCountLabel },
                  fallbackLng: false,
                  defaultValue: `${t('notesPreviouslySaved')} ${savedNoteCountLabel}`,
                })}
              </bdi>
            ) : undefined
          }
          label={t('notesSave')}
          onClick={() => onSave?.(focusRestoreTargetRef.current)}
          onClickCapture={markOverlayAction}
        />
      );
    }
    if (item === 'copy' || item === 'share') {
      return (
        <ActionButton
          key={item}
          icon={
            item === 'copy' ? (
              <BoxStackIcon className="yv:size-5" />
            ) : (
              <Share className="yv:size-5" />
            )
          }
          label={item === 'copy' ? t('copy') : t('share')}
          onClick={item === 'copy' ? onCopy : onShare}
        />
      );
    }
    if (item !== 'highlights') {
      return (
        <ActionButton
          key={`custom:${item.id}`}
          icon={item.icon}
          label={item.label}
          onClick={item.onSelect}
          onClickCapture={markOverlayAction}
        />
      );
    }
    if (!view.scrollAllActions) return null;
    const divider = (
      <div className="yv:mx-2 yv:w-px yv:h-8 yv:shrink-0 yv:bg-border" aria-hidden="true" />
    );
    const isLast = index === view.actionItems.length - 1;
    return (
      <Fragment key={item}>
        {isLast && index > 0 && divider}
        {swatches}
        {!isLast && divider}
      </Fragment>
    );
  });

  return (
    <>
      <YvComponentStyles />
      <PopoverPrimitive.Root open={portal.open} onOpenChange={portal.onOpenChange}>
        <PopoverPrimitive.Anchor ref={setPopoverAnchor} virtualRef={view.virtualRef} />
        {!portal.awaitingPortalTarget && (
          <PopoverPrimitive.Portal container={portal.container}>
            <PopoverPrimitive.Content
              ref={contentRef}
              role="dialog"
              data-slot="verse-action-popover"
              aria-label={t('verseActionsAriaLabel')}
              tabIndex={-1}
              data-yv-sdk
              data-yv-theme={theme}
              dir={direction}
              onKeyDown={handleShadowPopoverTabLoop}
              onOpenAutoFocus={(event) => {
                // Keep focus contained in the popover but off the first swatch: land
                // it on the (non-tabbable) content element so no `:focus-visible` ring
                // shows on pointer-open. The first Tab still moves to the first swatch,
                // and because Tab is keyboard modality the ring correctly appears then.
                event.preventDefault();
                const content = contentRef.current;
                if (!content) return;

                const root = getOwnShadowRoot(content);
                allowPriorFocusRestoration();
                const readerFocusRestoreTarget = takeReaderFocusRestoreTarget?.() ?? null;
                const readerTarget =
                  isElementFromOwnerDocument(readerFocusRestoreTarget, content, 'HTMLElement') &&
                  isDurableFocusRestoreTarget(readerFocusRestoreTarget, content.ownerDocument)
                    ? readerFocusRestoreTarget
                    : null;
                const activeElement = root
                  ? (readerTarget ?? root.activeElement ?? getShadowFocusRestoreTarget?.())
                  : documentFocusRestoreTargetRef.current;
                focusRestoreTargetRef.current = isElementFromOwnerDocument(
                  activeElement,
                  content,
                  'HTMLElement',
                )
                  ? activeElement
                  : null;
                content.focus({ preventScroll: true });
              }}
              onCloseAutoFocus={(event) => {
                const root = portal.container ? getOwnShadowRoot(portal.container) : null;
                const focusDocument = portal.container?.ownerDocument ?? anchor?.ownerDocument;
                const activeElement = root?.activeElement ?? focusDocument?.activeElement;
                const closingContent = event.currentTarget;
                // Save and custom actions can focus another overlay before Radix finishes closing.
                const focusMovedOutside =
                  customActionActivatedRef.current &&
                  activeElement?.isConnected &&
                  activeElement !== focusDocument?.body &&
                  activeElement !== focusDocument?.documentElement &&
                  activeElement !== root?.host &&
                  !activeElement.hasAttribute('data-radix-focus-guard') &&
                  isElementFromOwnerDocument(closingContent, activeElement, 'Element') &&
                  !closingContent.contains(activeElement);
                const target = focusRestoreTargetRef.current;
                const fallbackTarget = getShadowFocusRestoreTarget?.();
                const restoreTarget = isDurableFocusRestoreTarget(target, root?.ownerDocument)
                  ? target
                  : isDurableFocusRestoreTarget(fallbackTarget, root?.ownerDocument)
                    ? fallbackTarget
                    : null;
                if (focusMovedOutside || root || restoreTarget) event.preventDefault();
                if (!focusMovedOutside && !retainOutsideFocusRef.current) {
                  restoreTarget?.focus({ preventScroll: true });
                }
                allowPriorFocusRestoration();
                focusRestoreTargetRef.current = null;
              }}
              onPointerDownCapture={allowPriorFocusRestoration}
              onFocusCapture={allowPriorFocusRestoration}
              onEscapeKeyDown={allowPriorFocusRestoration}
              onInteractOutside={(event) => {
                // Tapping another verse modifies the selection — it should re-anchor
                // the popover, not dismiss it. Only a tap truly outside the reader
                // dismisses (which clears the selection via onOpenChange).
                const content = contentRef.current;
                if (!content) return;
                const originalEvent = event.detail.originalEvent;
                const interactedWithVerse =
                  versePointerEventsRef.current.has(originalEvent) ||
                  isVerseEvent(originalEvent, content);
                if (interactedWithVerse) {
                  event.preventDefault();
                  return;
                }
                retainOutsideFocusRef.current = true;
              }}
              side={view.side}
              sideOffset={view.sideOffset}
              align="center"
              // Keep the pill off the screen edges; this also shrinks Radix's
              // `--radix-popover-content-available-width`, which we cap to below.
              collisionPadding={12}
              className={cn(
                'yv:bg-card yv:text-popover-foreground',
                'yv:rounded-[2rem] yv:drop-shadow-[0px_4.8432px_20px_rgba(0,0,0,0.19)]',
                'yv:px-4 yv:py-2',
                'yv:flex yv:items-center yv:gap-1',
                // Never wider than the viewport (minus collision padding). When the
                // swatch row can't fit, it scrolls inside instead of overflowing the
                // screen. Radix sets `--radix-popover-content-available-width`, but
                // only recomputes it on reposition — it goes stale on a plain window
                // resize. `min()` with a live `100vw` term keeps the cap honest when
                // the viewport shrinks under an open popover (24px = 2×collisionPadding).
                'yv:max-w-[min(var(--radix-popover-content-available-width),calc(100vw-24px))]',
                'yv:box-border',
                'yv:z-50 yv:outline-hidden',
                'yv:overflow-visible yv:relative',
                // If neither side fits a scrollable row plus padding, overlap the
                // verse by the shortfall on the side Radix picked.
                !view.scrollAllActions && [
                  'yv:[--action-space:calc(var(--radix-popover-content-available-height)-0.5rem)]',
                  'yv:[--action-height:max(4rem,var(--action-space))]',
                  'yv:[--action-offset:calc(var(--action-space)-var(--action-height))]',
                  'yv:data-[side=bottom]:top-(--action-offset) yv:data-[side=top]:bottom-(--action-offset)',
                ],
                'yv:origin-(--radix-popover-content-transform-origin)',
                'yv:data-[state=open]:animate-in yv:data-[state=closed]:animate-out',
                'yv:data-[state=closed]:fade-out-0 yv:data-[state=open]:fade-in-0',
                'yv:data-[state=closed]:zoom-out-95 yv:data-[state=open]:zoom-in-95',
                'yv:data-[side=bottom]:slide-in-from-top-2',
                'yv:data-[side=top]:slide-in-from-bottom-2',
                'yv:motion-reduce:[--tw-enter-scale:1]! yv:motion-reduce:[--tw-exit-scale:1]!',
                'yv:motion-reduce:[--tw-enter-translate-y:0]!',
              )}
              style={open ? popoverMotionStyle : undefined}
            >
              {/* Caret — matches the card background in both themes, pointing at the
              verse. Hidden when docked: the bar is no longer tied to a verse. */}
              {view.showCaret && (
                <svg
                  className="yv:text-card yv:absolute yv:-top-[16px] yv:left-1/2 yv:-translate-x-1/2"
                  width="33"
                  height="17"
                  viewBox="0 0 33 17"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <path d="M16.0215 0L32.0429 16.5H0L16.0215 0Z" fill="currentColor" />
                </svg>
              )}

              {/* Keep the default actions together. If a swatch and its edge fade
                  no longer fit beside them, give the colors their own row. */}
              <div
                inert={!portal.open}
                onFocus={({ target, currentTarget }) => {
                  // Firefox can leave a partly visible action clipped after Tab.
                  // Do not move a button underneath an active pointer.
                  if (
                    target.matches(':focus-visible') &&
                    currentTarget.scrollHeight > currentTarget.clientHeight
                  ) {
                    target.scrollIntoView({
                      block: 'nearest',
                      inline: 'nearest',
                      behavior: 'instant',
                    });
                  }
                }}
                className={
                  view.scrollAllActions
                    ? 'yv:flex yv:min-w-0 yv:items-center yv:gap-1 yv:overflow-x-auto yv:p-1 yv:-m-1 yv:[&>button]:shrink-0'
                    : cn(
                        'yv:flex yv:min-w-0 yv:flex-1 yv:flex-wrap yv:items-center yv:justify-center yv:gap-x-6 yv:gap-y-2 yv:p-1 yv:-m-1',
                        // Leave room for the menu padding outside the negative margins.
                        // Enlarged labels may need more rows than fit beside the verse.
                        'yv:box-border yv:overflow-x-hidden yv:overflow-y-auto yv:max-h-(--action-height)',
                      )
                }
              >
                {!view.scrollAllActions && swatches && (
                  // The divider sits in the column gap and clips away when the row wraps.
                  <div className="yv:relative yv:min-w-0 yv:flex-[1_0_4rem]">
                    {swatches}
                    <div
                      aria-hidden="true"
                      className="yv:absolute yv:inset-y-0 yv:-end-3 yv:w-px yv:bg-border"
                    />
                  </div>
                )}
                {view.scrollAllActions ? (
                  actions
                ) : (
                  <div className="yv:flex yv:min-w-0 yv:flex-wrap yv:items-center yv:justify-center yv:gap-1 yv:max-[25rem]:[&>button]:px-1">
                    {actions}
                  </div>
                )}
              </div>
            </PopoverPrimitive.Content>
          </PopoverPrimitive.Portal>
        )}
      </PopoverPrimitive.Root>
    </>
  );
};
