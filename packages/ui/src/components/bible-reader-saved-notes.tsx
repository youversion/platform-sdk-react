'use client';

import { useId, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { highlightFillColorMix } from '@/lib/highlight-colors';
import { buildVerseReference } from '@/lib/verse-share';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import type { AttachedNote } from './use-bible-note-indicators';

type SavedNotesProps = {
  notes: AttachedNote[];
  bookName: string;
  chapter: string;
};

function relativeAge(created: string, locale: string) {
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - Date.parse(created)) / 60_000));
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (elapsedMinutes >= 1_440) return formatter.format(-Math.floor(elapsedMinutes / 1_440), 'day');
  if (elapsedMinutes >= 60) return formatter.format(-Math.floor(elapsedMinutes / 60), 'hour');
  if (elapsedMinutes > 0) return formatter.format(-elapsedMinutes, 'minute');
  return formatter.format(0, 'second');
}

function SavedNoteCard({
  attachment,
  bookName,
  chapter,
}: {
  attachment: AttachedNote;
  bookName: string;
  chapter: string;
}) {
  const { t, i18n: translation } = useTranslation(undefined, { i18n });
  const titleId = useId();
  const { note, verses } = attachment;
  const passage = buildVerseReference({ bookName, chapter, verses, versionAbbreviation: '' });
  return (
    <article
      aria-labelledby={titleId}
      className="yv:flex yv:flex-col yv:gap-3 yv:rounded-xl yv:border yv:border-border yv:p-3"
    >
      <div className="yv:flex yv:flex-wrap yv:items-start yv:justify-between yv:gap-2">
        <h3 id={titleId} dir="auto" className="yv:text-sm yv:font-medium">
          {t('notesAddedNoteOn', { date: passage })}
        </h3>
        <span className="yv:shrink-0 yv:rounded-full yv:border yv:border-input yv:px-2 yv:py-0.5 yv:text-xs yv:font-medium">
          {note.status === 'public' ? t('notesPublic') : t('notesPrivate')}
        </span>
      </div>
      {note.content && (
        <p
          dir="auto"
          className="yv:rounded-lg yv:bg-muted yv:p-3 yv:text-sm yv:whitespace-pre-wrap yv:[overflow-wrap:anywhere]"
        >
          {note.content}
        </p>
      )}
      {(note.color || note.created_dt) && (
        <div className="yv:flex yv:items-center yv:justify-end yv:gap-1.5 yv:text-xs yv:text-muted-foreground">
          {note.color && (
            <span
              aria-hidden="true"
              className="yv:size-3 yv:rounded-full"
              style={{ backgroundColor: highlightFillColorMix(note.color, 'card') ?? undefined }}
            />
          )}
          {note.created_dt && (
            <time dateTime={note.created_dt}>
              {relativeAge(note.created_dt, translation.language)}
            </time>
          )}
        </div>
      )}
    </article>
  );
}

export function BibleReaderSavedNotes({ notes, bookName, chapter }: SavedNotesProps): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="yv:flex yv:flex-col yv:gap-3">
      <h2 id={headingId} className="yv:text-base yv:font-semibold">
        {t('notesPreviouslySaved')}
      </h2>
      {notes.map((attachment) => (
        <SavedNoteCard
          key={attachment.note.id}
          attachment={attachment}
          bookName={bookName}
          chapter={chapter}
        />
      ))}
    </section>
  );
}

export function BibleReaderSavedNotesDrawer({
  reference,
  theme,
  restoreFocusTarget,
  onDismiss,
  ...savedNotes
}: SavedNotesProps & {
  reference: string;
  theme: 'light' | 'dark';
  restoreFocusTarget: HTMLElement | null;
  onDismiss: () => void;
}): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <DialogContent
        theme={theme}
        restoreFocusTarget={restoreFocusTarget}
        aria-describedby={undefined}
        className="yv:box-border yv:max-h-[calc(100dvh-2rem)] yv:max-w-md yv:overflow-y-auto"
      >
        <DialogTitle className="yv:[margin-block-end:1rem] yv:text-lg yv:font-semibold">
          <bdi dir="auto">{reference}</bdi>
        </DialogTitle>
        <BibleReaderSavedNotes {...savedNotes} />
        <div className="yv:flex yv:justify-end yv:[margin-block-start:1rem]">
          <Button type="button" variant="ghost" onClick={onDismiss}>
            {t('close')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
