'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import { getOwnShadowRoot, isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { buildVerseReference } from '@/lib/verse-share';
import { LoaderIcon } from './icons/loader';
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
  deleteTarget?: AttachedNote;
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
    deleteTarget: confirmation?.kind === 'delete' ? targetNote : undefined,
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

export function NoteRequestButton({
  pending,
  failed,
  disabled,
  children,
  ...props
}: ComponentProps<typeof Button> & { pending: boolean; failed: boolean }): ReactElement {
  const ref = useRef<HTMLButtonElement>(null);
  const wasPending = useRef(false);
  useLayoutEffect(() => {
    const button = ref.current;
    // Disabled actions can leave focus on the page or the dialog's focus trap.
    if (wasPending.current && !pending && failed && button) {
      const active = getOwnShadowRoot(button)?.activeElement ?? button.ownerDocument.activeElement;
      if (active === button.ownerDocument.body || active === button.closest('[role="dialog"]')) {
        button.focus();
      }
    }
    wasPending.current = pending;
  }, [pending, failed]);

  return (
    <Button {...props} ref={ref} disabled={disabled || pending} aria-busy={pending}>
      <span className="yv:relative yv:inline-grid yv:place-items-center">
        <span
          className={
            pending ? 'yv:opacity-0 yv:transition-opacity yv:delay-150 yv:duration-0' : undefined
          }
        >
          {children}
        </span>
        <LoaderIcon
          aria-hidden="true"
          className={cn(
            'yv:absolute yv:size-4',
            pending
              ? 'yv:motion-safe:animate-spin yv:transition-opacity yv:delay-150 yv:duration-0'
              : 'yv:opacity-0',
          )}
        />
      </span>
    </Button>
  );
}

export function NoteConfirmationActions({
  prompt,
  bookName,
  chapter,
  onConfirm,
}: {
  prompt: NoteConfirmation;
  bookName: string;
  chapter: string | number;
  onConfirm: () => void;
}): ReactElement | null {
  const { t } = useTranslation(undefined, { i18n });
  const { copy, descriptionId, cancelRef, status, cancel, deleteTarget } = prompt;
  const previewId = useId();
  // Keep the accessible description short too. CSS clamping only limits visible text.
  const preview = deleteTarget?.note.content
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/^(.{120}).+$/u, '$1…');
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
      {deleteTarget && (
        <div
          id={previewId}
          className="yv:rounded-[12px] yv:bg-muted yv:p-3 yv:text-sm yv:[overflow-wrap:anywhere]"
        >
          <p dir="auto" className="yv:font-semibold">
            {buildVerseReference({
              bookName,
              chapter,
              verses: deleteTarget.verses,
              versionAbbreviation: '',
            })}
          </p>
          {preview && (
            <p dir="auto" className="yv:mt-1 yv:line-clamp-2">
              {preview}
            </p>
          )}
        </div>
      )}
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
        <NoteRequestButton
          type="button"
          variant="destructive"
          aria-describedby={deleteTarget ? previewId : undefined}
          pending={status === 'pending'}
          failed={status === 'failed'}
          onClick={onConfirm}
        >
          {copy.action}
        </NoteRequestButton>
      </div>
    </div>
  );
}
