import type { BibleBook } from '@youversion/platform-core';

export function getChapterLabel(book: BibleBook | undefined, chapter: string): string {
  if (book?.intro?.id === chapter) return book.intro.title;
  return book?.chapters?.find((entry) => entry.id === chapter)?.title || chapter;
}
