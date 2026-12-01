import { useState, type ReactNode } from 'react';
import { SegmentedControl } from '@onlymoein/liquidglass';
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

/** Number of dates in the carousel, starting today. */
const DAYS = 5;
/** Empty and error states take the shape of a card on the stack. */
const stackCardFrame = 'size-full rounded-[1.25rem] border border-dashed border-foreground/15';
/** Most images shown in the day's stack. */
const STACK_SIZE = 5;

const tabs = [
  { id: 'card', label: 'VOTD Card' },
  { id: 'image', label: 'VOTD Image' },
] as const;

type Tab = (typeof tabs)[number]['id'];

const cardSizes = [
  { value: 'default', label: 'Small' },
  { value: 'lg', label: 'Large' },
] as const;
type CardSize = (typeof cardSizes)[number]['value'];

/** The calendar day of the year (1–366) the verse-of-the-day API is keyed by. */
export function dayOfYear(date: Date): number {
  const start = Date.UTC(date.getFullYear(), 0, 0);
  const current = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((current - start) / 86_400_000);
}

export function VotdPage() {
  const [today] = useState(() => new Date());
  const [index, setIndex] = useState(0);
  const [tab, setTab] = useState<Tab>('image');
  const [cardSize, setCardSize] = useState<CardSize>('lg');
  const [selectedLanguage, setLanguage] = useState<Language>(languages[0]);
  const { tag: language, versionId } = selectedLanguage;
  const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index);
  const day = dayOfYear(date);
  const [state, retry] = useLoad(`votd:${day}:${language}`, async () => {
    const api = createApiClient();
    const languageRanges = [language];
    const votd = await new BibleClient(api).getVOTD(day, { language_ranges: languageRanges });
    const client = new ImagesClient(api);
    // The day's curated image leads the stack, followed by other verse art for its passage.
    const [curated, related] = await Promise.all([
      votd.image_id ? client.getImage(votd.image_id) : null,
      client.getImages({
        passage_id: votd.passage_id,
        language_ranges: languageRanges,
        page_size: STACK_SIZE,
      }),
    ]);
    const images: VerseImage[] = [];
    for (const image of [curated, ...related.data]) {
      if (image && !images.some(({ id }) => id === image.id)) images.push(image);
    }
    return { passageId: votd.passage_id, images: images.slice(0, STACK_SIZE) };
  });

  return (
    <ExamplePage>
      <ExampleHeader
        title="Verse of the day"
        actions={<LanguageMenu value={selectedLanguage} onChange={setLanguage} />}
      >
        <UnderlineTabs
          label="Verse of the day view"
          tabs={tabs}
          value={tab}
          onSelect={setTab}
          className="gap-6 text-[15px]"
        />
      </ExampleHeader>
      <div className="grid flex-1 items-center justify-items-center gap-12 lg:grid-cols-[30rem_27.5rem] lg:justify-center lg:gap-20">
        {tab === 'card' ? (
          <div
            key="card"
            className={`tab-panel flex w-full items-center ${cardSize === 'lg' ? 'max-w-[30rem]' : 'max-w-[22rem]'}`}
          >
            <VerseOfTheDay dayOfYear={day} versionId={versionId} size={cardSize} />
          </div>
        ) : (
          <CardStack key="image">
            {state.status === 'loading' ? (
              <div
                role="status"
                aria-label="Loading images"
                className="size-full animate-pulse rounded-[1.25rem] bg-muted"
              />
            ) : state.status === 'error' ? (
              <ErrorState
                subject="the artwork"
                offlineHint="load verse art"
                retry={retry}
                className={stackCardFrame}
              />
            ) : state.data.images.length === 0 ? (
              <EmptyState
                className={stackCardFrame}
                icon={<ImageOff aria-hidden="true" />}
                title="No artwork for this day"
                description="There isn't verse art for this passage yet. Try another day or language."
              />
            ) : (
              <ImageStack
                key={`${day}:${language}`}
                images={state.data.images}
                alt={`Verse of the day artwork for ${readableReference(state.data.passageId)}`}
              />
            )}
          </CardStack>
        )}
        <section
          aria-label="Date"
          className="flex w-full max-w-[27.5rem] flex-col items-center gap-5"
        >
          <div className="flex w-full flex-col gap-1.5">
            <p className="text-[11px]/none font-bold tracking-[0.16em] text-muted-foreground uppercase">
              Verse of the day
            </p>
            <h2 className="min-h-[1.5625rem] text-[1.5625rem]/none font-bold tracking-tight">
              {state.status === 'ready' ? (
                <PassageLabel passageId={state.data.passageId} versionId={versionId} spinner />
              ) : state.status === 'loading' ? (
                <ReferenceSpinner />
              ) : null}
            </h2>
          </div>
          {tab === 'card' ? (
            <SegmentedControl
              aria-label="Card size"
              className="demo-example-segments self-start"
              items={[...cardSizes]}
              value={cardSize}
              onValueChange={(value) => {
                const next = cardSizes.find((size) => size.value === value);
                if (next) setCardSize(next.value);
              }}
            />
          ) : null}
          <div className="flex w-full items-center justify-between rounded-full bg-muted p-1.5">
            <DateButton
              label="Previous day"
              disabled={index === 0}
              onClick={() => setIndex(index - 1)}
            >
              <ChevronLeft className="size-5 rtl:rotate-180" aria-hidden="true" />
            </DateButton>
            <p aria-live="polite" className="text-base font-medium">
              <time dateTime={date.toISOString().slice(0, 10)}>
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
                  className={`size-2 rounded-full ${dot === index ? 'bg-foreground' : 'bg-muted-foreground/40'}`}
                />
              ))}
            </span>
            <span className="text-[13px] text-muted-foreground">
              {index + 1} of {DAYS}
            </span>
          </div>
        </section>
      </div>
    </ExamplePage>
  );
}

/** The area the image deck sits in: tall enough for 9:16 wallpapers, with room for controls. */
function CardStack({ children }: { children: ReactNode }) {
  return (
    <div className="tab-panel mb-10 h-[min(40rem,72dvh)] w-full max-w-[30rem] p-5">{children}</div>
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
