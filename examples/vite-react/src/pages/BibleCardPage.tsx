import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { BibleCard } from '@youversion/platform-react-ui';
import { ExampleHeader, ExamplePage } from '@/components/example-header';
import { readableReference } from '@/components/passage-label';
import { SAMPLE_BIBLE_VERSION_ID } from '@/reader-command';
import { SegmentedControl } from '@/components/segmented-control';

const passages = ['JHN.3.16', 'PSA.23.1-3', 'ROM.8.28', 'JHN.1.1', 'GEN.1.8-9'] as const;
const NIV_BIBLE_VERSION_ID = 111;
function isAudioExample(id: string) {
  return id === 'JHN.1.1' || id === 'GEN.1.8-9';
}

const customAudioColors = {
  backgroundColor: '#3A3164',
  foregroundColor: '#FFF6C4',
  progressColor: '#FFC551',
  progressTrackColor: '#71638A',
};
const audioChoices = [
  { value: 'default', label: 'Default' },
  { value: 'custom', label: 'Custom colors' },
] as const;

/** The card's two widths: a sidebar-sized card and the component's default 700px. */
const sizes = [
  { value: 'small', label: 'Small', maxWidth: 360 },
  { value: 'large', label: 'Large', maxWidth: 700 },
] as const;

const backgrounds = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;

const pickerChoices = [
  { value: 'shown', label: 'Shown' },
  { value: 'hidden', label: 'Hidden' },
] as const;

/** Shows `BibleCard` beside the options a host app can set on it. */
export function BibleCardPage({ active }: { active: boolean }) {
  const [passage, setPassage] = useState<(typeof passages)[number]>(passages[0]);
  const [size, setSize] = useState<(typeof sizes)[number]>(sizes[1]);
  const [background, setBackground] = useState<(typeof backgrounds)[number]['value']>('light');
  const [showVersionPicker, setShowVersionPicker] = useState(true);
  const [customAudio, setCustomAudio] = useState(false);
  // The sample keeps visited screens mounted. Release playback when this screen is left.
  const versionId = isAudioExample(passage) ? NIV_BIBLE_VERSION_ID : SAMPLE_BIBLE_VERSION_ID;
  const audio = active && (customAudio ? customAudioColors : true);

  return (
    <ExamplePage>
      <ExampleHeader title="Bible Cards" />
      <div className="grid flex-1 gap-8 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <div className="flex min-h-[min(45.75rem,70dvh)] items-center justify-center overflow-hidden rounded-[2rem] bg-muted p-6 md:p-10">
          <div
            key={size.value}
            className="tab-panel flex w-full justify-center"
            style={{ maxWidth: size.maxWidth }}
          >
            <BibleCard
              reference={passage}
              key={versionId}
              defaultVersionId={versionId}
              audio={audio}
              background={background}
              showVersionPicker={showVersionPicker}
              maxWidth={size.maxWidth}
            />
          </div>
        </div>
        <section aria-labelledby="bible-card-options" className="flex flex-col gap-6">
          <h2 id="bible-card-options" className="text-xl font-semibold">
            Options
          </h2>
          <Option label="Passage">
            <div className="relative">
              <select
                aria-label="Passage"
                className="h-9 w-full cursor-pointer appearance-none rounded-full bg-muted ps-4 pe-12 text-sm font-semibold"
                value={passage}
                onChange={(event) => {
                  const next = passages.find((id) => id === event.currentTarget.value);
                  if (next) setPassage(next);
                }}
              >
                {passages.map((id) => (
                  <option key={id} value={id}>
                    {readableReference(id)}
                    {isAudioExample(id) ? ' (NIV)' : ''}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute end-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              />
            </div>
          </Option>
          <Option label="Size">
            <SegmentedControl
              aria-label="Card size"
              className="w-full"
              items={sizes.map(({ value, label }) => ({ value, label }))}
              value={size.value}
              onValueChange={(value) => {
                const next = sizes.find((entry) => entry.value === value);
                if (next) setSize(next);
              }}
            />
          </Option>
          <Option label="Background">
            <SegmentedControl
              aria-label="Card background"
              className="w-full"
              items={[...backgrounds]}
              value={background}
              onValueChange={(value) => {
                const next = backgrounds.find((entry) => entry.value === value);
                if (next) setBackground(next.value);
              }}
            />
          </Option>
          <Option label="Audio button">
            <SegmentedControl
              aria-label="Audio button colors"
              className="w-full"
              items={[...audioChoices]}
              value={customAudio ? 'custom' : 'default'}
              onValueChange={(value) => setCustomAudio(value === 'custom')}
            />
          </Option>
          <Option label="Version picker">
            <SegmentedControl
              aria-label="Version picker"
              className="w-full"
              items={[...pickerChoices]}
              value={showVersionPicker ? 'shown' : 'hidden'}
              onValueChange={(value) => setShowVersionPicker(value === 'shown')}
            />
          </Option>
        </section>
      </div>
    </ExamplePage>
  );
}

function Option({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-[11px]/none font-bold tracking-[0.16em] text-muted-foreground uppercase">
        {label}
      </p>
      {children}
    </div>
  );
}
