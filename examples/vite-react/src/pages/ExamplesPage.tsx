import { ChevronRight, SquarePlay } from 'lucide-react';
import type { ReactNode } from 'react';
import { DestinationPage } from '@/components/destination-page';
import { BibleCardIcon, VerseOfTheDayIcon } from '@/components/example-card-icons';
import { NavigationDemoPage } from '@/pages/NavigationDemoPage';
import type { ReaderCommand } from '@/reader-command';
import { formatHash, type ExampleId } from '@/routes';
import { SegmentedControl } from '@/components/segmented-control';
import { UnderlineTabs } from '@/components/underline-tabs';

const cards = [
  {
    id: 'votd',
    title: 'Verse of the day',
    description: 'Card and image, by date',
    icon: <VerseOfTheDayIcon />,
  },
  {
    id: 'bible-card',
    title: 'Bible Cards',
    description: 'Styled verse cards',
    icon: <BibleCardIcon />,
  },
  {
    id: 'video-cards',
    title: 'Video Cards',
    description: 'Find videos by verse reference',
    icon: <SquarePlay className="size-6 shrink-0 p-0.5" aria-hidden="true" />,
  },
] as const satisfies ReadonlyArray<{
  id: ExampleId;
  title: string;
  description: string;
  icon: ReactNode;
}>;

const exampleTypes = [
  { value: 'cards', label: 'Cards' },
  { value: 'navigation', label: 'Navigate' },
] as const;

/** The same choice as links for the desktop underline tabs. */
const exampleTabs = [
  { id: 'cards', label: 'Cards', href: formatHash({ destination: 'examples', exampleId: null }) },
  {
    id: 'navigation',
    label: 'Navigate',
    href: formatHash({ destination: 'examples', exampleId: 'navigation' }),
  },
] as const;

export function ExamplesPage({
  showNavigation,
  onReadInBible,
}: {
  showNavigation: boolean;
  onReadInBible: (command: ReaderCommand) => void;
}) {
  return (
    <DestinationPage title="Examples" wide>
      {/* Underline tabs on wide screens, the segmented pill on phones. */}
      <div className="hidden md:block">
        <UnderlineTabs
          label="Example type"
          tabs={exampleTabs}
          value={showNavigation ? 'navigation' : 'cards'}
        />
      </div>
      <SegmentedControl
        aria-label="Example type"
        className="self-start md:hidden"
        items={exampleTypes}
        value={showNavigation ? 'navigation' : 'cards'}
        onValueChange={(value) => {
          window.location.hash = formatHash({
            destination: 'examples',
            exampleId: value === 'navigation' ? 'navigation' : null,
          });
        }}
      />
      {showNavigation ? (
        <NavigationDemoPage onReadInBible={onReadInBible} />
      ) : (
        <ul className="grid gap-1 lg:grid-cols-3 lg:gap-6">
          {cards.map(({ id, title, description, icon }) => (
            <li key={id}>
              <a
                href={formatHash({ destination: 'examples', exampleId: id })}
                className="group flex min-h-12 items-center gap-2 rounded-xl px-2 py-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring lg:flex-col lg:items-start lg:gap-4 lg:rounded-3xl lg:bg-surface-primary lg:p-6 lg:hover:bg-accent"
              >
                <span className="shrink-0 lg:grid lg:size-12 lg:place-items-center lg:rounded-full lg:bg-background">
                  {icon}
                </span>
                <span className="flex-1">
                  <span className="block text-base/5 lg:text-xl/6 lg:font-semibold">{title}</span>
                  <span className="block text-xs/4 text-muted-foreground lg:mt-1 lg:text-sm/5">
                    {description}
                  </span>
                </span>
                <span className="flex items-center gap-1 text-xs">
                  <span className="hidden lg:inline">Open example</span>
                  <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </DestinationPage>
  );
}
