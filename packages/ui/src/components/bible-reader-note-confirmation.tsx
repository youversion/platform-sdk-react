'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import { getOwnShadowRoot, isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { Button } from './ui/button';
import { DialogDescription } from './ui/dialog';
import type { AttachedNote } from './use-bible-note-indicators';
import type { DeleteNoteOutcome } from './use-bible-reader-note';

export type NoteDismissAction = 'back' | 'close';

type Confirmation =
  | { kind: 'discard'; action: NoteDismissAction }
  | { kind: 'replace' | 'delete'; noteId: string };
type ConfirmationStatus = 'pending' | 'failed' | null;

interface NoteConfirmation {
  confirmation: Confirmation | null;
  copy: ReturnType<typeof confirmationCopy> | null;
  descriptionId: string;
  contentRef: RefObject<HTMLDivElement | null>;
  cancelRef: RefObject<HTMLButtonElement | null>;
  status: ConfirmationStatus;
  request: (next: Confirmation) => void;
  cancel: () => void;
  confirmSavedNoteAction: () => Promise<void>;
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
  postDeleteFocusRef,
}: {
  keepsDraftText: boolean;
  onReplace?: (attachment: AttachedNote) => void;
  savedNotes: readonly AttachedNote[];
  onDelete?: (attachment: AttachedNote) => Promise<DeleteNoteOutcome>;
  postDeleteFocusRef?: RefObject<HTMLButtonElement | null>;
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
  const targetNote =
    confirmation && confirmation.kind !== 'discard'
      ? savedNotes.find(({ note }) => note.id === confirmation.noteId)
      : undefined;
  if (
    (confirmation?.kind === 'replace' && (!onReplace || !targetNote)) ||
    (confirmation?.kind === 'delete' && (!onDelete || (!targetNote && status !== 'pending')))
  ) {
    setPrompt(null);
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
    if (!confirmation || !targetNote || status === 'pending') return;
    if (confirmation.kind === 'replace') {
      onReplace?.(targetNote);
      cancel();
      return;
    }
    if (confirmation.kind !== 'delete' || !onDelete) return;
    setPrompt({ confirmation, status: 'pending' });
    const outcome = await onDelete(targetNote);
    if (outcome === 'dismiss' && before.current && postDeleteFocusRef?.current) {
      before.current = { focus: postDeleteFocusRef.current, scrollTop: 0 };
    }
    setPrompt((current) => {
      if (current?.confirmation !== confirmation) return current;
      return outcome === 'failed' ? { confirmation, status: 'failed' } : null;
    });
  }

  return {
    confirmation,
    copy: confirmation ? confirmationCopy(t, confirmation.kind, keepsDraftText) : null,
    descriptionId,
    contentRef,
    cancelRef,
    status,
    request,
    cancel,
    confirmSavedNoteAction,
  };
}

// Reserve the translated message's actual line count before a request fails.
export function NoteRequestError({ failed }: { failed: boolean }): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  return (
    <p
      dir="auto"
      role={failed ? 'alert' : undefined}
      aria-hidden={!failed}
      className={cn('yv:-my-2 yv:text-sm yv:text-destructive-label', !failed && 'yv:invisible')}
    >
      {t('generic.requestErrorBody')}
    </p>
  );
}

export function NoteConfirmationActions({
  prompt,
  onConfirm,
}: {
  prompt: NoteConfirmation;
  onConfirm: () => void;
}): ReactElement | null {
  const { t } = useTranslation(undefined, { i18n });
  const { copy, descriptionId, cancelRef, status, cancel } = prompt;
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
      {prompt.confirmation?.kind === 'delete' && <NoteRequestError failed={status === 'failed'} />}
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
