import { useRef, useState, type FormEvent } from 'react';
import { Dialog } from 'radix-ui';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  CircleX,
  ImageOff,
  LoaderCircle,
  Search,
  SearchX,
  Share2,
  X,
} from 'lucide-react';
import {
  BibleCard,
  ImagesClient,
  SearchClient,
  getHttpStatus,
  parseUsfmReference,
  type Collection,
  type VerseImage,
} from '@youversion/platform-react-ui';
import { createApiClient } from '@/api-client';
import { ContentTabs } from '@/components/content-tabs';
import { Bone, revealImage } from '@/components/load-state';
import { EmptyState, ErrorState, outlinePill } from '@/components/empty-state';
import { DestinationPage } from '@/components/destination-page';
import { LanguageMenu } from '@/components/language-menu';
import { readableReference } from '@/components/passage-label';
import { Button } from '@/components/ui/button';
import { languages, versionForLanguage, type Language } from '@/languages';
import { formatHash } from '@/routes';

const LIST_PAGE_SIZE = 12;

function imageUrl(image: VerseImage, size: 'card' | 'full'): string {
  const url = new URL(image.image_url);
  url.searchParams.set('size', size);
  return url.toString();
}

async function loadImages(
  query: string,
  pageToken: string | null,
  language: Language,
): Promise<Collection<VerseImage>> {
  const api = createApiClient();
  const images = new ImagesClient(api);
  if (!query || parseUsfmReference(query) !== null) {
    return images.getImages({
      passage_id: query || undefined,
      language_ranges: [language.tag],
      page_size: LIST_PAGE_SIZE,
      page_token: pageToken,
    });
  }
  // Search keeps to the language of the Bible version it searches.
  const results = await new SearchClient(api).searchImages(query, language.versionId, {
    pageSize: LIST_PAGE_SIZE,
    pageToken: pageToken ?? undefined,
  });
  return {
    data: await Promise.all(results.images.map((hit) => images.getImage(hit.id))),
    next_page_token: results.nextPageToken,
  };
}

export function ImagesPage({
  imageId,
  active,
  onReadInBible,
}: {
  imageId: string | null;
  active: boolean;
  onReadInBible: (passageId: string, versionId: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [request, setRequest] = useState<{ query: string; language: Language }>({
    query: '',
    language: languages[0],
  });
  // The full-size artwork can fail on its own after the details load; Try again reloads it.
  const [brokenArtwork, setBrokenArtwork] = useState<string | null>(null);
  const [artworkAttempt, setArtworkAttempt] = useState(0);
  // Share feedback belongs to the image it was for, so it clears when another image opens.
  const [action, setAction] = useState<{ imageId: string; message: string } | null>(null);
  const opener = useRef<HTMLAnchorElement | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);

  // List pages and image details go through the shared query cache, so revisiting a search or
  // reopening an image doesn't request it again. A new search or language is a new list.
  const list = useInfiniteQuery({
    queryKey: ['images', request.language.tag, request.query],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      loadImages(request.query, pageParam, request.language),
    initialPageParam: null,
    getNextPageParam: (page) => page.next_page_token,
  });
  const items = [
    ...new Map(
      (list.data?.pages ?? []).flatMap((page) => page.data).map((image) => [image.id, image]),
    ).values(),
  ];
  const loading = list.isFetching;
  // A first page that fails replaces the gallery; a later page that fails offers Try again in
  // the Load more slot, where the reader is looking.
  const listFailed = list.isError && !list.isFetching && !list.isFetchNextPageError;
  // The last image opened stays in the viewer while it closes, so the exit animation shows it
  // rather than the loading placeholder.
  const [lastImageId, setLastImageId] = useState(imageId);
  if (imageId !== null && imageId !== lastImageId) setLastImageId(imageId);
  const shownId = imageId ?? lastImageId;
  const detail = useQuery({
    queryKey: ['image', shownId],
    queryFn: () => new ImagesClient(createApiClient()).getImage(shownId ?? ''),
    enabled: shownId !== null,
  });
  const actionMessage = action?.imageId === shownId ? action.message : '';

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRequest({ ...request, query: query.trim() });
  }

  function closeViewer() {
    window.location.hash = formatHash({
      destination: 'content',
      view: { kind: 'images', imageId: null },
    });
  }

  async function share(image: VerseImage) {
    const url = imageUrl(image, 'full');
    try {
      if (navigator.share) {
        await navigator.share({ title: readableReference(image.passage_id), url });
      } else {
        await navigator.clipboard.writeText(url);
        setAction({ imageId: image.id, message: 'Image link copied' });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setAction({ imageId: image.id, message: 'Could not share this image. Please try again.' });
    }
  }

  // An image opened from the gallery shows at once from the list, so it can morph into the viewer.
  const selected =
    (shownId === null ? null : detail.data) ?? items.find((image) => image.id === shownId) ?? null;
  const viewerOpen = active && imageId !== null;
  // The card starts in the image's language when the demo has a Bible in it. A version picked
  // in the card applies to that image, and Read in Bible opens the version the card shows.
  const [pickedVersion, setPickedVersion] = useState<{ imageId: string; versionId: number }>();
  const cardVersionId =
    selected === null
      ? request.language.versionId
      : pickedVersion?.imageId === selected.id
        ? pickedVersion.versionId
        : (versionForLanguage(selected.language_tag) ?? request.language.versionId);

  return (
    <DestinationPage title="Content" wide>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <ContentTabs current="images" />
        {/* The 48px controls hang 9px above and below the 30px tabs, so the row stays the tabs'
            height: the tabs sit where Videos and Examples put them, and the controls center on
            them. */}
        <div className="flex w-full gap-2 sm:-my-[9px] sm:w-auto">
          <LanguageMenu
            value={request.language}
            onChange={(language) => setRequest({ ...request, language })}
          />
          <form
            role="search"
            onSubmit={search}
            className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full border px-3 focus-within:ring-2 focus-within:ring-ring sm:w-90 sm:flex-none"
          >
            <Button
              type="submit"
              size="icon-sm"
              variant="ghost"
              className="rounded-full"
              aria-label="Search images"
            >
              <Search aria-hidden="true" />
            </Button>
            <input
              ref={searchInput}
              aria-label="Search by verse reference"
              placeholder="Search by verse reference"
              className="min-w-0 flex-1 bg-transparent text-base outline-none"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => {
                  setQuery('');
                  if (request.query) setRequest({ ...request, query: '' });
                  searchInput.current?.focus();
                }}
              >
                <CircleX className="size-5" aria-hidden="true" />
              </button>
            ) : null}
          </form>
        </div>
      </div>
      {listFailed ? (
        <ErrorState
          subject="images"
          offlineHint="browse verse images"
          retry={() => void list.refetch()}
        />
      ) : null}
      <span role="status" className="sr-only">
        {loading && (items.length === 0 ? 'Loading images' : 'Loading more images')}
      </span>
      {loading && items.length === 0 ? (
        <div className="skeleton-in grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4 xl:grid-cols-6">
          {Array.from({ length: 12 }, (_, index) => (
            <div key={index} className="flex flex-col gap-2">
              <Bone className="aspect-square w-full rounded-lg" />
              <Bone className="h-3 w-1/2 rounded-full" />
            </div>
          ))}
        </div>
      ) : null}
      {!loading && !listFailed && items.length === 0 ? (
        <EmptyState
          icon={<SearchX aria-hidden="true" />}
          title={request.query ? `No images for “${request.query}”` : 'No images yet'}
          description="Try a verse reference like JHN.3.16, or a word like “hope”."
          action={
            request.query ? (
              <button
                type="button"
                className={outlinePill}
                onClick={() => {
                  setQuery('');
                  setRequest({ ...request, query: '' });
                }}
              >
                Clear search
              </button>
            ) : undefined
          }
        />
      ) : null}
      <ul
        aria-label="Verse images"
        className="load-in grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4 xl:grid-cols-6"
      >
        {items.map((image) => (
          <li key={image.id}>
            <a
              href={formatHash({
                destination: 'content',
                view: { kind: 'images', imageId: image.id },
              })}
              onClick={(event) => {
                opener.current = event.currentTarget;
              }}
              className="group flex flex-col gap-2 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
              aria-label={`View image for ${readableReference(image.passage_id)}`}
            >
              <span className="block rounded-lg bg-muted">
                <img
                  {...revealImage}
                  src={imageUrl(image, 'card')}
                  alt=""
                  loading="lazy"
                  className="reveal-image aspect-square w-full rounded-lg border object-contain group-hover:brightness-90"
                />
              </span>
              <span className="flex items-center gap-1.5 text-xs font-medium">
                <BookOpen className="size-4 shrink-0" aria-hidden="true" />
                {readableReference(image.passage_id)}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {loading && items.length > 0 ? (
        // Same height as Load more images, so the page doesn't jump while the next page loads.
        <div className="flex h-9 items-center justify-center">
          <LoaderCircle className="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      ) : !loading && !listFailed && list.hasNextPage ? (
        <Button
          variant="outline"
          className="self-center rounded-full"
          onClick={() => void list.fetchNextPage()}
        >
          {list.isFetchNextPageError ? "Couldn't load more. Try again" : 'Load more images'}
        </Button>
      ) : null}
      <Dialog.Root
        open={viewerOpen}
        onOpenChange={(open) => {
          if (!open) closeViewer();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="viewer-overlay fixed inset-0 z-40 bg-black/55" />
          <Dialog.Content
            className="viewer-dialog fixed inset-x-3 top-1/2 z-50 mx-auto grid max-h-[calc(100dvh-2rem)] max-w-5xl -translate-y-1/2 gap-6 overflow-auto rounded-[calc(var(--radius-xl)+1.25rem)] bg-background p-5 text-foreground shadow-2xl outline-none md:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] md:gap-10 md:rounded-[calc(var(--radius-xl)+2rem)] md:p-8"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (active)
                (opener.current?.isConnected ? opener.current : searchInput.current)?.focus();
            }}
          >
            {selected ? (
              // A square frame keeps the layout steady; the artwork sits inside it at its own
              // proportions, with its own rounded corners.
              brokenArtwork === selected.id ? (
                <ErrorState
                  subject="the artwork"
                  offlineHint="view this artwork"
                  retry={() => {
                    setBrokenArtwork(null);
                    setArtworkAttempt((count) => count + 1);
                  }}
                  className="aspect-square w-full rounded-xl border"
                />
              ) : (
                <div className="relative aspect-square w-full rounded-xl bg-muted">
                  <img
                    key={`${selected.id}:${artworkAttempt}`}
                    onError={() => setBrokenArtwork(selected.id)}
                    src={imageUrl(selected, 'full')}
                    alt={`Verse artwork for ${readableReference(selected.passage_id)}`}
                    width={selected.width}
                    height={selected.height}
                    className="absolute inset-0 m-auto max-h-full size-auto max-w-full rounded-xl"
                  />
                </div>
              )
            ) : detail.isError ? null : (
              <Bone className="aspect-square rounded-xl" />
            )}
            <div className="flex min-w-0 flex-col gap-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Dialog.Title className="text-xl font-semibold">Verse image</Dialog.Title>
                  <Dialog.Description className="mt-1 text-sm text-muted-foreground">
                    {selected?.attribution ? `Artwork ${selected.attribution}` : 'Image details'}
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <Button
                    size="icon-lg"
                    variant="secondary"
                    className="rounded-full"
                    aria-label="Close image viewer"
                  >
                    <X aria-hidden="true" />
                  </Button>
                </Dialog.Close>
              </div>
              <span role="status" className="sr-only">
                {selected === null && !detail.isError && 'Loading image'}
              </span>
              {selected === null && !detail.isError ? (
                <div className="skeleton-in flex flex-col gap-5">
                  <div className="flex flex-col gap-3">
                    <Bone className="h-3 w-32" />
                    <Bone className="h-9 w-28 rounded-full" />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Bone className="h-4 w-full" />
                    <Bone className="h-4 w-full" />
                    <Bone className="h-4 w-2/3" />
                  </div>
                  <div className="flex gap-3 pt-4">
                    <Bone className="h-12 flex-1 rounded-full" />
                    <Bone className="h-12 w-28 rounded-full" />
                  </div>
                </div>
              ) : null}
              {selected === null && detail.isError ? (
                getHttpStatus(detail.error) === 404 ? (
                  <EmptyState
                    icon={<ImageOff aria-hidden="true" />}
                    title="Image not found"
                    description="This image may have been removed, or the link is out of date."
                  />
                ) : (
                  <ErrorState
                    subject="this image"
                    offlineHint="view this image"
                    retry={() => void detail.refetch()}
                  />
                )
              ) : null}
              {selected ? (
                <>
                  <h3 className="-mb-2 text-label font-bold tracking-widest text-muted-foreground uppercase">
                    Verses in this image
                  </h3>
                  {parseUsfmReference(selected.passage_id) !== null ? (
                    // Starts in the image's own language when the demo has a Bible in it;
                    // the version picker lets the reader switch. The wrapper keeps the card
                    // at its content height instead of growing to fill the column. On phones,
                    // where the actions sit under it, it keeps a typical verse's height while
                    // it loads, so Read in Bible and Share don't jump when the verse arrives.
                    <div className="max-md:min-h-64">
                      <BibleCard
                        key={selected.id}
                        reference={selected.passage_id}
                        versionId={cardVersionId}
                        onVersionChange={(versionId) =>
                          setPickedVersion({ imageId: selected.id, versionId })
                        }
                        showVersionPicker
                        maxWidth="100%"
                      />
                    </div>
                  ) : null}
                  <div className="mt-auto flex flex-wrap gap-3 pt-4">
                    <Button
                      className="h-12 flex-1 rounded-full text-base font-bold"
                      disabled={parseUsfmReference(selected.passage_id) === null}
                      onClick={() => onReadInBible(selected.passage_id, cardVersionId)}
                    >
                      <BookOpen aria-hidden="true" />
                      Read in Bible
                    </Button>
                    <Button
                      className="h-12 rounded-full text-base"
                      variant="outline"
                      onClick={() => void share(selected)}
                    >
                      <Share2 aria-hidden="true" />
                      Share
                    </Button>
                  </div>
                  <p role="status" className="text-sm text-muted-foreground">
                    {actionMessage}
                  </p>
                </>
              ) : null}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </DestinationPage>
  );
}
