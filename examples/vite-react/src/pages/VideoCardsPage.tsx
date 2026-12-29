import { useState, type FormEvent } from 'react';
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import { CircleX, LoaderCircle, Search, SearchX, SquarePlay } from 'lucide-react';
import { getHttpStatus, type ContentLibraryVideo } from '@youversion/platform-react-ui';
import { EmptyState, outlinePill } from '@/components/empty-state';
import { ExampleHeader, ExamplePage } from '@/components/example-header';
import { Bone, LoadState, type Load } from '@/components/load-state';
import { PassageLabel } from '@/components/passage-label';
import { Thumbnail } from '@/pages/VideosPage';
import { formatHash } from '@/routes';
import { cn } from '@/lib/utils';
import {
  createVideoCatalog,
  formatRuntime,
  primaryPassage,
  type VideoSearchPage,
} from '@/video-catalog';

const videoHash = (videoId: string) =>
  formatHash({ destination: 'content', view: { kind: 'video', videoId, playlistId: null } });

/** One-tap searches for the empty state: a chapter, a verse, and a book. */
const suggestions = ['Luke 15', 'John 3:16', 'Jeremiah'];

/** Video Cards example: find videos for a verse reference and preview one as a card. */
export function VideoCardsPage() {
  const [catalog] = useState(createVideoCatalog);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Each page reads a few API pages; Load more continues from the cursor until it runs out.
  const results = useInfiniteQuery<
    VideoSearchPage,
    Error,
    InfiniteData<VideoSearchPage, string | null>,
    readonly unknown[],
    string | null
  >({
    queryKey: ['video-cards', query],
    queryFn: ({ pageParam }) => catalog.search(query ?? '', pageParam),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextPageToken,
    enabled: query !== null,
  });
  const state: Load<readonly ContentLibraryVideo[]> = results.data
    ? { status: 'ready', data: results.data.pages.flatMap((page) => page.videos) }
    : results.status === 'error' && results.fetchStatus === 'idle'
      ? { status: 'error', notFound: getHttpStatus(results.error) === 404 }
      : { status: 'loading' };
  const retry = () => void results.refetch();
  const loadMore = results.hasNextPage ? (
    results.isFetchingNextPage ? (
      // Same height as the button, so the list doesn't jump while the next page loads.
      <div className="flex h-9 items-center justify-center">
        <LoaderCircle className="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    ) : (
      <button
        type="button"
        className={cn(outlinePill, 'self-center')}
        onClick={() => void results.fetchNextPage()}
      >
        {results.isFetchNextPageError ? 'Try again' : 'Load more videos'}
      </button>
    )
  ) : null;

  function run(next: string) {
    setSelectedId(null);
    setQuery(next);
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = input.trim();
    if (next) run(next);
  }

  return (
    <ExamplePage>
      <span role="status" className="sr-only">
        {results.isFetchingNextPage && 'Finding more videos'}
      </span>
      <ExampleHeader
        title="Video Cards"
        actions={
          <form
            role="search"
            onSubmit={search}
            className="flex h-12 w-full items-center gap-2 rounded-full border px-3 focus-within:ring-2 focus-within:ring-ring sm:w-90"
          >
            <button
              type="submit"
              aria-label="Search videos"
              className="grid size-8 place-items-center"
            >
              <Search className="size-5" aria-hidden="true" />
            </button>
            <input
              aria-label="Search by verse or topic"
              placeholder="Search a verse or topic"
              className="min-w-0 flex-1 bg-transparent text-base outline-none"
              value={input}
              onChange={(event) => setInput(event.target.value)}
            />
            {input ? (
              <button
                type="button"
                aria-label="Clear search"
                className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                onClick={(event) => {
                  setInput('');
                  setQuery(null);
                  setSelectedId(null);
                  event.currentTarget.form?.querySelector('input')?.focus();
                }}
              >
                <CircleX className="size-5" aria-hidden="true" />
              </button>
            ) : null}
          </form>
        }
      />
      {query === null ? (
        <EmptyState
          className="flex-1"
          icon={<SquarePlay aria-hidden="true" />}
          title="Find videos for a verse or topic"
          description="Search a passage or a topic, or start with one of these."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className={outlinePill}
                  onClick={() => {
                    setInput(suggestion);
                    run(suggestion);
                  }}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          }
        />
      ) : (
        <LoadState
          state={state}
          retry={retry}
          label="Finding videos…"
          subject="videos"
          offlineHint="find videos"
          skeleton={
            <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_25rem]">
              <Bone className="aspect-video w-full rounded-2xl" />
              <div className="flex flex-col gap-3">
                <Bone className="h-6 w-24" />
                {Array.from({ length: 3 }, (_, index) => (
                  <Bone key={index} className="h-16 w-full" />
                ))}
              </div>
            </div>
          }
        >
          {(videos) => {
            const selected = videos.find((video) => video.id === selectedId) ?? videos[0];
            if (!selected) {
              return (
                <EmptyState
                  icon={<SearchX aria-hidden="true" />}
                  title={`No videos for “${query}”`}
                  description={
                    results.hasNextPage
                      ? 'None in the first results yet. There are more to look through.'
                      : 'Try a whole chapter, such as Luke 15, or a topic like creation.'
                  }
                  action={
                    results.hasNextPage ? (
                      loadMore
                    ) : (
                      <button
                        type="button"
                        className={outlinePill}
                        onClick={() => {
                          setInput('');
                          setQuery(null);
                        }}
                      >
                        Clear search
                      </button>
                    )
                  }
                />
              );
            }
            return (
              <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_25rem]">
                <VideoCard video={selected} />
                <section aria-labelledby="video-card-options" className="flex flex-col gap-4">
                  <h2 id="video-card-options" className="text-xl/tight font-medium">
                    Options
                  </h2>
                  <ul className="flex flex-col gap-2" aria-label="Videos for this reference">
                    {videos.map((video) => (
                      <li key={video.id}>
                        <button
                          type="button"
                          aria-pressed={video.id === selected.id}
                          onClick={() => setSelectedId(video.id)}
                          className="grid w-full grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-3 rounded-xl p-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-muted"
                        >
                          <Thumbnail video={video} small />
                          <span>
                            <span className="block font-medium">{video.title}</span>
                            <span className="text-sm text-muted-foreground">
                              {formatRuntime(video.runtime)}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {loadMore}
                </section>
              </div>
            );
          }}
        </LoadState>
      )}
    </ExamplePage>
  );
}

function VideoCard({ video }: { video: ContentLibraryVideo }) {
  const passageId = primaryPassage(video);
  return (
    <article className="flex min-w-0 flex-col gap-2.5">
      <a
        href={videoHash(video.id)}
        aria-label={`Watch ${video.title ?? 'video'}`}
        className="group rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        <Thumbnail video={video} runtime />
      </a>
      <h2 className="text-card-title/none font-bold tracking-tight">{video.title}</h2>
      {passageId ? (
        <p className="text-caption/tight text-muted-foreground">
          Related to <PassageLabel passageId={passageId} />
        </p>
      ) : null}
    </article>
  );
}
