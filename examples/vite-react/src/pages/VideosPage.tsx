import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { BookOpen, ChevronLeft, CircleHelp, Play, Share2, SquarePlay } from 'lucide-react';
import { parseUsfmReference, type ContentLibraryVideo } from '@youversion/platform-react-ui';
import { ContentTabs } from '@/components/content-tabs';
import { EmptyState, ErrorState, outlinePill } from '@/components/empty-state';
import { ClampedText } from '@/components/clamped-text';
import { Bone, LoadState, revealImage, useLoad, type Load } from '@/components/load-state';
import { DestinationPage } from '@/components/destination-page';
import { readableReference } from '@/components/passage-label';
import { Button } from '@/components/ui/button';
import { useSharedName, videoShareName } from '@/morph-focus';
import { formatHash, type ContentView } from '@/routes';
import {
  createVideoCatalog,
  primaryPassage,
  formatRuntime,
  type CatalogPlaylist,
  type VideoCatalog,
} from '@/video-catalog';

type VideoView = Exclude<ContentView, { kind: 'images' }>;

interface PlaylistWithVideos {
  readonly playlist: CatalogPlaylist;
  readonly videos: readonly ContentLibraryVideo[];
}

// Each playlist and each video is cached once, under its own key. The screens compose their data
// from those entries, so opening a collection from the grid, or a video from a collection,
// doesn't request what the last screen already loaded.
const playlistQuery = (catalog: VideoCatalog, playlistId: number) =>
  queryOptions({
    queryKey: ['playlist', playlistId],
    queryFn: () => catalog.getPlaylist(playlistId),
  });

const videoQuery = (catalog: VideoCatalog, videoId: string) =>
  queryOptions({
    queryKey: ['video', videoId],
    queryFn: () => catalog.getVideo(videoId),
  });

async function withVideos(
  client: QueryClient,
  catalog: VideoCatalog,
  playlist: CatalogPlaylist,
  limit = Infinity,
): Promise<PlaylistWithVideos> {
  const ids = playlist.videos.slice(0, limit);
  const videos = await Promise.all(
    ids.map((id) => client.ensureQueryData(videoQuery(catalog, id))),
  );
  return { playlist, videos };
}

/** The Videos grid: every collection with its first video. */
const collectionsQuery = (catalog: VideoCatalog) =>
  queryOptions({
    queryKey: ['collections'],
    queryFn: async ({ client }) => {
      const playlists = await catalog.getPlaylists();
      for (const playlist of playlists) {
        client.setQueryData(playlistQuery(catalog, playlist.id).queryKey, playlist);
      }
      return Promise.all(playlists.map((playlist) => withVideos(client, catalog, playlist, 1)));
    },
  });

/** One collection with all of its videos. */
const collectionQuery = (catalog: VideoCatalog, playlistId: number) =>
  queryOptions({
    queryKey: ['collection', playlistId],
    queryFn: async ({ client }) =>
      withVideos(client, catalog, await client.ensureQueryData(playlistQuery(catalog, playlistId))),
  });

const videoHash = (videoId: string, playlistId: number | null) =>
  formatHash({ destination: 'content', view: { kind: 'video', videoId, playlistId } });
const collectionHash = (playlistId: number) =>
  formatHash({ destination: 'content', view: { kind: 'collection', playlistId } });

export function VideosPage({
  view,
  onReadInBible,
}: {
  view: VideoView;
  onReadInBible: (passageId: string) => void;
}) {
  const [catalog] = useState(createVideoCatalog);
  return (
    <DestinationPage title="Content" wide hideTitle={view.kind !== 'videos'}>
      {view.kind === 'videos' ? (
        <Collections catalog={catalog} />
      ) : view.kind === 'collection' ? (
        <CollectionDetail key={view.playlistId} catalog={catalog} playlistId={view.playlistId} />
      ) : (
        <VideoDetail
          catalog={catalog}
          videoId={view.videoId}
          playlistId={view.playlistId}
          onReadInBible={onReadInBible}
        />
      )}
    </DestinationPage>
  );
}

function Collections({ catalog }: { catalog: VideoCatalog }) {
  const [state, retry] = useLoad(collectionsQuery(catalog));
  return (
    <>
      <ContentTabs current="videos" />
      <LoadState
        state={state}
        retry={retry}
        label="Loading collections…"
        subject="videos"
        offlineHint="watch videos"
        skeleton={<CollectionsSkeleton />}
      >
        {(collections) => {
          const [featured, ...rest] = collections;
          if (!featured) {
            return (
              <EmptyState
                icon={<SquarePlay aria-hidden="true" />}
                title="No videos yet"
                description="This publisher has no video collections for this app key. Set YVP_VIDEO_ORGANIZATION_ID to show another publisher's."
              />
            );
          }
          return (
            <>
              <section
                aria-labelledby="featured-collection"
                className="grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-10"
              >
                <a href={collectionHash(featured.playlist.id)} tabIndex={-1} aria-hidden="true">
                  <Thumbnail
                    video={featured.videos[0]}
                    stacked
                    shareName={`collection-${featured.playlist.id}`}
                  />
                </a>
                <div className="flex flex-col items-start gap-3">
                  <p className="text-label font-bold tracking-widest text-muted-foreground uppercase">
                    Featured collection
                  </p>
                  <h2 id="featured-collection" className="text-3xl font-bold tracking-tight">
                    {featured.playlist.title}
                  </h2>
                  {featured.playlist.description ? (
                    <ClampedText
                      text={featured.playlist.description}
                      className="text-base/6 text-muted-foreground"
                    />
                  ) : null}
                  <p className="text-sm text-muted-foreground">{countLabel(featured.playlist)}</p>
                  <Button asChild className="mt-2 h-14 rounded-full px-10 text-lg font-bold">
                    <a href={collectionHash(featured.playlist.id)}>View collection</a>
                  </Button>
                </div>
              </section>
              {rest.length > 0 ? (
                <section aria-labelledby="all-collections" className="flex flex-col gap-4">
                  <h2 id="all-collections" className="text-xl font-semibold">
                    All collections
                  </h2>
                  <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                    {rest.map(({ playlist, videos }) => (
                      <li key={playlist.id}>
                        <a
                          href={collectionHash(playlist.id)}
                          className="group flex flex-col gap-2 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                        >
                          <Thumbnail
                            video={videos[0]}
                            stacked
                            shareName={`collection-${playlist.id}`}
                          />
                          <span className="font-medium">{playlist.title}</span>
                          <span className="-mt-2 text-sm text-muted-foreground">
                            {countLabel(playlist)}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </>
          );
        }}
      </LoadState>
    </>
  );
}

function CollectionDetail({ catalog, playlistId }: { catalog: VideoCatalog; playlistId: number }) {
  // Start from what the Videos screen already loaded (the playlist and its first video), so
  // the hero is on screen when the shared-element transition captures the new page.
  const fromGrid = useQueryClient()
    .getQueryData(collectionsQuery(catalog).queryKey)
    ?.find(({ playlist }) => playlist.id === playlistId);
  const [loaded, retry] = useLoad(collectionQuery(catalog, playlistId));
  const partial = loaded.status === 'loading' && fromGrid !== undefined;
  const state: Load<PlaylistWithVideos> = partial ? { status: 'ready', data: fromGrid } : loaded;
  return (
    <>
      <BackLink href={formatHash({ destination: 'content', view: { kind: 'videos' } })}>
        Videos
      </BackLink>
      <span role="status" className="sr-only">
        {partial && 'Loading videos'}
      </span>
      <LoadState
        state={state}
        retry={retry}
        label="Loading collection…"
        subject="this collection"
        offlineHint="watch videos"
        skeleton={<CollectionsSkeleton detail />}
        notFound={
          <NotFound
            title="Collection not found"
            backHref={formatHash({ destination: 'content', view: { kind: 'videos' } })}
            backLabel="Videos"
          />
        }
      >
        {({ playlist, videos }) => {
          if (videos.length === 0) {
            return (
              <EmptyState
                icon={<SquarePlay aria-hidden="true" />}
                title="This collection is empty"
                description={`Videos added to ${playlist.title} will show up here.`}
              />
            );
          }
          const first = videos[0];
          const runtime = partial
            ? 0
            : videos.reduce((total, video) => total + (video.runtime ?? 0), 0);
          return (
            <>
              <section className="grid items-start gap-6 md:grid-cols-[minmax(0,560px)_minmax(0,1fr)] md:gap-10">
                {first ? (
                  <a
                    href={videoHash(first.id, playlist.id)}
                    aria-label={`Play ${first.title ?? 'the first video'}`}
                    data-morph-origin="collection-art"
                    className="group rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                  >
                    {/* Morphs in from the collections grid, and out into the player when it is
                        the artwork clicked, rather than the first episode's card below. */}
                    <Thumbnail
                      video={first}
                      runtime
                      shareName={`collection-${playlist.id}`}
                      playerShare={{ name: videoShareName(first.id), origin: 'collection-art' }}
                    />
                  </a>
                ) : null}
                <div className="flex flex-col gap-4">
                  <h1 className="text-4xl font-bold tracking-tight text-balance">
                    {playlist.title}
                  </h1>
                  {playlist.description ? (
                    <ClampedText
                      text={playlist.description}
                      className="text-base/6 text-muted-foreground"
                    />
                  ) : null}
                  <dl className="grid grid-cols-3 gap-3">
                    {[
                      ['Videos', String(playlist.total)],
                      ['Duration', runtime > 0 ? formatRuntime(runtime) : '—'],
                      ['Language', languageName(first?.language_tag)],
                    ].map(([term, value]) => (
                      <div key={term} className="rounded-xl bg-muted px-4 py-3">
                        <dt className="text-xs text-muted-foreground">{term}</dt>
                        <dd className="text-lg font-medium">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex flex-wrap gap-3">
                    {first ? (
                      <Button asChild className="h-14 rounded-full px-7 text-lg font-bold">
                        <a
                          href={videoHash(first.id, playlist.id)}
                          onClick={(event) => {
                            // A modified click opens another tab; this tab plays nothing.
                            if (
                              event.button !== 0 ||
                              event.metaKey ||
                              event.ctrlKey ||
                              event.shiftKey ||
                              event.altKey
                            )
                              return;
                            startPlayAll(first.id, videoHash(first.id, playlist.id));
                          }}
                        >
                          <Play className="size-5 fill-current" aria-hidden="true" />
                          Play all
                        </a>
                      </Button>
                    ) : null}
                    <ShareButton title={playlist.title} url={null} />
                  </div>
                </div>
              </section>
              <section aria-labelledby="collection-videos" className="flex flex-col gap-4">
                <h2 id="collection-videos" className="text-xl font-semibold">
                  Videos
                </h2>
                {partial ? (
                  <div className="skeleton-in grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                    {Array.from({ length: 4 }, (_, index) => (
                      <div key={index} className="flex flex-col gap-2">
                        <Bone className="aspect-video w-full" />
                        <Bone className="h-4 w-2/3" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                    {videos.map((video) => (
                      <li key={video.id}>
                        <a
                          href={videoHash(video.id, playlist.id)}
                          className="group flex flex-col gap-1 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                        >
                          <Thumbnail video={video} runtime shareName={videoShareName(video.id)} />
                          <span className="mt-1 font-medium">{video.title}</span>
                          <EpisodePassage video={video} />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          );
        }}
      </LoadState>
    </>
  );
}

function VideoDetail({
  catalog,
  videoId,
  playlistId,
  onReadInBible,
}: {
  catalog: VideoCatalog;
  videoId: string;
  playlistId: number | null;
  onReadInBible: (passageId: string) => void;
}) {
  // The video comes from the cache when the previous screen loaded it, so the player is on
  // screen when the shared-element transition captures the new page. Its collection loads
  // separately: if a sibling video fails, only the related list goes missing.
  const [state, retry] = useLoad(videoQuery(catalog, videoId));
  const { data: collection = null } = useQuery({
    ...collectionQuery(catalog, playlistId ?? -1),
    enabled: playlistId !== null,
  });
  const backTitle = collection?.playlist.title;
  return (
    <>
      <BackLink
        href={
          playlistId === null
            ? formatHash({ destination: 'content', view: { kind: 'videos' } })
            : collectionHash(playlistId)
        }
      >
        {playlistId === null ? 'Videos' : (backTitle ?? 'Collection')}
      </BackLink>
      <LoadState
        state={state}
        retry={retry}
        label="Loading video…"
        subject="this video"
        offlineHint="watch this video"
        skeleton={<VideoSkeleton />}
        notFound={
          <NotFound
            title="Video not found"
            backHref={
              playlistId === null
                ? formatHash({ destination: 'content', view: { kind: 'videos' } })
                : collectionHash(playlistId)
            }
            backLabel={playlistId === null ? 'Videos' : 'Collection'}
          />
        }
      >
        {(video) => {
          const related = collection?.videos.filter((item) => item.id !== video.id) ?? [];
          const videos = collection?.videos ?? [];
          const index = videos.findIndex((item) => item.id === video.id);
          const next = index === -1 ? undefined : videos[index + 1];
          const passageId = primaryPassage(video);
          const meta = [
            collection?.playlist.title,
            passageId === null ? null : readableReference(passageId),
            formatRuntime(video.runtime),
          ].filter(Boolean);
          return (
            // Keyed by video: a related video from the same cached collection starts fresh,
            // without the last one's player error, share message, or expanded description.
            <div key={video.id} className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
              <article className="flex min-w-0 flex-col gap-4">
                <Player
                  video={video}
                  next={
                    next && playlistId !== null
                      ? { id: next.id, href: videoHash(next.id, playlistId) }
                      : null
                  }
                />
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h1 className="text-3xl font-bold tracking-tight">{video.title}</h1>
                    <p className="text-sm text-muted-foreground">{meta.join(' · ')}</p>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {passageId && parseUsfmReference(passageId) !== null ? (
                      <Button
                        variant="outline"
                        className="h-12 rounded-full px-5 text-base"
                        onClick={() => onReadInBible(passageId)}
                      >
                        <BookOpen aria-hidden="true" />
                        Read in Bible
                      </Button>
                    ) : null}
                    <ShareButton title={video.title ?? 'Video'} url={video.share_url ?? null} />
                  </div>
                </div>
                {video.description ? (
                  <ClampedText text={video.description} className="max-w-prose text-base/6" />
                ) : null}
              </article>
              {related.length > 0 ? (
                <aside aria-labelledby="related-videos" className="flex flex-col gap-4">
                  <h2 id="related-videos" className="text-xl font-semibold">
                    Related videos
                  </h2>
                  <ul className="flex flex-col gap-4">
                    {related.slice(0, 6).map((item) => (
                      <li key={item.id}>
                        <a
                          href={videoHash(item.id, playlistId)}
                          className="group grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                        >
                          <Thumbnail
                            video={item}
                            runtime
                            small
                            shareName={videoShareName(item.id)}
                          />
                          <span>
                            <span className="block font-medium">{item.title}</span>
                            <span className="text-sm text-muted-foreground">
                              {formatRuntime(item.runtime)}
                            </span>
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </aside>
              ) : null}
            </div>
          );
        }}
      </LoadState>
    </>
  );
}

/**
 * The video Play all is about to open. Its player starts on its own, and when it ends opens the
 * collection's next video, which plays the same way. Opening any video another way plays nothing.
 */
let playAllVideoId: string | null = null;

/** Arms Play all for a video, and disarms it if the viewer leaves before its player opens. */
function startPlayAll(id: string, href: string) {
  playAllVideoId = id;
  const abandon = () => {
    if (window.location.hash === href) return;
    window.removeEventListener('hashchange', abandon);
    if (playAllVideoId === id) playAllVideoId = null;
  };
  window.addEventListener('hashchange', abandon);
}

function Player({
  video,
  next = null,
}: {
  video: ContentLibraryVideo;
  /** The collection's next video, which Play all continues to. */
  next?: { id: string; href: string } | null;
}) {
  const [playingAll] = useState(() => playAllVideoId === video.id);
  useEffect(() => {
    if (playAllVideoId === video.id) playAllVideoId = null;
  }, [video.id]);
  const shareName = useSharedName(videoShareName(video.id), 'any');
  // Stream HLS through hls.js wherever Media Source works. Chrome now reports native HLS
  // support too, but its native playback can sit at 0:00 while "playing", so the browser's own
  // HLS is the fallback for browsers without Media Source, such as older iPhones.
  const [nativeHls] = useState(
    () =>
      !('MediaSource' in window || 'ManagedMediaSource' in window) &&
      document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '',
  );
  const files = video.playback_sources.filter(
    (source) => source.format === 'mp4' || source.format === 'webm',
  );
  const hls = video.playback_sources.find((source) => source.format === 'hls');
  // Everywhere but the native-HLS fallback, stream HLS through hls.js. The callback only changes
  // with the stream URL, so rerenders (such as a theme change) keep the stream and its position.
  const streamUrl = files.length === 0 && !nativeHls ? hls?.url : undefined;
  // A failed stream shows the error panel; Try again mounts a fresh player for another attempt.
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const attachStream = useCallback(
    (element: HTMLVideoElement | null) => {
      if (!element || streamUrl === undefined) return;
      let stream: { destroy(): void } | null = null;
      let detached = false;
      import('hls.js').then(
        ({ default: Hls }) => {
          if (detached) return;
          if (!Hls.isSupported()) {
            // Leave it to the browser rather than show a dead player.
            element.src = streamUrl;
            return;
          }
          const player = new Hls();
          player.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal && !detached) setFailed(true);
          });
          player.loadSource(streamUrl);
          player.attachMedia(element);
          stream = player;
        },
        () => {
          if (!detached) setFailed(true);
        },
      );
      return () => {
        detached = true;
        stream?.destroy();
      };
    },
    // Try again remounts the <video> (its key holds `attempt`), which attaches a new stream.
    [streamUrl],
  );
  if (files.length === 0 && hls === undefined) {
    return (
      <div className="relative">
        <Thumbnail video={video} runtime shareName={videoShareName(video.id)} />
        <p className="absolute inset-x-4 top-4 rounded-lg bg-black/65 px-3 py-2 text-sm text-white">
          This video has no source your browser can play.
        </p>
      </div>
    );
  }
  if (failed) {
    return (
      <ErrorState
        subject="this video"
        offlineHint="watch this video"
        retry={() => {
          setFailed(false);
          setAttempt((count) => count + 1);
        }}
        className="aspect-video w-full rounded-2xl border"
      />
    );
  }
  const lastSource = hls !== undefined && nativeHls ? hls.url : files.at(-1)?.url;
  return (
    <video
      key={`${video.id}:${attempt}`}
      style={shareName === undefined ? undefined : { viewTransitionName: shareName }}
      ref={attachStream}
      // A broken `src` set by the fallback above fails on the element itself.
      onError={() => setFailed(true)}
      autoPlay={playingAll}
      onEnded={
        playingAll && next !== null
          ? () => {
              startPlayAll(next.id, next.href);
              window.location.hash = next.href;
            }
          : undefined
      }
      controls
      playsInline
      poster={video.thumbnail?.url ?? undefined}
      aria-label={`Play ${video.title ?? 'video'}`}
      className="aspect-video w-full rounded-2xl bg-black"
    >
      {/* Sources fail one by one; the player is dead only once the last one fails. */}
      {files.map((source) => (
        <source
          key={source.url}
          src={source.url}
          type={`video/${source.format}`}
          onError={source.url === lastSource ? () => setFailed(true) : undefined}
        />
      ))}
      {hls !== undefined && nativeHls ? (
        <source
          src={hls.url}
          type="application/vnd.apple.mpegurl"
          onError={() => setFailed(true)}
        />
      ) : null}
    </video>
  );
}

export function Thumbnail({
  video,
  runtime = false,
  stacked = false,
  small = false,
  shareName,
  playerShare,
}: {
  video: ContentLibraryVideo | undefined;
  runtime?: boolean;
  stacked?: boolean;
  small?: boolean;
  /** `view-transition-name` it takes while it is the artwork that morphs (see `MorphFocus`). */
  shareName?: string;
  /** A second share name, used only when the morph starts from the link marked `origin`. */
  playerShare?: { name: string; origin: string };
}) {
  const ownName = useSharedName(shareName);
  const playerName = useSharedName(playerShare?.name, playerShare?.origin);
  const sharedName = ownName ?? playerName;
  const duration = runtime ? formatRuntime(video?.runtime) : '';
  return (
    <div className={stacked ? 'relative pt-2.5' : 'relative'}>
      {stacked ? (
        <>
          <span className="absolute inset-x-5 top-0 h-4 rounded-t-xl bg-muted" />
          <span className="absolute inset-x-2.5 top-1 h-4 rounded-t-xl bg-border" />
        </>
      ) : null}
      <div
        style={sharedName === undefined ? undefined : { viewTransitionName: sharedName }}
        className={cn(
          'relative aspect-video overflow-hidden rounded-xl bg-muted',
          sharedName !== undefined && 'shared-art',
        )}
      >
        {video?.thumbnail?.url ? (
          <img
            {...revealImage}
            src={video.thumbnail.url}
            alt=""
            loading="lazy"
            className="reveal-image size-full object-cover group-hover:brightness-90"
          />
        ) : null}
        {!small ? (
          <span className="absolute start-2 bottom-2 grid size-8 place-items-center rounded-full bg-black/80 text-white">
            <Play className="size-4 fill-current" aria-hidden="true" />
          </span>
        ) : null}
        {duration ? (
          <span className="absolute end-2 bottom-2 rounded-full bg-black/80 px-2 py-0.5 text-label text-white">
            {duration}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Share's labels, stacked so the button is always as wide as the longest one. */
const shareLabels = { idle: 'Share', copied: 'Link copied', failed: "Couldn't share" } as const;

function ShareButton({ title, url }: { title: string; url: string | null }) {
  const [result, setResult] = useState<keyof typeof shareLabels>('idle');
  async function share() {
    const link = url ?? window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title, url: link });
      } else {
        await navigator.clipboard.writeText(link);
        setResult('copied');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setResult('failed');
    }
  }
  return (
    <>
      {/* The result shows in the button itself, so the row beside it never moves. */}
      <Button
        variant="outline"
        aria-label="Share"
        className="h-12 rounded-full px-5 text-base"
        onClick={() => void share()}
      >
        <Share2 aria-hidden="true" />
        <span className="grid">
          {Object.entries(shareLabels).map(([key, label]) => (
            <span key={key} className={cn('[grid-area:1/1]', key !== result && 'invisible')}>
              {label}
            </span>
          ))}
        </span>
      </Button>
      <span role="status" className="sr-only">
        {result === 'idle' ? '' : shareLabels[result]}
      </span>
    </>
  );
}

function BackLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} className="inline-flex items-center gap-1 self-start text-sm hover:underline">
      <ChevronLeft className="size-4 rtl:rotate-180 shrink-0" aria-hidden="true" />
      {children}
    </a>
  );
}

function countLabel(playlist: CatalogPlaylist): string {
  return `${playlist.total} ${playlist.total === 1 ? 'video' : 'videos'}`;
}

const languageNames = new Intl.DisplayNames([navigator.language], { type: 'language' });

function languageName(tag: string | null | undefined): string {
  if (!tag) return '—';
  try {
    // `of` throws on a malformed tag.
    return languageNames.of(tag) ?? tag;
  } catch {
    return tag;
  }
}

function NotFound({
  title,
  backHref,
  backLabel,
}: {
  title: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <EmptyState
      icon={<CircleHelp aria-hidden="true" />}
      title={title}
      description="It may have been removed, or the link is out of date."
      action={
        <a href={backHref} className={outlinePill}>
          <ChevronLeft className="rtl:rotate-180" aria-hidden="true" />
          Back to {backLabel}
        </a>
      }
    />
  );
}

/** Placeholder for the collections grid, or for a collection's page with `detail`. */
function CollectionsSkeleton({ detail = false }: { detail?: boolean }) {
  return (
    <>
      <div className="grid items-start gap-6 md:grid-cols-2 md:gap-10">
        <Bone className="aspect-video w-full" />
        <div className="flex flex-col gap-3">
          {detail ? null : <Bone className="h-3 w-32" />}
          <Bone className="h-8 w-3/4" />
          <Bone className="h-4 w-full" />
          <Bone className="h-4 w-full" />
          <Bone className="h-4 w-2/3" />
          <Bone className="mt-2 h-14 w-48 rounded-full" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex flex-col gap-2">
            <Bone className="aspect-video w-full" />
            <Bone className="h-4 w-2/3" />
          </div>
        ))}
      </div>
    </>
  );
}

function VideoSkeleton() {
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-4">
        <Bone className="aspect-video w-full rounded-2xl" />
        <Bone className="h-8 w-1/2" />
        <Bone className="h-4 w-1/3" />
      </div>
      <div className="flex flex-col gap-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-3">
            <Bone className="aspect-video w-full" />
            <Bone className="h-4 w-3/4" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The passage an episode covers ("Genesis 1"); the API has no episode numbers. */
function EpisodePassage({ video }: { video: ContentLibraryVideo }) {
  const passageId = primaryPassage(video);
  if (passageId === null) return null;
  return <span className="text-sm text-muted-foreground">{readableReference(passageId)}</span>;
}
