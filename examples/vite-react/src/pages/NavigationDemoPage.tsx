import { ChevronRight } from 'lucide-react';
import { SAMPLE_BIBLE_VERSION_ID, type ReaderCommand } from '@/reader-command';

const presets = [
  {
    label: 'John 3:16',
    description: 'Full chapter, scrolled to the verse',
    command: {
      kind: 'show-passage',
      passageId: 'JHN.3.16',
      versionId: SAMPLE_BIBLE_VERSION_ID,
      showsFullChapter: true,
    },
  },
  {
    label: 'John 3:16',
    description: 'Focused',
    command: {
      kind: 'focus-passage',
      passageId: 'JHN.3.16',
      versionId: SAMPLE_BIBLE_VERSION_ID,
    },
  },
  {
    label: 'Psalm 118:1',
    description: 'Focused',
    command: {
      kind: 'focus-passage',
      passageId: 'PSA.118.1',
      versionId: SAMPLE_BIBLE_VERSION_ID,
    },
  },
  {
    label: 'Psalm 119:105',
    description: 'Full chapter, scrolled to the verse',
    command: {
      kind: 'show-passage',
      passageId: 'PSA.119.105',
      versionId: SAMPLE_BIBLE_VERSION_ID,
      showsFullChapter: true,
    },
  },
  {
    label: 'Romans 8:28',
    description: 'Just the verse range',
    command: {
      kind: 'show-passage',
      passageId: 'ROM.8.28',
      versionId: SAMPLE_BIBLE_VERSION_ID,
      showsFullChapter: false,
    },
  },
  {
    label: 'Genesis 1',
    description: 'Whole chapter',
    command: {
      kind: 'show-passage',
      passageId: 'GEN.1',
      versionId: SAMPLE_BIBLE_VERSION_ID,
      showsFullChapter: true,
    },
  },
] as const satisfies readonly { label: string; description: string; command: ReaderCommand }[];

export function NavigationDemoPage({
  onReadInBible,
}: {
  onReadInBible: (command: ReaderCommand) => void;
}) {
  return (
    <div className="flex max-w-[45rem] flex-col gap-5">
      <ul className="rounded-2xl border p-2">
        {presets.map((preset) => (
          <li key={`${preset.command.passageId}-${preset.command.kind}`}>
            <button
              type="button"
              className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl px-2 py-1 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => onReadInBible(preset.command)}
            >
              <span>
                <span className="block text-base/5">{preset.label}</span>
                <span className="block text-xs/4 text-muted-foreground">{preset.description}</span>
              </span>
              <ChevronRight className="size-5 shrink-0 rtl:rotate-180" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        Tapping a passage opens the reader in the Bible tab.
      </p>
    </div>
  );
}
