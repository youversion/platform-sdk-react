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

/** Going deeper morphs the item opened; going back morphs the item being left. */
export function morphFocusFor(from: AppRoute, to: AppRoute): string | null {
  const focus = depth(to) >= depth(from) ? to : from;
  if (focus.destination !== 'content') return null;
  const view = focus.view;
  if (view.kind === 'collection') return `collection-${view.playlistId}`;
  if (view.kind === 'video') return videoShareName(view.videoId);
  if (view.kind === 'images' && view.imageId !== null) return imageShareName(view.imageId);
  return null;
}

function depth(route: AppRoute): number {
  if (route.destination !== 'content') return 0;
  const view = route.view;
  if (view.kind === 'images') return view.imageId === null ? 0 : 1;
  return view.kind === 'video' ? 2 : view.kind === 'collection' ? 1 : 0;
}

/** A video's `view-transition-name`; its ID can hold characters a CSS name can't. */
export function videoShareName(videoId: string): string {
  return `video-${videoId.replace(/[^\w-]/g, '_')}`;
}

/** A verse image's `view-transition-name`, shared by its gallery tile and the viewer. */
export function imageShareName(imageId: string): string {
  return `image-${imageId.replace(/[^\w-]/g, '_')}`;
}
