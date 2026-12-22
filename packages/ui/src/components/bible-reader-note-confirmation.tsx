'use client';
import { useId, useState, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { Button } from './ui/button';
import { DialogDescription } from './ui/dialog';
import type { AttachedNote } from './use-bible-note-indicators';
import type { DeleteNoteOutcome } from './use-bible-reader-note';

export type NoteDismissAction = 'back' | 'close';

export type Confirmation =
  | { kind: 'discard'; action: NoteDismissAction }
  | { kind: 'replace' | 'delete'; noteId: string };
type ConfirmationStatus = 'pending' | 'failed' | null;

interface NoteConfirmation {
  confirmation: Confirmation | null;
  copy: ReturnType<typeof confirmationCopy> | null;
  descriptionId: string;
  status: ConfirmationStatus;
  request: (next: Confirmation) => void;
  cancel: () => void;
  confirmSavedNoteAction: (onDeleted?: () => void) => Promise<void>;
}

function confirmationCopy(t: typeof i18n.t, kind: Confirmation['kind'], keepsDraftText: boolean) {
  switch (kind) {
    case 'discard':
      return {
        title: t('notesDiscardTitle'),
        message: t('notesDiscardMessage'),
        action: t('notesDiscard'),
      };
    case 'replace':
      return {
        title: t('notesReplaceTitle'),
        message: t('notesReplaceMessage'),
        action: t('notesReplace'),
      };
    case 'delete':
      return {
        title: t('notesDeleteTitle'),
        message: keepsDraftText ? t('notesDeleteMessage') : t('notesDeletePermanentMessage'),
        action: t('notesDelete'),
      };
  }
}

export function useNoteConfirmation({
  keepsDraftText,
  onReplace,
  savedNotes,
  onDelete,
}: {
  keepsDraftText: boolean;
  onReplace?: (attachment: AttachedNote) => void;
  savedNotes: readonly AttachedNote[];
  onDelete?: (attachment: AttachedNote) => Promise<DeleteNoteOutcome>;
}): NoteConfirmation {
  const { t } = useTranslation(undefined, { i18n });
  const descriptionId = useId();
  const [prompt, setPrompt] = useState<{
    confirmation: Confirmation;
    status: ConfirmationStatus;
  } | null>(null);
  const confirmation = prompt?.confirmation ?? null;
  const status = prompt?.status ?? null;
  const savedAction = confirmation?.kind === 'discard' ? null : confirmation;
  const targetNote = savedAction
    ? savedNotes.find(({ note }) => note.id === savedAction.noteId)
    : undefined;
  if (savedAction) {
    const handler = savedAction.kind === 'replace' ? onReplace : onDelete;
    if (!handler || (!targetNote && status !== 'pending')) setPrompt(null);
  }

  function request(next: Confirmation) {
    setPrompt({ confirmation: next, status: null });
  }

  function cancel() {
    if (status !== 'pending') setPrompt(null);
  }

  async function confirmSavedNoteAction(onDeleted?: () => void) {
    if (!savedAction || !targetNote || status === 'pending') return;
    switch (savedAction.kind) {
      case 'replace':
        onReplace?.(targetNote);
        cancel();
        return;
      case 'delete': {
        if (!onDelete) return;
        setPrompt({ confirmation: savedAction, status: 'pending' });
        const outcome = await onDelete(targetNote);
        if (outcome === 'dismiss') onDeleted?.();
        setPrompt((current) => {
          if (current?.confirmation !== savedAction) return current;
          return outcome === 'failed' ? { confirmation: savedAction, status: 'failed' } : null;
        });
      }
    }
  }

  return {
    confirmation,
    copy: confirmation ? confirmationCopy(t, confirmation.kind, keepsDraftText) : null,
    descriptionId,
    status,
    request,
    cancel,
    confirmSavedNoteAction,
  };
}

export function NoteConfirmationActions({
  prompt,
  cancelRef,
  onConfirm,
}: {
  prompt: NoteConfirmation;
  cancelRef: RefObject<HTMLButtonElement | null>;
  onConfirm: () => void;
}): ReactElement | null {
  const { t } = useTranslation(undefined, { i18n });
  const { copy, descriptionId, status, cancel } = prompt;
  if (!copy) return null;
  return (
    <div className="yv:flex yv:flex-col yv:gap-4" aria-busy={status === 'pending'}>
      <DialogDescription
        dir="auto"
        id={descriptionId}
        className="yv:text-sm yv:text-muted-foreground"
      >
        {copy.message}
      </DialogDescription>
      {status === 'failed' && (
        <p role="alert" dir="auto" className="yv:text-sm yv:text-destructive-label">
          {t('generic.requestErrorBody')}
        </p>
      )}
      <div className="yv:flex yv:flex-wrap yv:justify-end yv:gap-2">
        <Button
          ref={cancelRef}
          type="button"
          variant="ghost"
          disabled={status === 'pending'}
          onClick={cancel}
        >
          {t('cancel')}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={status === 'pending'}
          onClick={onConfirm}
        >
          {copy.action}
        </Button>
      </div>
    </div>
  );
}
