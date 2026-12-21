'use client';
import { useId, useState, type PointerEvent, type ReactElement, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { BookmarkIcon } from './icons/bookmark';
import { ChevronBackwardIcon } from './icons/chevron-backward';
import { XIcon } from './icons/x';
import { isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { cn } from '@/lib/utils';
import {
  NoteConfirmationActions,
  useNoteConfirmation,
  type Confirmation,
  type NoteDismissAction,
} from './bible-reader-note-confirmation';
import {
  CreateNoteView,
  EditNoteView,
  NoteVisibility,
  type NoteFormProps,
} from './bible-reader-notes-form';
import { useNoteDialogFocus, type NoteDialogFocus } from './use-note-dialog-focus';
import { BibleReaderSavedNotes } from './bible-reader-saved-notes';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import {
  hasNoteDraftChanges,
  type DeleteNoteOutcome,
  type NoteDraft,
  type NoteDraftFields,
} from './use-bible-reader-note';
import type { AttachedNote, SavedNotesStatus } from './use-bible-note-indicators';

export type NotesDialogState =
  | { view: 'savedNotes'; reference: string; chapter: string; focusNoteId?: string }
  | { view: 'create'; draft: NoteDraft; focusNoteId?: string }
  | { view: 'edit'; draft: NoteDraft; focusNoteId?: string };

type NotesDialogProps = {
  dialog: NotesDialogState;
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
  controlledColors?: NoteFormProps['controlledColors'];
};

// Touch browsers can defer :active until release. Use the implicit touch
// capture for feedback only, leaving activation and scrolling to the browser.
function updateTouchPress(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== 'touch' || !event.isPrimary) return;
  if (!isElementFromOwnerDocument(event.target, event.currentTarget, 'Element')) return;
  const control = event.target.closest('button, [data-yv-editable-note]');
  control?.toggleAttribute('data-yv-touch-pressed', event.type === 'pointerdown');
}

function SavedNotesView({
  status,
  hidden,
  ...props
}: ComponentProps<typeof BibleReaderSavedNotes> & { status: SavedNotesStatus; hidden: boolean }) {
  const { t } = useTranslation(undefined, { i18n });
  if (!props.notes.length) {
    if (hidden || status === 'ready') return null;
    return (
      <p
        role={status === 'loading' ? 'status' : 'alert'}
        className={cn('yv:text-sm', status === 'unavailable' && 'yv:text-destructive-label')}
      >
        {status === 'loading' ? t('loadingEllipsis') : t('generic.requestErrorBody')}
      </p>
    );
  }
  return (
    <div
      hidden={hidden}
      className="yv:[margin-inline:-1.5rem] yv:[margin-block-end:-1.5rem] yv:[margin-block-start:1.5rem]"
    >
      <BibleReaderSavedNotes {...props} />
    </div>
  );
}

function NotesDialogHeader({
  dialog,
  referenceId,
  saving,
  onChange,
  requestDismiss,
  confirmationTitle,
  focus,
}: Pick<NotesDialogProps, 'dialog' | 'saving' | 'onChange'> & {
  referenceId: string;
  requestDismiss: (action: NoteDismissAction) => void;
  confirmationTitle?: string;
  focus: Pick<NoteDialogFocus, 'closeRef' | 'cancelPendingFocus'>;
}) {
  const { t } = useTranslation(undefined, { i18n });
  const { view } = dialog;
  const { closeRef, cancelPendingFocus } = focus;
  const title =
    view === 'savedNotes' ? (
      <bdi dir="auto">{dialog.reference}</bdi>
    ) : view === 'edit' ? (
      t('notesEdit')
    ) : (
      t('notesSave')
    );
  const reference = view === 'create' && (
    <p id={referenceId} className="yv:text-[13px] yv:font-medium yv:text-muted-foreground">
      <bdi dir="auto">{dialog.draft.selection.reference}</bdi>
    </p>
  );
  return (
    <div
      className={cn(
        'yv:flex yv:items-start yv:gap-3 yv:[margin-block-end:1rem]',
        view === 'savedNotes' && 'yv:items-center',
        view === 'edit' &&
          !confirmationTitle &&
          'yv:items-center yv:[margin-inline:-1.5rem] yv:[margin-block-start:-1.5rem] yv:[border-block-end-width:1px] yv:bg-card yv:px-6 yv:py-4 yv:@max-[14rem]:gap-1 yv:@max-[14rem]:px-2 yv:@max-[14rem]:[&_button]:size-[44px] yv:[overflow-wrap:anywhere]',
      )}
    >
      <div hidden={!!confirmationTitle} className="yv:shrink-0">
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
          {confirmationTitle ?? title}
        </DialogTitle>
        {!confirmationTitle && reference}
      </div>
      <div hidden={!!confirmationTitle} className="yv:shrink-0">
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
          <NoteVisibility draft={dialog.draft} saving={saving} onChange={onChange} />
        )}
      </div>
    </div>
  );
}

export function BibleReaderNotesDialog({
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
}: NotesDialogProps): ReactElement {
  const referenceId = useId();

  const [animateEdit, setAnimateEdit] = useState(false);
  const [listHeight, setListHeight] = useState<number>();
  const { view, focusNoteId } = dialog;
  const draft = view === 'savedNotes' ? undefined : dialog.draft;
  const chapter = view === 'savedNotes' ? dialog.chapter : dialog.draft.selection.chapter;
  const hasDraftChanges = !!draft && hasNoteDraftChanges(draft);
  const shouldConfirmDiscard = hasDraftChanges || draft?.uncertainUpdate !== undefined;
  const prompt = useNoteConfirmation({
    keepsDraftText: !!draft?.text && hasDraftChanges,
    onReplace: onEdit,
    savedNotes,
    onDelete,
  });
  const { confirmation } = prompt;
  const focus = useNoteDialogFocus({
    view,
    requestId: draft?.requestId,
    focusNoteId,
    savedNotesStatus,
    confirming: !!confirmation,
  });
  const { contentRef, cancelPendingFocus } = focus;

  function request(next: Confirmation) {
    focus.rememberFocus();
    prompt.request(next);
  }

  function requestDismiss(action: NoteDismissAction) {
    if (saving) return;
    if (confirmation) prompt.cancel();
    else if (shouldConfirmDiscard) request({ kind: 'discard', action });
    else if (action === 'back') onBack();
    else onDismiss('cancel');
  }

  function requestEdit(attachment: AttachedNote, pointer: boolean) {
    if (saving) return;
    setAnimateEdit(pointer);
    // Back can temporarily have no rows while the chapter refreshes. Keep
    // the centered dialog at its previous size without retaining note text.
    if (view === 'savedNotes') setListHeight(contentRef.current?.offsetHeight);
    if (shouldConfirmDiscard || draft?.recovery) {
      request({ kind: 'replace', noteId: attachment.note.id });
    } else onEdit?.(attachment);
  }

  function confirm() {
    if (confirmation?.kind === 'discard') {
      if (confirmation.action === 'back') {
        onBack();
        prompt.cancel();
      } else onDismiss('discard');
    } else
      void prompt.confirmSavedNoteAction(view === 'savedNotes' ? focus.afterListDelete : undefined);
  }

  const form = {
    saving,
    failed,
    onChange,
    onSave,
    controlledColors,
    theme,
    editorRef: focus.editorRef,
    cancelPendingFocus,
    hidden: !!confirmation,
  };
  const editedNote =
    onDelete && view === 'edit'
      ? savedNotes.find(({ note }) => note.id === dialog.draft.original?.id)
      : undefined;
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
        onOpenAutoFocus={focus.onOpenAutoFocus}
        className={cn(
          'yv:reader-notes yv:box-border yv:any-pointer-coarse:[&_button]:touch-hitbox yv:rounded-[24px] yv:overflow-y-auto',
          view === 'edit' && !confirmation && 'yv:@container yv:bg-muted',
        )}
      >
        <NotesDialogHeader
          dialog={dialog}
          referenceId={referenceId}
          saving={saving}
          onChange={onChange}
          requestDismiss={requestDismiss}
          confirmationTitle={prompt.copy?.title}
          focus={focus}
        />
        {view === 'edit' ? (
          <EditNoteView
            {...form}
            draft={dialog.draft}
            referenceId={referenceId}
            animate={animateEdit}
            onDelete={
              editedNote ? () => request({ kind: 'delete', noteId: editedNote.note.id }) : undefined
            }
            loadingDelete={!!onDelete && savedNotesStatus === 'loading'}
          />
        ) : (
          <>
            {view === 'create' && (
              <CreateNoteView
                {...form}
                draft={dialog.draft}
                onCancel={() => requestDismiss('close')}
              />
            )}
            <SavedNotesView
              notes={savedNotes}
              status={view === 'savedNotes' ? savedNotesStatus : 'ready'}
              hidden={!!confirmation}
              bookName={bookName}
              chapter={chapter}
              onEdit={onEdit && requestEdit}
              onDelete={onDelete && (({ note }) => request({ kind: 'delete', noteId: note.id }))}
              busy={saving}
              editButtonFocusTarget={
                focusNoteId ? { id: focusNoteId, ref: focus.editButtonRef } : undefined
              }
            />
          </>
        )}
        <NoteConfirmationActions
          bookName={bookName}
          chapter={chapter}
          cancelRef={focus.cancelRef}
          prompt={prompt}
          onConfirm={confirm}
        />
      </DialogContent>
    </Dialog>
  );
}
