'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { BookmarkIcon } from './icons/bookmark';
import { GlobeIcon } from './icons/globe';
import {
  HIGHLIGHT_COLORS,
  highlightColorNameKey,
  isPaletteHighlightColor,
} from '@/lib/highlight-colors';
import { getOwnShadowRoot, isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { HighlightColorCircle } from './highlight-color-circle';
import { BibleReaderSavedNotes } from './bible-reader-saved-notes';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';
import { Textarea } from './ui/textarea';
import { hasNoteDraftChanges, type NoteDraft, type NoteDraftFields } from './use-bible-reader-note';
import type { AttachedNote } from './use-bible-note-indicators';

type NotesComposerProps = {
  draft: NoteDraft;
  saving: boolean;
  failed: boolean;
  onChange: (fields: Partial<NoteDraftFields>) => void;
  onSave: () => void;
  onDismiss: (intent: 'cancel' | 'discard') => void;
  theme: 'light' | 'dark';
  restoreFocusTarget: HTMLElement | null;
  savedNotes: AttachedNote[];
  bookName: string;
  controlledColors?: {
    colors: string[];
    uniformColor: string | null;
    disabled: boolean;
    onChange: (color: string, remove: boolean) => void;
  };
};

export function BibleReaderNotesComposer({
  draft,
  saving,
  failed,
  onChange,
  onSave,
  onDismiss,
  theme,
  restoreFocusTarget,
  savedNotes,
  bookName,
  controlledColors,
}: NotesComposerProps): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const referenceId = useId();
  const visibilityId = `${referenceId}-visibility`;
  const discardDescriptionId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const stayButtonRef = useRef<HTMLButtonElement>(null);
  const focusBeforeDiscard = useRef<HTMLElement | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const hasChanges = hasNoteDraftChanges(draft);
  // An interrupted save may already exist on the server and still needs a retry.
  const canSave = hasChanges || draft.recovery !== undefined;
  const showInheritedColors =
    !!controlledColors || (!draft.colorChanged && draft.color === (draft.initialColor ?? null));
  const selectedColors = new Set(
    controlledColors?.colors ??
      (showInheritedColors ? draft.initialColors : undefined) ??
      (draft.color ? [draft.color] : []),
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
  }, [draft.text]);

  useLayoutEffect(() => {
    if (confirmDiscard) {
      stayButtonRef.current?.focus({ preventScroll: true });
    } else {
      focusBeforeDiscard.current?.focus({ preventScroll: true });
      focusBeforeDiscard.current = null;
    }
  }, [confirmDiscard]);

  function requestDismiss() {
    if (saving) return;
    if (confirmDiscard) {
      setConfirmDiscard(false);
      return;
    }
    if (hasChanges) {
      const content = formRef.current?.parentElement;
      if (content) {
        const active =
          getOwnShadowRoot(content)?.activeElement ?? content.ownerDocument.activeElement;
        if (
          isElementFromOwnerDocument(active, content, 'HTMLElement') &&
          content.contains(active)
        ) {
          focusBeforeDiscard.current = active;
        }
      }
      setConfirmDiscard(true);
    } else {
      onDismiss('cancel');
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestDismiss();
      }}
    >
      <DialogContent
        scrollable
        theme={theme}
        restoreFocusTarget={restoreFocusTarget}
        {...(!confirmDiscard ? { 'aria-labelledby': referenceId } : {})}
        aria-describedby={confirmDiscard ? discardDescriptionId : undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          editorRef.current?.focus({ preventScroll: true });
        }}
        className="yv:box-border yv:[max-block-size:calc(100dvh-2rem)] yv:[max-inline-size:31.25rem] yv:rounded-[24px] yv:overflow-y-auto"
      >
        <div className="yv:flex yv:items-start yv:gap-3 yv:[margin-block-end:1rem]">
          {!confirmDiscard && <BookmarkIcon className="yv:shrink-0" aria-hidden="true" />}
          <div className="yv:min-w-0 yv:flex-1">
            <DialogTitle className="yv:text-base yv:font-semibold">
              {confirmDiscard ? t('notesDiscardTitle') : t('notesSave')}
            </DialogTitle>
            {!confirmDiscard && (
              <p
                id={referenceId}
                className="yv:text-[13px] yv:font-medium yv:text-muted-foreground"
              >
                <bdi dir="auto">{draft.selection.reference}</bdi>
              </p>
            )}
          </div>
          <div hidden={confirmDiscard} className="yv:shrink-0">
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
              className="yv:inline-flex yv:h-7 yv:cursor-pointer yv:items-center yv:gap-1.5 yv:rounded-full yv:border yv:border-input yv:bg-card yv:px-2 yv:text-xs yv:font-medium yv:transition-colors yv:hover:bg-secondary yv:focus-visible:outline-none yv:focus-visible:ring-2 yv:focus-visible:ring-ring yv:disabled:cursor-default yv:disabled:opacity-50"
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
              <span id={visibilityId}>
                {draft.visibility === 'private' ? t('notesPrivate') : t('notesPublic')}
              </span>
            </button>
          </div>
        </div>
        <form
          ref={formRef}
          aria-busy={saving}
          className={confirmDiscard ? 'yv:hidden' : 'yv:flex yv:flex-col yv:gap-4'}
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave && !saving) onSave();
          }}
        >
          <fieldset
            disabled={saving || controlledColors?.disabled}
            className="yv:flex yv:flex-wrap yv:gap-2"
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
          <Textarea
            ref={editorRef}
            rows={1}
            aria-label={t('notesPlaceholder')}
            placeholder={t('notesPlaceholder')}
            value={draft.text}
            onInput={(event) => onChange({ text: event.currentTarget.value })}
            readOnly={saving}
            dir="auto"
            className="yv:[min-block-size:3rem] yv:[max-block-size:calc(3lh+1.5rem)] yv:overflow-y-auto yv:resize-none yv:rounded-[8px] yv:border-0 yv:bg-secondary yv:p-3 yv:text-[13px] yv:font-medium yv:leading-snug yv:shadow-none yv:focus-visible:ring-1 yv:md:text-[13px]"
          />
          {failed && (
            <p role="alert" className="yv:text-sm yv:text-destructive">
              {t('generic.requestErrorBody')}
            </p>
          )}
          <div className="yv:flex yv:items-center yv:justify-between yv:gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={requestDismiss}
              className="yv:[block-size:48px] yv:rounded-full yv:text-base"
            >
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              disabled={saving || !canSave}
              className="yv:[block-size:48px] yv:[min-inline-size:81px] yv:rounded-full yv:px-6 yv:text-base"
            >
              {t('notesSave')}
            </Button>
          </div>
        </form>

        {!confirmDiscard && savedNotes.length > 0 && (
          <div className="yv:[margin-inline:-1.5rem] yv:[margin-block-end:-1.5rem] yv:[margin-block-start:1.5rem]">
            <BibleReaderSavedNotes
              notes={savedNotes}
              bookName={bookName}
              chapter={draft.selection.chapter}
            />
          </div>
        )}

        {confirmDiscard && (
          <div className="yv:flex yv:flex-col yv:gap-4">
            <DialogDescription
              id={discardDescriptionId}
              className="yv:text-sm yv:text-muted-foreground"
            >
              {t('notesDiscardMessage')}
            </DialogDescription>
            <div className="yv:flex yv:flex-wrap yv:justify-end yv:gap-2">
              <Button ref={stayButtonRef} type="button" variant="ghost" onClick={requestDismiss}>
                {t('cancel')}
              </Button>
              <Button type="button" variant="destructive" onClick={() => onDismiss('discard')}>
                {t('notesDiscard')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
