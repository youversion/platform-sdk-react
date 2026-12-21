'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { getOwnShadowRoot, isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { Button } from './ui/button';
import { DialogDescription } from './ui/dialog';
import type { AttachedNote } from './use-bible-note-indicators';
import type { DeleteNoteOutcome } from './use-bible-reader-note';

type Confirmation = { kind: 'discard' } | { kind: 'replace' | 'delete'; noteId: string };
type ConfirmationStatus = 'pending' | 'failed' | null;

interface NoteConfirmation {
  confirmation: Confirmation | null;
  title: string | null;
  descriptionId: string;
  contentRef: RefObject<HTMLDivElement | null>;
  cancelRef: RefObject<HTMLButtonElement | null>;
  status: ConfirmationStatus;
  request: (next: Confirmation) => void;
  cancel: () => void;
  confirmSavedNoteAction: () => Promise<void>;
}

function confirmationCopy(t: typeof i18n.t, kind: Confirmation['kind'], hasUnsavedText = false) {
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
        message: hasUnsavedText ? t('notesDeleteMessage') : t('notesDeletePermanentMessage'),
        action: t('notesDelete'),
      };
  }
}

export function useNoteConfirmation({
  savedNotes,
  onReplace,
  onDelete,
}: {
  savedNotes: readonly AttachedNote[];
  onReplace?: (attachment: AttachedNote) => void;
  onDelete?: (attachment: AttachedNote) => Promise<DeleteNoteOutcome>;
}): NoteConfirmation {
  const { t } = useTranslation(undefined, { i18n });
  const descriptionId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const before = useRef<{ focus: HTMLElement | null; scrollTop: number } | null>(null);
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

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (confirmation) {
      if (content) content.scrollTop = 0;
      cancelRef.current?.focus({ preventScroll: true });
    } else if (content && before.current) {
      content.scrollTop = before.current.scrollTop;
      const focus = before.current.focus;
      (focus?.isConnected ? focus : content).focus({ preventScroll: true });
      before.current = null;
    }
  }, [confirmation]);

  function request(next: Confirmation) {
    const content = contentRef.current;
    if (content) {
      const active =
        getOwnShadowRoot(content)?.activeElement ?? content.ownerDocument.activeElement;
      const focus =
        isElementFromOwnerDocument(active, content, 'HTMLElement') && content.contains(active)
          ? active
          : null;
      before.current = { focus, scrollTop: content.scrollTop };
    }
    setPrompt({ confirmation: next, status: null });
  }

  function cancel() {
    if (status !== 'pending') setPrompt(null);
  }

  async function confirmSavedNoteAction() {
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
        setPrompt((current) => {
          if (current?.confirmation !== savedAction) return current;
          return outcome === 'failed' ? { confirmation: savedAction, status: 'failed' } : null;
        });
      }
    }
  }

  return {
    confirmation,
    title: confirmation ? confirmationCopy(t, confirmation.kind).title : null,
    descriptionId,
    contentRef,
    cancelRef,
    status,
    request,
    cancel,
    confirmSavedNoteAction,
  };
}

export function NoteConfirmationActions({
  prompt,
  hasUnsavedText = false,
  onConfirm,
}: {
  prompt: NoteConfirmation;
  hasUnsavedText?: boolean;
  onConfirm: () => void;
}): ReactElement | null {
  const { t } = useTranslation(undefined, { i18n });
  const { confirmation, descriptionId, cancelRef, status, cancel } = prompt;
  if (!confirmation) return null;
  const copy = confirmationCopy(t, confirmation.kind, hasUnsavedText);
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
        <p dir="auto" role="alert" className="yv:text-sm yv:text-destructive">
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
