'use client';
import {
  Fragment,
  useId,
  useLayoutEffect,
  type RefObject,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { GlobeIcon } from './icons/globe';
import { formatVerseNumbers } from '@/lib/verse-share';
import { cn } from '@/lib/utils';
import {
  HIGHLIGHT_COLORS,
  highlightColorNameKey,
  isPaletteHighlightColor,
} from '@/lib/highlight-colors';
import { HighlightColorCircle } from './highlight-color-circle';
import { NoteRequestButton, NoteRequestError } from './bible-reader-note-confirmation';
import { Button } from './ui/button';
import { Textarea } from './ui/textarea';
import { canSaveNoteDraft, type NoteDraft, type NoteDraftFields } from './use-bible-reader-note';

type FieldProps = {
  draft: NoteDraft;
  saving: boolean;
  onChange: (fields: Partial<NoteDraftFields>) => void;
};

export type NoteFormProps = FieldProps & {
  failed: boolean;
  onSave: () => void;
  theme: 'light' | 'dark';
  editorRef: RefObject<HTMLTextAreaElement | null>;
  cancelPendingFocus: () => void;
  hidden: boolean;
  controlledColors?: {
    colors: string[];
    uniformColor: string | null;
    disabled: boolean;
    onChange: (color: string, remove: boolean) => void;
  };
};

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

export function NoteVisibility({ draft, saving, onChange }: FieldProps): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const visibilityId = useId();
  return (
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
}

function NoteColors({
  draft,
  controlledColors,
  saving,
  onChange,
  theme,
  editorRef,
}: NoteFormProps) {
  const { t } = useTranslation(undefined, { i18n });
  const showInheritedColors =
    !!controlledColors || (!draft.colorChanged && draft.color === (draft.initialColor ?? null));
  const selectedColors = new Set(
    controlledColors?.colors ??
      (showInheritedColors ? draft.initialColors : undefined) ??
      (draft.color ? [draft.color] : []),
  );

  return (
    <fieldset
      disabled={saving || controlledColors?.disabled}
      className={cn(
        'yv:flex yv:flex-wrap yv:gap-2',
        draft.original &&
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
}

function NoteEditor({ draft, editorRef, cancelPendingFocus, saving, onChange }: NoteFormProps) {
  const { t } = useTranslation(undefined, { i18n });
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor || globalThis.CSS?.supports?.('field-sizing', 'content')) {
      return;
    }
    const scrollTop = editor.scrollTop;
    editor.style.blockSize = 'auto';
    editor.style.blockSize = `${editor.scrollHeight}px`;
    editor.scrollTop = scrollTop;
  }, [draft.text, editorRef]);

  return (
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
        draft.original
          ? 'yv:[max-block-size:calc(6lh+1.5rem)] yv:md:text-base'
          : 'yv:[max-block-size:calc(3lh+1.5rem)] yv:text-[13px] yv:md:text-[13px]',
      )}
    />
  );
}

function NoteForm({
  draft,
  saving,
  failed,
  onSave,
  hidden,
  children,
  action,
}: NoteFormProps & { children: ReactNode; action: ReactNode }) {
  const { t } = useTranslation(undefined, { i18n });
  const canSave = canSaveNoteDraft(draft);
  return (
    <form
      aria-busy={saving}
      className={hidden ? 'yv:hidden' : 'yv:flex yv:flex-col yv:gap-4'}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave && !saving) onSave();
      }}
    >
      {children}
      <NoteRequestError failed={failed} />
      <div className="yv:flex yv:flex-wrap yv:items-center yv:justify-between yv:gap-2">
        {action}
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
  );
}

export function CreateNoteView({
  onCancel,
  ...props
}: NoteFormProps & { onCancel: () => void }): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const cancel = (
    <Button
      type="button"
      variant="ghost"
      disabled={props.saving}
      onClick={onCancel}
      className="yv:[block-size:48px] yv:rounded-full yv:text-base"
    >
      {t('cancel')}
    </Button>
  );
  return (
    <NoteForm {...props} action={cancel}>
      <NoteColors {...props} />
      <NoteEditor {...props} />
    </NoteForm>
  );
}

export function EditNoteView({
  referenceId,
  onDelete,
  loadingDelete,
  animate,
  ...props
}: NoteFormProps & {
  referenceId: string;
  onDelete?: () => void;
  loadingDelete: boolean;
  animate: boolean;
}): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const remove = (onDelete || loadingDelete) && (
    <Button
      type="button"
      variant="ghost"
      disabled={props.saving || !onDelete}
      onClick={onDelete}
      className="yv:[block-size:48px] yv:rounded-full yv:text-base yv:text-destructive-label yv:hover:text-destructive-label yv:dark:hover:bg-card"
    >
      {t('notesDelete')}
    </Button>
  );
  return (
    <div className={cn('yv:@max-[14rem]:-mx-4', animate && 'yv:note-edit-transition')}>
      <NoteForm {...props} action={remove}>
        <div className="yv:flex yv:flex-col yv:gap-4 yv:rounded-2xl yv:bg-card yv:p-3 yv:sm:p-4 yv:@max-[14rem]:px-2">
          <div className="yv:flex yv:flex-wrap yv:items-center yv:justify-between yv:gap-3">
            <p
              id={referenceId}
              dir="auto"
              className="yv:min-w-0 yv:flex-[1_1_10rem] yv:text-base yv:font-semibold yv:[overflow-wrap:anywhere]"
            >
              <EditReference selection={props.draft.selection} />
            </p>

            <NoteVisibility {...props} />
          </div>
          <NoteEditor {...props} />
          <NoteColors {...props} />
        </div>
      </NoteForm>
    </div>
  );
}
