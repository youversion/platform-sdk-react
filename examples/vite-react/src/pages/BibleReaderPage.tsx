import { BibleReader, type BibleReaderNavigation } from '@youversion/platform-react-ui';
import { Square } from 'lucide-react';

export function BibleReaderPage({ navigation }: { navigation: BibleReaderNavigation }) {
  const mode = new URLSearchParams(window.location.search).get('audioMode');
  const audioMode = mode === 'drawer' || mode === 'lyrics' ? mode : undefined;
  const defaultLanguageId = import.meta.env.VITE_YVP_DEFAULT_LANGUAGE_ID?.trim() || undefined;

  return (
    <div className="flex h-full min-h-0 flex-col pt-[env(safe-area-inset-top)]">
      <div className="min-h-0 flex-1">
        <BibleReader.Root
          navigation={navigation}
          defaultBook="JHN"
          defaultChapter="1"
          defaultVersionId={3034}
          defaultLanguageId={defaultLanguageId}
          includeSave
          verseActionItems={[
            'highlights',
            'copy',
            'share',
            {
              id: 'custom',
              label: 'Custom Action',
              icon: <Square size={20} />,
              onSelect: () => window.alert('Custom action'),
            },
          ]}
        >
          <BibleReader.Toolbar audio audioMode={audioMode} border="bottom" />
          <BibleReader.Content />
        </BibleReader.Root>
      </div>
    </div>
  );
}
