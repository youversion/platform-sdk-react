'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type RefObject,
} from 'react';
import { Trans, useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { highlightFillColorMix } from '@/lib/highlight-colors';
import { buildVerseReference } from '@/lib/verse-share';
import { isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { EyeIcon } from './icons/eye';
import type { AttachedNote } from './use-bible-note-indicators';

type SavedNotesProps = {
  notes: AttachedNote[];
  bookName: string;
  chapter: string;
  onEdit?: (attachment: AttachedNote, pointer: boolean) => void;
  onDelete?: (attachment: AttachedNote) => void;
  busy?: boolean;
  editButtonFocusTarget?: { id: string; ref: RefObject<HTMLButtonElement | null> };
};

function relativeAge(created: string, locale: string) {
  const timestamp = Date.parse(created);
  if (!Number.isFinite(timestamp)) return null;
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const periods = [
    ['year', 525_600],
    ['month', 43_200],
    ['week', 10_080],
    ['day', 1_440],
    ['hour', 60],
    ['minute', 1],
  ] as const;
  const [unit, minutes] = periods.find(([, size]) => elapsedMinutes >= size) ?? periods[5];
  const count = Math.floor(elapsedMinutes / minutes);
  const label = elapsedMinutes > 0 ? formatter.format(-count, unit) : formatter.format(0, 'second');
  return {
    label,
    text:
      elapsedMinutes > 0
        ? new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(count)
        : label,
  };
}

function SavedNoteText({
  text,
  moreLabel,
  headingId,
}: {
  text: string;
  moreLabel: string;
  headingId: string;
}): ReactElement {
  const textId = useId();
  const moreId = `${textId}-more`;
  const textRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [truncated, setTruncated] = useState(false);

  useLayoutEffect(() => {
    const paragraph = textRef.current;
    if (!paragraph || expanded) return;
    const measure = () => setTruncated(paragraph.scrollHeight > paragraph.clientHeight + 1);
    measure();
    if (!('ResizeObserver' in globalThis)) return;
    const observer = new ResizeObserver(measure);
    observer.observe(paragraph);
    return () => observer.disconnect();
  }, [text, expanded]);

  useLayoutEffect(() => {
    if (expanded) textRef.current?.focus({ preventScroll: true });
  }, [expanded]);

  return (
    <div className="yv:rounded-control yv:bg-(--yv-notes-text-background) yv:p-4">
      <p
        ref={textRef}
        id={textId}
        dir="auto"
        tabIndex={expanded ? -1 : undefined}
        className={cn(
          'yv:text-base yv:leading-6 yv:whitespace-pre-wrap yv:[overflow-wrap:anywhere] yv:focus:outline-none',
          !expanded && 'yv:line-clamp-6',
        )}
      >
        {text}
      </p>
      {!expanded && truncated && (
        <Button
          id={moreId}
          type="button"
          variant="link"
          aria-labelledby={`${moreId} ${headingId}`}
          aria-expanded={false}
          aria-controls={textId}
          className="yv:[margin-block-start:0.5rem] yv:[block-size:auto] yv:[min-block-size:24px] yv:p-0 yv:text-foreground yv:underline"
          onClick={() => setExpanded(true)}
        >
          {moreLabel}
        </Button>
      )}
    </div>
  );
}

function SavedNoteCard({
  attachment,
  bookName,
  chapter,
  onEdit,
  onDelete,
  busy,
  editButtonRef,
}: {
  attachment: AttachedNote;
  bookName: string;
  chapter: string;
  onEdit?: (pointer: boolean) => void;
  onDelete?: () => void;
  busy?: boolean;
  editButtonRef?: RefObject<HTMLButtonElement | null>;
}) {
  const { t, i18n: translation } = useTranslation(undefined, { i18n });
  const titleId = useId();
  const deleteId = useId();
  const { note, verses } = attachment;
  const passage = buildVerseReference({ bookName, chapter, verses, versionAbbreviation: '' });
  const age = note.created_dt ? relativeAge(note.created_dt, translation.language) : null;
  const hasMeta = !!(note.color || age);
  const heading = (
    <Trans
      i18n={i18n}
      i18nKey="notesAddedNoteOnPassage"
      values={{ passage: '<passage/>' }}
      components={{
        passage: (
          <strong className="yv:font-bold">
            <bdi dir="auto">{passage}</bdi>
          </strong>
        ),
      }}
    />
  );
  function selectCard(event: MouseEvent<HTMLElement>) {
    const card = event.currentTarget;
    if (
      busy ||
      !isElementFromOwnerDocument(event.target, card, 'Element') ||
      event.target.closest('button') ||
      card.ownerDocument.getSelection()?.type === 'Range'
    ) {
      return;
    }
    onEdit?.(event.detail > 0);
  }
  return (
    <article
      aria-labelledby={titleId}
      data-yv-editable-note={onEdit && !busy ? '' : undefined}
      className={cn(
        'yv:flex yv:flex-col yv:gap-3.5 yv:rounded-[12px] yv:bg-background yv:px-3 yv:py-2.5 yv:dark:bg-card',
        onEdit && !busy && 'yv:cursor-pointer yv:touch-manipulation',
      )}
      onClick={onEdit ? selectCard : undefined}
    >
      <div className="yv:flex yv:[min-block-size:40px] yv:items-start yv:justify-between yv:gap-2">
        <h3
          id={titleId}
          dir="auto"
          className="yv:min-w-0 yv:flex-1 yv:py-1 yv:text-base yv:font-normal yv:leading-5 yv:[overflow-wrap:anywhere]"
        >
          {onEdit ? (
            <button
              ref={editButtonRef}
              type="button"
              disabled={busy}
              onClick={(event) => onEdit(event.detail > 0)}
              className="yv:cursor-pointer yv:text-start yv:disabled:cursor-default"
            >
              {heading}
            </button>
          ) : (
            heading
          )}
        </h3>
        <Badge variant="outline" className="yv:border-input yv:leading-4">
          <EyeIcon slashed={note.status !== 'public'} aria-hidden="true" className="yv:size-3" />
          {note.status === 'public' ? t('notesPublic') : t('notesPrivate')}
        </Badge>
      </div>
      {note.content && (
        <SavedNoteText text={note.content} moreLabel={t('showMore')} headingId={titleId} />
      )}
      {(hasMeta || onDelete) && (
        <div className="yv:flex yv:[min-block-size:24px] yv:items-center yv:justify-end yv:gap-1">
          {onDelete && (
            <Button
              id={deleteId}
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              aria-labelledby={`${deleteId} ${titleId}`}
              onClick={onDelete}
              className="yv:me-auto yv:text-destructive-label yv:pointer-coarse:[min-block-size:44px] yv:pointer-coarse:[min-inline-size:44px]"
            >
              {t('notesDelete')}
            </Button>
          )}
          {hasMeta && (
            <div className="yv:flex yv:items-center yv:gap-1 yv:text-micro yv:font-medium yv:leading-4 yv:text-muted-foreground">
              {note.color && (
                <span
                  aria-hidden="true"
                  className="yv:size-3 yv:rounded-full"
                  style={{
                    backgroundColor: highlightFillColorMix(note.color, 'card') ?? undefined,
                  }}
                />
              )}
              {age && (
                <time dateTime={note.created_dt} aria-label={age.label}>
                  {age.text}
                </time>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function BibleReaderSavedNotes({
  notes,
  bookName,
  chapter,
  onEdit,
  onDelete,
  busy,
  editButtonFocusTarget,
}: SavedNotesProps): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="yv:flex yv:flex-col yv:gap-3.5 yv:[border-block-start-width:1px] yv:border-border yv:bg-muted yv:[padding-inline:1rem] yv:[padding-block-start:2.25rem] yv:[padding-block-end:1.5rem] yv:sm:[padding-inline:1.5rem] yv:dark:bg-background"
    >
      <h2 id={headingId} className="yv:text-base yv:font-bold yv:leading-5">
        {t('notesPreviouslySaved')}
      </h2>
      {notes.map((attachment) => (
        <SavedNoteCard
          key={attachment.note.id}
          attachment={attachment}
          bookName={bookName}
          chapter={chapter}
          onEdit={onEdit && ((pointer) => onEdit(attachment, pointer))}
          onDelete={onDelete && (() => onDelete(attachment))}
          busy={busy}
          editButtonRef={
            editButtonFocusTarget?.id === attachment.note.id ? editButtonFocusTarget.ref : undefined
          }
        />
      ))}
    </section>
  );
}
