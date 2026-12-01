import { createContext, useContext } from 'react';
import type { AppRoute } from '@/routes';

/**
 * The one piece of artwork that morphs during a Content view transition: the collection or
 * video that was opened, or the one being left. Other thumbnails, such as related videos that
 * appear on both pages, keep no `view-transition-name`, so only the clicked item moves.
 */
export interface Morph {
  /** Share name of the artwork that morphs, or null when nothing does. */
  readonly name: string | null;
  /**
   * Which of several elements with that name started it, such as the collection's large
   * artwork rather than the same video's episode card. Null is the default element.
   */
  readonly origin: string | null;
}

export const MorphFocus = createContext<Morph>({ name: null, origin: null });

/** The share name in focus, for lists that check many items in one render. */
export function useMorphFocus(): string | null {
  return useContext(MorphFocus).name;
}

/**
 * `name` while it is the artwork in focus and this element is where the morph started, so the
 * caller sets it as its `view-transition-name`. Pass the `data-morph-origin` of the link around
 * it, or `'any'` for the destination, such as the video player, which every origin morphs into.
 */
export function useSharedName(
  name: string | undefined,
  origin: string | null = null,
): string | undefined {
  const focus = useContext(MorphFocus);
  return focus.name === name && (origin === 'any' || focus.origin === origin) ? name : undefined;
}

// The origin of the last in-app link clicked: undefined when the next navigation didn't come
// from a click (Back and Forward), so it keeps the origin it morphed from on the way in.
let clickedOrigin: string | null | undefined;

/** Records where an in-app link click came from; App calls it for every click. */
export function noteMorphClick(target: EventTarget | null) {
  if (!(target instanceof Element)) return;
  const link = target.closest('a[href^="#"]');
  if (link) clickedOrigin = link.getAttribute('data-morph-origin');
}

/** The origin for the navigation about to morph; `previous` is the focus it replaces. */
export function nextMorph(name: string | null, previous: Morph): Morph {
  const origin =
    clickedOrigin !== undefined ? clickedOrigin : previous.name === name ? previous.origin : null;
  clickedOrigin = undefined;
  return { name, origin };
}

/** `view-transition-name` of the Content tab underline while it slides between pages. */
export const TAB_UNDERLINE = 'content-tab-underline';

/** Going deeper morphs the item opened; going back morphs the item being left. */
export function morphFocusFor(from: AppRoute, to: AppRoute): string | null {
  // Switching Videos and Images morphs only the tab underline.
  if (from.destination === 'content' && to.destination === 'content') {
    const fromImages = from.view.kind === 'images';
    if (fromImages !== (to.view.kind === 'images')) return TAB_UNDERLINE;
  }
  const focus = depth(to) >= depth(from) ? to : from;
  if (focus.destination !== 'content') return null;
  const view = focus.view;
  if (view.kind === 'collection') return `collection-${view.playlistId}`;
  if (view.kind === 'video') return videoShareName(view.videoId);
  return null;
}

function depth(route: AppRoute): number {
  if (route.destination !== 'content') return 0;
  return route.view.kind === 'video' ? 2 : route.view.kind === 'collection' ? 1 : 0;
}

/** A video's `view-transition-name`; its ID can hold characters a CSS name can't. */
export function videoShareName(videoId: string): string {
  return `video-${videoId.replace(/[^\w-]/g, '_')}`;
}
