import { BibleReader, type BibleReaderReference } from '@youversion/platform-react-ui';
import { BookmarkPlus } from 'lucide-react';
import { useState } from 'react';

function markerKey({ versionId, passageId }: BibleReaderReference): string {
  return `${versionId}:${passageId}`;
}

export function BibleReaderPage() {
  const defaultLanguageId = import.meta.env.VITE_YVP_DEFAULT_LANGUAGE_ID?.trim() || undefined;
  const [markers, setMarkers] = useState(() => new Set(['3034:JHN.1.3']));
  const [openedMarker, setOpenedMarker] = useState<string>();
  const [showCustomMarkers, setShowCustomMarkers] = useState(false);

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      <p role="status" className="px-4 py-1 text-sm text-muted-foreground">
        {openedMarker
          ? `Opened marker for ${openedMarker}.`
          : 'Select verses and choose Save to add a note or Mark verses to add a marker.'}
      </p>
      <label className="flex items-center gap-2 px-4 py-1 text-sm">
        <input
          type="checkbox"
          checked={showCustomMarkers}
          onChange={(event) => setShowCustomMarkers(event.currentTarget.checked)}
        />
        Show custom markers instead of note indicators
      </label>
      <div className="min-h-0 flex-1">
        <BibleReader.Root
          defaultBook="JHN"
          defaultChapter="1"
          defaultVersionId={3034}
          defaultLanguageId={defaultLanguageId}
          verseActionItems={[
            'highlights',
            'save',
            {
              id: 'mark',
              label: 'Mark verses',
              icon: <BookmarkPlus size={20} />,
              onSelect: ({ versionId, passageIds }) => {
                setShowCustomMarkers(true);
                setMarkers(
                  (existing) =>
                    new Set([
                      ...existing,
                      ...passageIds.map((passageId) => markerKey({ versionId, passageId })),
                    ]),
                );
              },
            },
            'copy',
            'share',
          ]}
          getVerseIndicator={
            showCustomMarkers
              ? (reference) =>
                  markers.has(markerKey(reference))
                    ? {
                        label: `Open marker for ${reference.passageId}`,
                        style: { backgroundColor: '#a855f7' },
                      }
                    : undefined
              : undefined
          }
          onVerseIndicatorPress={
            showCustomMarkers ? ({ passageId }) => setOpenedMarker(passageId) : undefined
          }
        >
          <BibleReader.Content />
          <BibleReader.Toolbar />
        </BibleReader.Root>
      </div>
    </div>
  );
}
