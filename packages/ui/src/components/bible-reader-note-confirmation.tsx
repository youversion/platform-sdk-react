'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { getOwnShadowRoot, isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { Button } from './ui/button';
import { DialogDescription } from './ui/dialog';
import type { AttachedNote } from './use-bible-note-indicators';
import type { DeleteNoteOutcome } from './use-bible-reader-note';

type Confirmation = { kind: 'discard' } | { kind: 'replace' | 'delete'; attachment: AttachedNote };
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
  confirmDelete: (
    remove: (attachment: AttachedNote) => Promise<DeleteNoteOutcome>,
  ) => Promise<void>;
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
  canReplace,
  canDelete,
}: {
  canReplace: boolean;
  canDelete: boolean;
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
  if (
    (confirmation?.kind === 'replace' && !canReplace) ||
    (confirmation?.kind === 'delete' && !canDelete)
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

  async function confirmDelete(remove: (attachment: AttachedNote) => Promise<DeleteNoteOutcome>) {
    if (confirmation?.kind !== 'delete' || status === 'pending') return;
    setPrompt({ confirmation, status: 'pending' });
    const outcome = await remove(confirmation.attachment);
    setPrompt((current) => {
      if (current?.confirmation !== confirmation) return current;
      return outcome === 'failed' ? { confirmation, status: 'failed' } : null;
    });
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
    confirmDelete,
  };
}

export function NoteConfirmationActions({
  kind,
  descriptionId,
  hasUnsavedText = false,
  cancelRef,
  status,
  onCancel,
  onConfirm,
}: {
  kind: Confirmation['kind'];
  descriptionId: string;
  hasUnsavedText?: boolean;
  cancelRef: RefObject<HTMLButtonElement | null>;
  status: ConfirmationStatus;
  onCancel: () => void;
  onConfirm: () => void;
}): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const copy = confirmationCopy(t, kind, hasUnsavedText);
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
          onClick={onCancel}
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
