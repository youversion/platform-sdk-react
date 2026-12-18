import type { BibleBook } from './schemas/book';
import type { BibleChapter } from './schemas/chapter';

type AdjacentChapterResult = { bookId: string; chapterId: string } | null;

function isIntroChapter(chapterId: string): boolean {
  return chapterId.toLowerCase().includes('intro');
}

/**
 * Computes the next or previous chapter across book boundaries.
 *
 * Reading order is each book's intro (when `book.intro` is present), then its numbered
 * chapters. Books with neither are skipped. An introduction can be the only entry in
 * a book. `next` and `previous` are inverses of each other.
 *
 * @param books - Ordered array of Bible books with populated chapters
 * @param currentBookId - USFM book ID (e.g., "JHN")
 * @param currentChapterId - Chapter ID string (e.g., "1", "INTRO")
 * @param direction - Navigation direction
 * @returns Target book and chapter IDs, or null at Bible boundaries
 */
export function getAdjacentChapter(
  books: BibleBook[],
  currentBookId: string,
  currentChapterId: string,
  direction: 'next' | 'previous',
): AdjacentChapterResult {
  if (books.length === 0) return null;

  const bookIndex = books.findIndex((b) => b.id === currentBookId);
  if (bookIndex === -1) return null;

  const book = books[bookIndex]!;
  const chapters: BibleChapter[] = book.chapters ?? [];

  return direction === 'next'
    ? getNext(books, bookIndex, book, chapters, currentChapterId)
    : getPrevious(books, bookIndex, book, chapters, currentChapterId);
}

function getNext(
  books: BibleBook[],
  bookIndex: number,
  book: BibleBook,
  chapters: BibleChapter[],
  currentChapterId: string,
): AdjacentChapterResult {
  // Next from intro → chapter 1 of same book
  if (isIntroChapter(currentChapterId)) {
    const firstCanonical = chapters.find((c) => !isIntroChapter(c.id));
    if (firstCanonical) {
      return { bookId: book.id, chapterId: firstCanonical.id };
    }
    // No canonical chapters — fall through to cross-book
  }

  if (!isIntroChapter(currentChapterId)) {
    const idx = chapters.findIndex((c) => c.id === currentChapterId);
    if (idx !== -1 && idx < chapters.length - 1) {
      const next = chapters[idx + 1]!;
      if (!isIntroChapter(next.id)) {
        return { bookId: book.id, chapterId: next.id };
      }
    }
  }

  for (let i = bookIndex + 1; i < books.length; i++) {
    const nextBook = books[i]!;
    const first = nextBook.intro ?? nextBook.chapters?.find((c) => !isIntroChapter(c.id));
    if (first) return { bookId: nextBook.id, chapterId: first.id };
  }
  return null;
}

function getPrevious(
  books: BibleBook[],
  bookIndex: number,
  book: BibleBook,
  chapters: BibleChapter[],
  currentChapterId: string,
): AdjacentChapterResult {
  if (isIntroChapter(currentChapterId)) {
    return lastOfPreviousBook(books, bookIndex);
  }

  const idx = chapters.findIndex((c) => c.id === currentChapterId);
  if (idx === -1) return null;

  // Determine if we're on the first canonical chapter
  const firstCanonicalIdx = chapters.findIndex((c) => !isIntroChapter(c.id));
  const isFirstCanonical = idx === firstCanonicalIdx;

  if (isFirstCanonical) {
    // If book has an intro, go to intro
    if (book.intro) {
      return { bookId: book.id, chapterId: book.intro.id };
    }
    // No intro → cross-book
    return lastOfPreviousBook(books, bookIndex);
  }

  // Not at first canonical — go to previous chapter in same book
  if (idx > 0) {
    return { bookId: book.id, chapterId: chapters[idx - 1]!.id };
  }

  return null;
}

function lastOfPreviousBook(books: BibleBook[], bookIndex: number): AdjacentChapterResult {
  for (let i = bookIndex - 1; i >= 0; i--) {
    const prevBook = books[i]!;
    const chapters = prevBook.chapters ?? [];
    for (let j = chapters.length - 1; j >= 0; j--) {
      const chapter = chapters[j]!;
      if (!isIntroChapter(chapter.id)) return { bookId: prevBook.id, chapterId: chapter.id };
    }
    if (prevBook.intro) return { bookId: prevBook.id, chapterId: prevBook.intro.id };
  }
  return null;
}
