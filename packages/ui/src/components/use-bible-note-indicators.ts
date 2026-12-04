'use client';

import { useMemo } from 'react';
import { parseUsfmReference, type Note } from '@youversion/platform-core';
import { useChapterNotes } from '@youversion/platform-react-hooks';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import type { BibleReaderReference } from './bible-reader-navigation';
import type { VerseIndicatorProps } from './verse';

export type AttachedNote = { note: Note; verses: number[] };

type BibleNoteIndicators = {
  getVerseIndicator: VerseIndicatorProps['getVerseIndicator'];
  getSavedNotes: (verses: readonly number[]) => AttachedNote[];
};

export function useBibleNoteIndicators({
  versionId,
  chapterPassageId,
  highlightedVerses,
  enabled,
}: {
  versionId: number;
  chapterPassageId: string;
  highlightedVerses: Record<number, string>;
  enabled: boolean;
}): BibleNoteIndicators {
  const { t } = useTranslation(undefined, { i18n });
  const { notes } = useChapterNotes(
    { version_id: versionId, passage_id: chapterPassageId },
    { enabled },
  );
  const { attachments, markedVerses } = useMemo(() => {
    const attachments: AttachedNote[] = [];
    const markedVerses = new Set<number>();
    for (const note of notes ?? []) {
      if (!note.passage || note.passage.version_id !== versionId) continue;
      const verses = note.passage.passage_id.split('+').flatMap((id) => {
        const reference = parseUsfmReference(id);
        return reference && `${reference.book}.${reference.chapter}` === chapterPassageId
          ? reference.verses
          : [];
      });
      if (verses.length === 0) continue;
      attachments.push({ note, verses });
      for (const verse of verses) markedVerses.add(verse);
    }
    return { attachments, markedVerses };
  }, [notes, chapterPassageId, versionId]);

  const getVerseIndicator: NonNullable<VerseIndicatorProps['getVerseIndicator']> = (reference) => {
    const verse = getIndicatorVerse(reference);
    if (verse === null || !markedVerses.has(verse)) return undefined;
    return {
      label: t('notesVerseIndicatorAccessibilityLabel', { verse }),
      style: {
        // Match the native SDKs: translucent gray over highlights, blue otherwise.
        backgroundColor: highlightedVerses[verse]
          ? 'rgb(142 142 147 / 25%)'
          : 'rgb(35% 62% 86% / 55%)',
      },
    };
  };

  return {
    getVerseIndicator: markedVerses.size > 0 ? getVerseIndicator : undefined,
    getSavedNotes: (verses: readonly number[]): AttachedNote[] =>
      attachments.filter((attachment) => attachment.verses.some((verse) => verses.includes(verse))),
  };
}

export function getIndicatorVerse(reference: BibleReaderReference): number | null {
  const parsed = parseUsfmReference(reference.passageId);
  return parsed?.verses.length === 1 ? (parsed.verses[0] ?? null) : null;
}
