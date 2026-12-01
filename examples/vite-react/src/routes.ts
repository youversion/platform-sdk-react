export const destinations = [
  { id: 'bible', label: 'Bible' },
  { id: 'content', label: 'Content' },
  { id: 'examples', label: 'Examples' },
  { id: 'profile', label: 'Profile' },
] as const;

export const exampleIds = ['navigation', 'votd', 'bible-card', 'video-cards'] as const;

export type Destination = (typeof destinations)[number]['id'];
export type ExampleId = (typeof exampleIds)[number];

/** What Content shows: the Videos tab (default), a collection, a video, or the Images tab. */
export type ContentView =
  | { readonly kind: 'videos' }
  | { readonly kind: 'collection'; readonly playlistId: number }
  | { readonly kind: 'video'; readonly videoId: string; readonly playlistId: number | null }
  | { readonly kind: 'images'; readonly imageId: string | null };

export type AppRoute =
  | { readonly destination: 'bible' }
  | { readonly destination: 'content'; readonly view: ContentView }
  | { readonly destination: 'examples'; readonly exampleId: ExampleId | null }
  | { readonly destination: 'profile' };

export type ScreenId = Destination | Exclude<ExampleId, 'navigation'>;

const bibleRoute = { destination: 'bible' } as const satisfies AppRoute;

export function rootRoute(destination: Destination): AppRoute {
  switch (destination) {
    case 'bible':
      return bibleRoute;
    case 'profile':
      return { destination: 'profile' };
    case 'content':
      return { destination: 'content', view: { kind: 'videos' } };
    case 'examples':
      return { destination: 'examples', exampleId: null };
    default: {
      const unreachable: never = destination;
      return unreachable;
    }
  }
}

function fragmentFromHref(href: string): string {
  const hashAt = href.indexOf('#');
  return hashAt === -1 ? '' : href.slice(hashAt + 1);
}

export function readAppRoute(href: string): AppRoute {
  return parseFragment(fragmentFromHref(href));
}

export function parseFragment(fragment: string): AppRoute {
  const queryAt = fragment.indexOf('?');
  const path = queryAt === -1 ? fragment : fragment.slice(0, queryAt);
  const segments = path.split('/').filter((segment) => segment.length > 0);
  const head = segments[0];
  if (head === undefined) return bibleRoute;
  const destination = destinationById(head);
  if (destination === null) return bibleRoute;
  const rest = segments.slice(1);
  switch (destination) {
    case 'bible':
      return bibleRoute;
    case 'profile':
      return { destination: 'profile' };
    case 'content':
      return parseContent(rest);
    case 'examples':
      return parseExamples(rest);
    default: {
      const unreachable: never = destination;
      return unreachable;
    }
  }
}

export function formatHash(route: AppRoute): string {
  switch (route.destination) {
    case 'bible':
      return '#/bible';
    case 'profile':
      return '#/profile';
    case 'content':
      return formatContentHash(route.view);
    case 'examples':
      return route.exampleId === null ? '#/examples' : `#/examples/${route.exampleId}`;
    default: {
      const unreachable: never = route;
      return unreachable;
    }
  }
}

export function withRouteHash(currentHref: string, route: AppRoute): string {
  const hashAt = currentHref.indexOf('#');
  const withoutHash = hashAt === -1 ? currentHref : currentHref.slice(0, hashAt);
  return `${withoutHash}${formatHash(route)}`;
}

export function screenIdFor(route: AppRoute): ScreenId {
  if (
    route.destination === 'examples' &&
    route.exampleId !== null &&
    route.exampleId !== 'navigation'
  ) {
    return route.exampleId;
  }
  return route.destination;
}

export function sameRoute(left: AppRoute, right: AppRoute): boolean {
  return formatHash(left) === formatHash(right);
}

function destinationById(value: string): Destination | null {
  for (const destination of destinations) {
    if (destination.id === value) return destination.id;
  }
  return null;
}

function exampleById(value: string): ExampleId | null {
  return exampleIds.find((example) => example === value) ?? null;
}

function formatContentHash(view: ContentView): string {
  switch (view.kind) {
    case 'videos':
      return '#/content';
    case 'collection':
      return `#/content/collection/${view.playlistId}`;
    case 'video': {
      const video = `video/${encodeURIComponent(view.videoId)}`;
      return view.playlistId === null
        ? `#/content/${video}`
        : `#/content/collection/${view.playlistId}/${video}`;
    }
    case 'images':
      return view.imageId === null
        ? '#/content/images'
        : `#/content/image/${encodeURIComponent(view.imageId)}`;
    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}

function parseContent(segments: readonly string[]): Extract<AppRoute, { destination: 'content' }> {
  const content = (view: ContentView) => ({ destination: 'content', view }) as const;
  const videos = content({ kind: 'videos' });
  if (segments.length === 4 && segments[0] === 'collection' && segments[2] === 'video') {
    const playlist = parseContent(segments.slice(0, 2));
    const video = parseContent(segments.slice(2));
    if (
      playlist.view.kind === 'collection' &&
      video.view.kind === 'video' &&
      video.view.playlistId === null
    ) {
      return content({ ...video.view, playlistId: playlist.view.playlistId });
    }
    return videos;
  }
  const [kind, raw, ...extra] = segments;
  if ((kind === 'images' || kind === 'image') && raw === undefined) {
    return content({ kind: 'images', imageId: null });
  }
  if (raw === undefined || extra.length > 0) return videos;
  const id = decodePathSegment(raw);
  if (id === null || id.trim() === '') {
    return kind === 'image' ? content({ kind: 'images', imageId: null }) : videos;
  }
  switch (kind) {
    case 'image':
      return content({ kind: 'images', imageId: id });
    case 'video':
      return content({ kind: 'video', videoId: id, playlistId: null });
    case 'collection':
      // Playlist IDs are positive 32-bit integers, as Core's videos client accepts.
      return /^\d{1,10}$/.test(id) && Number(id) <= 2_147_483_647
        ? content({ kind: 'collection', playlistId: Number(id) })
        : videos;
    default:
      return videos;
  }
}

function parseExamples(segments: readonly string[]): AppRoute {
  const index = { destination: 'examples', exampleId: null } as const satisfies AppRoute;
  if (segments.length !== 1) return index;
  const decoded = decodePathSegment(segments[0] ?? '');
  if (decoded === null) return index;
  const exampleId = exampleById(decoded);
  if (exampleId === null) return index;
  return { destination: 'examples', exampleId };
}

function decodePathSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}
