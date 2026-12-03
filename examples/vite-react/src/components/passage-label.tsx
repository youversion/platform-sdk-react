import { LoaderCircle } from 'lucide-react';
import { OSIS_BOOK_NAMES } from 'grab-bcv/books';
import { tryParsePassage, type ParsedPassage } from 'grab-bcv/parse';
import { usePassage } from '@youversion/platform-react-ui';
import { SAMPLE_BIBLE_VERSION_ID } from '@/reader-command';

/** Reference in the version's own language ("Luke 15:11-32"), loaded from the API. */
export function PassageLabel({
  passageId,
  versionId = SAMPLE_BIBLE_VERSION_ID,
  spinner = false,
}: {
  passageId: string;
  versionId?: number;
  /** Show a spinner instead of the raw ID while the reference loads. */
  spinner?: boolean;
}) {
  const { passage, loading } = usePassage({
    versionId,
    usfm: passageId,
    format: 'text',
  });
  if (spinner && loading && !passage) return <ReferenceSpinner />;
  return <>{passage?.reference ?? readableReference(passageId)}</>;
}

export function ReferenceSpinner() {
  return (
    <LoaderCircle
      role="status"
      aria-label="Loading reference"
      className="size-6 animate-spin text-muted-foreground"
    />
  );
}

/**
 * Readable English reference for a USFM passage ID ("COL.3.17" → "Colossians 3:17"), worked
 * out locally so lists of images don't send a request per item. Unparseable IDs stay as they are.
 */
export function readableReference(passageId: string): string {
  const parsed = tryParsePassage(passageId);
  if (!parsed.ok) return passageId;
  const { start, end } = parsed.value;
  const point = (at: ParsedPassage['start']) =>
    at.verse === undefined ? `${at.chapter}` : `${at.chapter}:${at.verse}`;
  // One psalm reads "Psalm 23"; the book name "Psalms" is for spans across psalms.
  const book =
    start.book === 'PSA' && end.book === 'PSA' && end.chapter === start.chapter
      ? 'Psalm'
      : OSIS_BOOK_NAMES[start.book];
  const from = `${book} ${point(start)}`;
  if (end.book !== start.book) return `${from}-${OSIS_BOOK_NAMES[end.book]} ${point(end)}`;
  if (end.chapter === start.chapter && end.verse === start.verse) return from;
  const sameChapterVerses = end.chapter === start.chapter && start.verse !== undefined;
  return `${from}-${sameChapterVerses ? end.verse : point(end)}`;
}
