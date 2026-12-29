import { useId, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react';
import {
  BibleClient,
  ImagesClient,
  VerseOfTheDay,
  type VerseImage,
} from '@youversion/platform-react-ui';
import { createApiClient } from '@/api-client';
import { EmptyState, ErrorState } from '@/components/empty-state';
import { ExampleHeader, ExamplePage } from '@/components/example-header';
import { ImageStack } from '@/components/image-stack';
import { useLoad } from '@/components/load-state';
import { LanguageMenu } from '@/components/language-menu';
import { languages, type Language } from '@/languages';
import { PassageLabel, readableReference, ReferenceSpinner } from '@/components/passage-label';
import { UnderlineTabs } from '@/components/underline-tabs';
import { SegmentedControl } from '@/components/segmented-control';

/** Number of dates in the carousel, starting today. */
const DAYS = 5;
/** Empty and error states take the shape of a card on the stack. */
const stackCardFrame = 'size-full rounded-artwork border border-dashed border-foreground/15';
/** Most images shown in the day's stack. */
const STACK_SIZE = 5;

const tabs = [
  { id: 'card', label: 'Card' },
  { id: 'image', label: 'Image' },
] as const;

type Tab = (typeof tabs)[number]['id'];

interface TabPanel {
  readonly id: string;
  readonly role: 'tabpanel';
  readonly 'aria-label': string | undefined;
}

const cardSizes = [
  { value: 'default', label: 'Small' },
  { value: 'lg', label: 'Large' },
] as const;
type CardSize = (typeof cardSizes)[number]['value'];

/** The calendar day of the year (1–366) the verse-of-the-day API is keyed by. */
function dayOfYear(date: Date): number {
  const start = Date.UTC(date.getFullYear(), 0, 0);
  const current = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((current - start) / 86_400_000);
}

export function VotdPage() {
  const [today] = useState(() => new Date());
  const [index, setIndex] = useState(0);
  const [tab, setTab] = useState<Tab>('card');
  const panelId = useId();
  const panel: TabPanel = {
    id: panelId,
    role: 'tabpanel',
    'aria-label': tabs.find(({ id }) => id === tab)?.label,
  };
  const [cardSize, setCardSize] = useState<CardSize>('lg');
  const [selectedLanguage, setLanguage] = useState<Language>(languages[0]);
  const { tag: language, versionId } = selectedLanguage;
  const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index);
  const day = dayOfYear(date);
  // The card looks up the day's verse without a language filter, so the label does too: both
  // name the same passage, and the label doesn't wait on (or fail with) the artwork.
  const [votd, retryVotd] = useLoad({
    queryKey: ['votd', day],
    queryFn: () => new BibleClient(createApiClient()).getVOTD(day),
  });
  const passageId = votd.status === 'ready' ? votd.data.passage_id : null;
  const [state, retry] = useLoad({
    queryKey: ['votd-art', day, language, passageId],
    enabled: passageId !== null,
    queryFn: async () => {
      if (passageId === null) return [];
      const api = createApiClient();
      const languageRanges = [language];
      const client = new ImagesClient(api);
      // The day's curated image in this language leads the stack, when it shows the same
      // passage, followed by other verse art for the passage.
      const [curated, related] = await Promise.all([
        new BibleClient(api)
          .getVOTD(day, { language_ranges: languageRanges })
          .then((localized) =>
            localized.image_id && localized.passage_id === passageId
              ? client.getImage(localized.image_id)
              : null,
          )
          // The curated image is optional; without it the passage's other art still shows.
          .catch(() => null),
        client.getImages({
          passage_id: passageId,
          language_ranges: languageRanges,
          page_size: STACK_SIZE,
        }),
      ]);
      const images: VerseImage[] = [];
      for (const image of [curated, ...related.data]) {
        if (image && !images.some(({ id }) => id === image.id)) images.push(image);
      }
      return images.slice(0, STACK_SIZE);
    },
  });
  const artwork = votd.status === 'error' ? votd : state;
  const retryArtwork = votd.status === 'error' ? retryVotd : retry;

  return (
    <ExamplePage>
      <span role="status" className="sr-only">
        {tab === 'image' && artwork.status === 'loading' && 'Loading images'}
      </span>
      <ExampleHeader
        title="Verse of the day"
        actions={<LanguageMenu value={selectedLanguage} onChange={setLanguage} />}
      >
        <UnderlineTabs
          label="Verse of the day view"
          tabs={tabs}
          value={tab}
          onSelect={setTab}
          panelId={panelId}
          className="gap-6 text-[15px]"
        />
      </ExampleHeader>
      <div className="grid flex-1 items-center justify-items-center gap-12 lg:grid-cols-[minmax(0,30rem)_minmax(0,27.5rem)] lg:justify-center lg:gap-10 xl:gap-20">
        {tab === 'card' ? (
          <div
            key="card"
            {...panel}
            // On phones the date controls sit under the card, so its slot keeps a typical
            // verse's height while the card loads (the loading card is shorter) and the
            // controls don't jump when the verse arrives.
            className={cn(
              'tab-panel flex w-full items-center',
              cardSize === 'lg' ? 'max-w-120 max-lg:min-h-68' : 'max-w-88 max-lg:min-h-54',
            )}
          >
            <VerseOfTheDay dayOfYear={day} versionId={versionId} size={cardSize} />
          </div>
        ) : (
          <CardStack key="image" panel={panel}>
            {artwork.status === 'loading' ? (
              <div className="size-full rounded-artwork bg-muted motion-safe:animate-pulse" />
            ) : artwork.status === 'error' ? (
              <ErrorState
                subject="the artwork"
                offlineHint="load verse art"
                retry={retryArtwork}
                className={stackCardFrame}
              />
            ) : artwork.data.length === 0 ? (
              <EmptyState
                className={stackCardFrame}
                icon={<ImageOff aria-hidden="true" />}
                title="No artwork for this day"
                description="There isn't verse art for this passage yet. Try another day or language."
              />
            ) : (
              <ImageStack
                key={`${day}:${language}`}
                images={artwork.data}
                alt={`Verse of the day artwork for ${readableReference(passageId ?? '')}`}
              />
            )}
          </CardStack>
        )}
        <section aria-label="Date" className="flex w-full max-w-110 flex-col items-center gap-5">
          <div className="flex w-full flex-col gap-1.5">
            <p className="text-label/none font-bold tracking-[0.16em] text-muted-foreground uppercase">
              Verse of the day
            </p>
            <h2 className="min-h-6.25 text-card-title/none font-bold tracking-tight">
              {passageId !== null ? (
                <PassageLabel passageId={passageId} versionId={versionId} spinner />
              ) : votd.status === 'loading' ? (
                <ReferenceSpinner />
              ) : null}
            </h2>
          </div>
          {/* On wide screens the Image tab keeps the size control's slot, hidden, so the date
              controls beside the deck stay put when the tab changes. */}
          <div
            className={cn('self-start', tab !== 'card' && 'invisible max-lg:hidden')}
            inert={tab === 'card' ? undefined : true}
          >
            <SegmentedControl
              aria-label="Card size"
              items={[...cardSizes]}
              value={cardSize}
              onValueChange={(value) => {
                const next = cardSizes.find((size) => size.value === value);
                if (next) setCardSize(next.value);
              }}
            />
          </div>
          <div className="flex w-full items-center justify-between rounded-full bg-muted p-1.5">
            <DateButton
              label="Previous day"
              disabled={index === 0}
              onClick={() => setIndex(index - 1)}
            >
              <ChevronLeft className="size-5 rtl:rotate-180" aria-hidden="true" />
            </DateButton>
            <p aria-live="polite" className="text-base font-medium">
              {/* The local calendar date (YYYY-MM-DD); toISOString would give the UTC one. */}
              <time dateTime={date.toLocaleDateString('sv-SE')}>
                {date.toLocaleDateString(language, { month: 'short', day: 'numeric' })}
              </time>
            </p>
            <DateButton
              label="Next day"
              disabled={index === DAYS - 1}
              onClick={() => setIndex(index + 1)}
            >
              <ChevronRight className="size-5 rtl:rotate-180" aria-hidden="true" />
            </DateButton>
          </div>
          <div className="flex items-center gap-3">
            <span className="flex gap-2" aria-hidden="true">
              {Array.from({ length: DAYS }, (_, dot) => (
                <span
                  key={dot}
                  className={cn(
                    'size-2 rounded-full',
                    dot === index ? 'bg-foreground' : 'bg-muted-foreground/40',
                  )}
                />
              ))}
            </span>
            <span className="text-caption text-muted-foreground">
              {index + 1} of {DAYS}
            </span>
          </div>
        </section>
      </div>
    </ExamplePage>
  );
}

/** The area the image deck sits in: tall enough for 9:16 wallpapers, with room for controls. */
function CardStack({ panel, children }: { panel: TabPanel; children: ReactNode }) {
  return (
    <div {...panel} className="tab-panel mb-10 h-[min(40rem,72dvh)] w-full max-w-120 p-5">
      {children}
    </div>
  );
}

function DateButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-10 place-items-center rounded-full bg-background hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40"
    >
      {children}
    </button>
  );
}
