import { BibleReader, type BibleReaderNavigation } from '@youversion/platform-react-ui';

export function BibleReaderPage({ navigation }: { navigation: BibleReaderNavigation }) {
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
        >
          <BibleReader.Toolbar border="bottom" />
          <BibleReader.Content />
        </BibleReader.Root>
      </div>
    </div>
  );
}
