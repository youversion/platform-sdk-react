import {
  BibleReader,
  type BibleReaderNavigation,
  type BibleReaderReference,
} from '@youversion/platform-react-ui';
import { BookmarkPlus } from 'lucide-react';
import { useState } from 'react';

function markerKey({ versionId, passageId }: BibleReaderReference): string {
  return `${versionId}:${passageId}`;
}

export function BibleReaderPage({ navigation }: { navigation: BibleReaderNavigation }) {
  const defaultLanguageId = import.meta.env.VITE_YVP_DEFAULT_LANGUAGE_ID?.trim() || undefined;
  const [markers, setMarkers] = useState(() => new Set<string>());
  const [openedMarker, setOpenedMarker] = useState<string>();
  const [customActions, setCustomActions] = useState(false);

  return (
    <div className="flex h-full min-h-0 flex-col pt-[env(safe-area-inset-top)]">
      <div className="flex min-h-9 items-center gap-3 px-4 text-sm text-muted-foreground">
        <p role="status" className="min-w-0 flex-1 truncate">
          {openedMarker
            ? `Opened marker for ${openedMarker}.`
            : customActions
              ? 'Select verses and choose Mark verses to add a marker.'
              : 'Select verses and choose Save to add a note.'}
        </p>
        <button
          type="button"
          className="shrink-0 underline underline-offset-2 hover:text-foreground"
          onClick={() => setCustomActions(!customActions)}
        >
          {customActions ? 'Use default actions' : 'Show custom actions'}
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <BibleReader.Root
          navigation={navigation}
          defaultBook="JHN"
          defaultChapter="1"
          defaultVersionId={3034}
          defaultLanguageId={defaultLanguageId}
          includeSave
          verseActionItems={
            customActions
              ? [
                  'highlights',
                  {
                    id: 'mark',
                    label: 'Mark verses',
                    icon: <BookmarkPlus size={20} />,
                    onSelect: ({ versionId, passageIds }) =>
                      setMarkers(
                        (existing) =>
                          new Set([
                            ...existing,
                            ...passageIds.map((passageId) => markerKey({ versionId, passageId })),
                          ]),
                      ),
                  },
                  'copy',
                  'share',
                ]
              : undefined
          }
          getVerseIndicator={(reference) =>
            markers.has(markerKey(reference))
              ? {
                  label: `Open marker for ${reference.passageId}`,
                  style: { backgroundColor: '#a855f7' },
                }
              : undefined
          }
          onVerseIndicatorPress={({ passageId }) => setOpenedMarker(passageId)}
        >
          <BibleReader.Toolbar border="bottom" />
          <BibleReader.Content />
        </BibleReader.Root>
      </div>
    </div>
  );
}
