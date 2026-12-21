'use client';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { getOwnShadowRoot, isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import type { SavedNotesStatus } from './use-bible-note-indicators';

export type NoteDialogFocus = {
  contentRef: RefObject<HTMLDivElement | null>;
  cancelRef: RefObject<HTMLButtonElement | null>;
  editorRef: RefObject<HTMLTextAreaElement | null>;
  closeRef: RefObject<HTMLButtonElement | null>;
  editButtonRef: RefObject<HTMLButtonElement | null>;
  rememberFocus: () => void;
  afterListDelete: () => void;
  cancelPendingFocus: () => void;
  onOpenAutoFocus: (event: Event) => void;
};

export function useNoteDialogFocus({
  view,
  requestId,
  focusNoteId,
  savedNotesStatus,
  confirming,
}: {
  view: 'create' | 'edit' | 'savedNotes';
  requestId?: string;
  focusNoteId?: string;
  savedNotesStatus: SavedNotesStatus;
  confirming: boolean;
}): NoteDialogFocus {
  const contentRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const previous = useRef({ view, requestId });
  const pending = useRef<HTMLElement | null>(null);
  const returnTarget = useRef<{ focus: HTMLElement | null; scrollTop: number } | null>(null);

  function rememberFocus() {
    const content = contentRef.current;
    if (!content) return;
    const active = getOwnShadowRoot(content)?.activeElement ?? content.ownerDocument.activeElement;
    returnTarget.current = {
      focus:
        isElementFromOwnerDocument(active, content, 'HTMLElement') && content.contains(active)
          ? active
          : null,
      scrollTop: content.scrollTop,
    };
  }

  function afterListDelete() {
    // The initiating card is going away. Bring Close back into view.
    returnTarget.current = { focus: closeRef.current, scrollTop: 0 };
  }

  function cancelPendingFocus() {
    pending.current = null;
  }

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!confirming || !content) return;
    content.scrollTop = 0;
    cancelRef.current?.focus({ preventScroll: true });
  }, [confirming]);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (confirming || !content) return;
    const restore = returnTarget.current;
    returnTarget.current = null;
    const target = editButtonRef.current;
    // Delete can return to Create with the same request ID.
    if (previous.current.view !== view || previous.current.requestId !== requestId) {
      previous.current = { view, requestId };
      content.scrollTop = 0;
      if (editorRef.current) editorRef.current.scrollTop = 0;
      const fallback = editorRef.current ?? closeRef.current;
      (target ?? fallback)?.focus({ preventScroll: !focusNoteId });
      // Focusing the fallback can itself blur the previous control.
      pending.current = focusNoteId && !target && savedNotesStatus !== 'ready' ? fallback : null;
    } else if (restore) {
      content.scrollTop = restore.scrollTop;
      (restore.focus?.isConnected ? restore.focus : content).focus({ preventScroll: true });
    } else if (pending.current && savedNotesStatus === 'ready') {
      if (pending.current.matches(':focus')) target?.focus();
      pending.current = null;
    }
  }, [confirming, view, requestId, focusNoteId, savedNotesStatus]);

  function onOpenAutoFocus(event: Event) {
    event.preventDefault();
    const target =
      cancelRef.current ?? editButtonRef.current ?? editorRef.current ?? closeRef.current;
    target?.focus({ preventScroll: true });
  }

  return {
    contentRef,
    cancelRef,
    editorRef,
    closeRef,
    editButtonRef,
    rememberFocus,
    afterListDelete,
    cancelPendingFocus,
    onOpenAutoFocus,
  };
}
