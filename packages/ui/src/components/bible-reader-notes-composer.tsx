'use client';

import {
  Fragment,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
} from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { BookmarkIcon } from './icons/bookmark';
import { ChevronBackwardIcon } from './icons/chevron-backward';
import { GlobeIcon } from './icons/globe';
import { XIcon } from './icons/x';
import { isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { formatVerseNumbers } from '@/lib/verse-share';
import { cn } from '@/lib/utils';
import {
  HIGHLIGHT_COLORS,
  highlightColorNameKey,
  isPaletteHighlightColor,
} from '@/lib/highlight-colors';
import { HighlightColorCircle } from './highlight-color-circle';
import {
  NoteConfirmationActions,
  NoteRequestButton,
  NoteRequestError,
  useNoteConfirmation,
  type NoteDismissAction,
} from './bible-reader-note-confirmation';
import { BibleReaderSavedNotes } from './bible-reader-saved-notes';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import { Textarea } from './ui/textarea';
import {
  canSaveNoteDraft,
  hasNoteDraftChanges,
  type DeleteNoteOutcome,
  type NoteDraft,
  type NoteDraftFields,
} from './use-bible-reader-note';
import type { AttachedNote, SavedNotesStatus } from './use-bible-note-indicators';

type NotesComposerProps = {
  dialog: { focusNoteId?: string } & (
    | { draft: NoteDraft }
    | { selection: Pick<NoteDraft['selection'], 'reference' | 'chapter'> }
  );
  saving: boolean;
  failed: boolean;
  onChange: (fields: Partial<NoteDraftFields>) => void;
  onSave: () => void;
  onBack: () => void;
  onDismiss: (intent: 'cancel' | 'discard') => void;
  onEdit?: (attachment: AttachedNote) => void;
  onDelete?: (attachment: AttachedNote) => Promise<DeleteNoteOutcome>;
  theme: 'light' | 'dark';
  restoreFocusTarget: HTMLElement | null;
  savedNotes: AttachedNote[];
  savedNotesStatus: SavedNotesStatus;
  bookName: string;
  controlledColors?: {
    colors: string[];
    uniformColor: string | null;
    disabled: boolean;
    onChange: (color: string, remove: boolean) => void;
  };
};

// Touch browsers can defer :active until release. Use the implicit touch
// capture for feedback only, leaving activation and scrolling to the browser.
function updateTouchPress(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== 'touch' || !event.isPrimary) return;
  if (!isElementFromOwnerDocument(event.target, event.currentTarget, 'Element')) return;
  const control = event.target.closest('button, [data-yv-editable-note]');
  control?.toggleAttribute('data-yv-touch-pressed', event.type === 'pointerdown');
}

// Keep the localized book and version intact, and let the browser break only
// between verse ranges. The numeric run stays left-to-right in RTL books.
function EditReference({ selection }: { selection: NoteDraft['selection'] }) {
  const { reference, chapter, verses } = selection;
  const numbers = formatVerseNumbers(verses);
  const passage = `${chapter}:${numbers}`;
  const start = reference.indexOf(passage);
  if (!numbers || start < 0) return reference;

  return (
    <>
      {reference.slice(0, start)}
      <bdi dir="ltr">
        {chapter}:
        {numbers.split(',').map((range, index, ranges) => (
          <Fragment key={range}>
            {index > 0 && <wbr />}
            <span className="yv:whitespace-nowrap">
              {range}
              {index < ranges.length - 1 && ','}
            </span>
          </Fragment>
        ))}
      </bdi>
      {reference.slice(start + passage.length)}
    </>
  );
}

export function BibleReaderNotesComposer({
  dialog,
  saving,
  failed,
  onChange,
  onSave,
  onBack,
  onDismiss,
  onEdit,
  onDelete,
  theme,
  restoreFocusTarget,
  savedNotes,
  savedNotesStatus,
  bookName,
  controlledColors,
}: NotesComposerProps): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const referenceId = useId();
  const visibilityId = `${referenceId}-visibility`;
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const savedNoteEditButtonRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<HTMLElement | null>(null);
  const [animateEdit, setAnimateEdit] = useState(false);
  const [listHeight, setListHeight] = useState<number>();
  const { focusNoteId } = dialog;
  const draft = 'draft' in dialog ? dialog.draft : undefined;
  const selection = 'draft' in dialog ? dialog.draft.selection : dialog.selection;
  const originalId = draft?.original?.id;
  const view = !draft ? 'savedNotes' : draft.original ? 'edit' : 'create';
  const fallbackRef = view === 'savedNotes' ? closeRef : editorRef;
  const hasDraftChanges = !!draft && hasNoteDraftChanges(draft);
  const prompt = useNoteConfirmation({
    keepsDraftText: !!draft?.text && hasDraftChanges,
    onReplace: onEdit,
    savedNotes,
    onDelete,
    postDeleteFocusRef: view === 'savedNotes' ? closeRef : undefined,
  });
  const { confirmation, contentRef } = prompt;
  const shouldConfirmDiscard = hasDraftChanges || draft?.uncertainUpdate !== undefined;
  const canSave = draft && canSaveNoteDraft(draft);
  const requestId = draft?.requestId;
  const activeDraft = useRef({ requestId, view });
  const editedNote =
    onDelete && view === 'edit' ? savedNotes.find(({ note }) => note.id === originalId) : undefined;
  const showInheritedColors =
    !!controlledColors ||
    (!!draft && !draft.colorChanged && draft.color === (draft.initialColor ?? null));
  const selectedColors = new Set(
    controlledColors?.colors ??
      (showInheritedColors ? draft?.initialColors : undefined) ??
      (draft?.color ? [draft.color] : []),
  );

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor || globalThis.CSS?.supports?.('field-sizing', 'content')) {
      return;
    }
    const scrollTop = editor.scrollTop;
    editor.style.blockSize = 'auto';
    editor.style.blockSize = `${editor.scrollHeight}px`;
    editor.scrollTop = scrollTop;
  }, [draft?.text, view]);

  useLayoutEffect(() => {
    if (confirmation) return;
    const previous = activeDraft.current;
    const target = savedNoteEditButtonRef.current;
    if (previous.requestId !== requestId || previous.view !== view) {
      activeDraft.current = { requestId, view };
      if (contentRef.current) contentRef.current.scrollTop = 0;
      if (editorRef.current) editorRef.current.scrollTop = 0;
      const fallback = fallbackRef.current;
      pendingFocus.current =
        focusNoteId && !target && savedNotesStatus !== 'ready' ? fallback : null;
      (target ?? fallback)?.focus({ preventScroll: !focusNoteId });
    } else if (pendingFocus.current && savedNotesStatus === 'ready') {
      // Never steal focus after the reader moved on or started typing.
      if (pendingFocus.current.matches(':focus')) target?.focus();
      pendingFocus.current = null;
    }
  }, [confirmation, contentRef, requestId, view, focusNoteId, savedNotesStatus, fallbackRef]);

  function cancelPendingFocus() {
    pendingFocus.current = null;
  }

  function requestDismiss(action: NoteDismissAction) {
    if (saving) return;
    if (confirmation) prompt.cancel();
    else if (shouldConfirmDiscard) prompt.request({ kind: 'discard', action });
    else if (action === 'back') onBack();
    else onDismiss('cancel');
  }

  function requestEdit(attachment: AttachedNote) {
    if (saving) return;
    // Back can temporarily have no rows while the chapter refreshes. Keep
    // the centered dialog at its previous size without retaining note text.
    if (view === 'savedNotes') setListHeight(contentRef.current?.offsetHeight);
    if (shouldConfirmDiscard || draft?.recovery) {
      prompt.request({ kind: 'replace', noteId: attachment.note.id });
    } else onEdit?.(attachment);
  }

  function confirm() {
    if (confirmation?.kind === 'discard') {
      if (confirmation.action === 'back') {
        onBack();
        prompt.cancel();
      } else onDismiss('discard');
    } else void prompt.confirmSavedNoteAction();
  }

  const reference = draft?.original ? (
    <p
      id={referenceId}
      dir="auto"
      className="yv:min-w-0 yv:flex-[1_1_10rem] yv:text-base yv:font-semibold yv:[overflow-wrap:anywhere]"
    >
      <EditReference selection={draft.selection} />
    </p>
  ) : (
    <p id={referenceId} className="yv:text-[13px] yv:font-medium yv:text-muted-foreground">
      <bdi dir="auto">{selection.reference}</bdi>
    </p>
  );
  const visibility = draft && (
    <button
      type="button"
      role="switch"
      disabled={saving}
      aria-label={t('notesVisibilityAriaLabel')}
      aria-describedby={visibilityId}
      aria-checked={draft.visibility === 'public'}
      onClick={() =>
        onChange({ visibility: draft.visibility === 'private' ? 'public' : 'private' })
      }
      className="yv:inline-flex yv:h-7 yv:shrink-0 yv:cursor-pointer yv:items-center yv:gap-1.5 yv:rounded-full yv:border yv:border-input yv:bg-card yv:px-2 yv:text-xs yv:font-medium yv:transition-colors yv:pointer-fine:hover:bg-secondary yv:focus-visible:outline-none yv:focus-visible:ring-2 yv:focus-visible:ring-ring yv:disabled:cursor-default yv:disabled:opacity-50"
    >
      {draft.visibility === 'private' ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="yv:size-3 yv:shrink-0"
        >
          <rect x="5" y="10" width="14" height="11" rx="2" />
          <path d="M8 10V6a4 4 0 0 1 8 0v4" />
        </svg>
      ) : (
        <GlobeIcon aria-hidden="true" className="yv:size-3 yv:shrink-0" />
      )}
      <span className="yv:grid">
        <span id={visibilityId} className="yv:[grid-area:1/1]">
          {draft.visibility === 'private' ? t('notesPrivate') : t('notesPublic')}
        </span>
        <span aria-hidden="true" className="yv:invisible yv:[grid-area:1/1]">
          {draft.visibility === 'private' ? t('notesPublic') : t('notesPrivate')}
        </span>
      </span>
    </button>
  );
  const colors = draft && (
    <fieldset
      disabled={saving || controlledColors?.disabled}
      className={cn(
        'yv:flex yv:flex-wrap yv:gap-2',
        view === 'edit' &&
          'yv:@max-[14rem]:gap-[8px] yv:@max-[14rem]:[&>button]:size-[44px] yv:@max-[14rem]:[&_svg]:size-[28px]',
      )}
    >
      <legend className="yv:sr-only">{t('highlightColorsAriaLabel')}</legend>
      {HIGHLIGHT_COLORS.map((color) => {
        const name = highlightColorNameKey(color);
        if (!name) return null;
        const selected = selectedColors.has(color);
        return (
          <HighlightColorCircle
            key={color}
            size="large"
            color={color}
            selected={
              selected &&
              showInheritedColors &&
              (controlledColors
                ? controlledColors.uniformColor === null
                : draft.initialColor == null)
                ? 'mixed'
                : selected
            }
            toggle
            label={t(name)}
            onClick={() =>
              controlledColors
                ? controlledColors.onChange(color, controlledColors.uniformColor === color)
                : onChange({ color: draft.color === color ? null : color })
            }
            theme={theme}
          />
        );
      })}
      {[...selectedColors]
        .filter((color) => !isPaletteHighlightColor(color))
        .map((color) => (
          <HighlightColorCircle
            key={color}
            size="large"
            color={color}
            selected
            label={t('clearHighlightAriaLabel')}
            onClick={() => {
              editorRef.current?.focus({ preventScroll: true });
              if (controlledColors) controlledColors.onChange(color, true);
              else onChange({ color: null });
            }}
            theme={theme}
          />
        ))}
    </fieldset>
  );
  const editor = draft && (
    <Textarea
      ref={editorRef}
      rows={1}
      aria-label={t('notesPlaceholder')}
      placeholder={t('notesPlaceholder')}
      value={draft.text}
      onBlur={cancelPendingFocus}
      onInput={(event) => {
        cancelPendingFocus();
        onChange({ text: event.currentTarget.value });
      }}
      readOnly={saving}
      dir="auto"
      className={cn(
        'yv:[min-block-size:3rem] yv:overflow-y-auto yv:resize-none yv:rounded-[8px] yv:border-0 yv:bg-secondary yv:p-3 yv:font-medium yv:leading-snug yv:shadow-none yv:focus-visible:ring-1',
        view === 'edit'
          ? 'yv:[max-block-size:calc(6lh+1.5rem)] yv:md:text-base'
          : 'yv:[max-block-size:calc(3lh+1.5rem)] yv:text-[13px] yv:md:text-[13px]',
      )}
    />
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestDismiss('close');
      }}
    >
      <DialogContent
        ref={contentRef}
        scrollable
        onClickCapture={(event) => {
          // Keyboard and assistive activations have no pointer click count.
          if (view !== 'edit') setAnimateEdit(event.detail > 0);
        }}
        onPointerDown={updateTouchPress}
        onPointerUp={updateTouchPress}
        onPointerCancel={updateTouchPress}
        style={
          view === 'savedNotes' &&
          !confirmation &&
          !savedNotes.length &&
          savedNotesStatus === 'loading'
            ? { blockSize: listHeight }
            : undefined
        }
        theme={theme}
        restoreFocusTarget={restoreFocusTarget}
        {...(!confirmation && view === 'create' ? { 'aria-labelledby': referenceId } : {})}
        aria-describedby={
          confirmation ? prompt.descriptionId : view === 'edit' ? referenceId : undefined
        }
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const target = confirmation
            ? prompt.cancelRef.current
            : (savedNoteEditButtonRef.current ?? fallbackRef.current);
          target?.focus({ preventScroll: true });
        }}
        className={cn(
          'yv:reader-notes yv:box-border yv:any-pointer-coarse:[&_button]:touch-hitbox yv:rounded-[24px] yv:overflow-y-auto',
          view === 'edit' && !confirmation && 'yv:@container yv:bg-muted',
        )}
      >
        <div
          className={cn(
            'yv:flex yv:items-start yv:gap-3 yv:[margin-block-end:1rem]',
            view === 'savedNotes' && 'yv:items-center',
            view === 'edit' &&
              !confirmation &&
              'yv:items-center yv:[margin-inline:-1.5rem] yv:[margin-block-start:-1.5rem] yv:[border-block-end-width:1px] yv:bg-card yv:px-6 yv:py-4 yv:@max-[14rem]:gap-1 yv:@max-[14rem]:px-2 yv:@max-[14rem]:[&_button]:size-[44px] yv:[overflow-wrap:anywhere]',
          )}
        >
          <div hidden={!!confirmation} className="yv:shrink-0">
            {view === 'edit' ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('back')}
                disabled={saving}
                onClick={() => requestDismiss('back')}
                className="yv:rounded-full"
              >
                <ChevronBackwardIcon aria-hidden="true" className="yv:size-5" />
              </Button>
            ) : (
              <BookmarkIcon aria-hidden="true" />
            )}
          </div>
          <div className="yv:min-w-0 yv:flex-1">
            <DialogTitle dir="auto" className="yv:text-base yv:font-semibold">
              {prompt.copy?.title ??
                (view === 'savedNotes' ? (
                  <bdi dir="auto">{selection.reference}</bdi>
                ) : view === 'edit' ? (
                  t('notesEdit')
                ) : (
                  t('notesSave')
                ))}
            </DialogTitle>
            {!confirmation && view === 'create' && reference}
          </div>
          <div hidden={!!confirmation} className="yv:shrink-0">
            {view !== 'create' ? (
              <Button
                ref={closeRef}
                onBlur={cancelPendingFocus}
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('close')}
                disabled={saving}
                onClick={() => requestDismiss('close')}
                className="yv:rounded-full"
              >
                <XIcon aria-hidden="true" className="yv:size-4" />
              </Button>
            ) : (
              visibility
            )}
          </div>
        </div>
        {/* Keep only the empty transition surface on Back so a quick reopen
            can reverse from the current position without retaining the draft. */}
        <div
          key={view === 'create' ? 'create' : 'saved'}
          className={cn(
            view === 'edit' && 'yv:@max-[14rem]:-mx-4',
            (view === 'savedNotes' || (view === 'edit' && animateEdit)) &&
              'yv:note-edit-transition',
          )}
        >
          {view !== 'savedNotes' && (
            <form
              aria-busy={saving}
              className={confirmation ? 'yv:hidden' : 'yv:flex yv:flex-col yv:gap-4'}
              onSubmit={(event) => {
                event.preventDefault();
                if (canSave && !saving) onSave();
              }}
            >
              <div
                className={cn(
                  'yv:flex yv:flex-col yv:gap-4',
                  view === 'edit' &&
                    'yv:rounded-2xl yv:bg-card yv:p-3 yv:sm:p-4 yv:@max-[14rem]:px-2',
                )}
              >
                {view === 'edit' && (
                  <div className="yv:flex yv:flex-wrap yv:items-center yv:justify-between yv:gap-3">
                    {reference}
                    {visibility}
                  </div>
                )}
                {view !== 'edit' && colors}
                {editor}
                {view === 'edit' && colors}
              </div>
              <NoteRequestError failed={failed} />
              <div className="yv:flex yv:flex-wrap yv:items-center yv:justify-between yv:gap-2">
                {view !== 'edit' && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => requestDismiss('close')}
                    className="yv:[block-size:48px] yv:rounded-full yv:text-base"
                  >
                    {t('cancel')}
                  </Button>
                )}
                {(editedNote ||
                  (view === 'edit' && onDelete && savedNotesStatus === 'loading')) && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={saving || !editedNote}
                    onClick={() =>
                      editedNote && prompt.request({ kind: 'delete', noteId: editedNote.note.id })
                    }
                    className="yv:[block-size:48px] yv:rounded-full yv:text-base yv:text-destructive-label yv:hover:text-destructive-label yv:dark:hover:bg-card"
                  >
                    {t('notesDelete')}
                  </Button>
                )}
                <NoteRequestButton
                  type="submit"
                  pending={saving}
                  failed={failed}
                  disabled={!canSave}
                  className="yv:ms-auto yv:[block-size:48px] yv:[min-inline-size:81px] yv:rounded-full yv:px-6 yv:text-base"
                >
                  {t('notesSave')}
                </NoteRequestButton>
              </div>
            </form>
          )}
        </div>

        {view === 'savedNotes' &&
          !confirmation &&
          savedNotes.length === 0 &&
          (savedNotesStatus === 'loading' || savedNotesStatus === 'unavailable') && (
            <p
              role={savedNotesStatus === 'loading' ? 'status' : 'alert'}
              className={cn(
                'yv:text-sm',
                savedNotesStatus === 'unavailable' && 'yv:text-destructive-label',
              )}
            >
              {savedNotesStatus === 'loading'
                ? t('loadingEllipsis')
                : t('generic.requestErrorBody')}
            </p>
          )}
        {view !== 'edit' && savedNotes.length > 0 && (
          <div
            hidden={!!confirmation}
            className="yv:[margin-inline:-1.5rem] yv:[margin-block-end:-1.5rem] yv:[margin-block-start:1.5rem]"
          >
            <BibleReaderSavedNotes
              notes={savedNotes}
              bookName={bookName}
              chapter={selection.chapter}
              onEdit={onEdit && requestEdit}
              onDelete={
                onDelete && (({ note }) => prompt.request({ kind: 'delete', noteId: note.id }))
              }
              busy={saving}
              editButtonFocusTarget={
                focusNoteId ? { id: focusNoteId, ref: savedNoteEditButtonRef } : undefined
              }
            />
          </div>
        )}

        <NoteConfirmationActions
          bookName={bookName}
          chapter={selection.chapter}
          prompt={prompt}
          onConfirm={confirm}
        />
      </DialogContent>
    </Dialog>
  );
}
