import { createContext, useContext } from 'react';
import type { AppRoute } from '@/routes';

/**
 * The one piece of artwork that morphs during a Content view transition: the collection or
 * video that was opened, or the one being left. Other thumbnails, such as related videos that
 * appear on both pages, keep no `view-transition-name`, so only the clicked item moves.
 */
export const MorphFocus = createContext<string | null>(null);

/** The share name in focus, for lists that check many items in one render. */
export function useMorphFocus(): string | null {
  return useContext(MorphFocus);
}

/** `name` while it is the artwork in focus, so the caller sets it as its `view-transition-name`. */
export function useSharedName(name: string | undefined): string | undefined {
  return useContext(MorphFocus) === name ? name : undefined;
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
