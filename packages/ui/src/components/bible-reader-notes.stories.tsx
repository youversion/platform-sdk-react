import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  getHttpStatus,
  NotesClient,
  YouVersionAPIUsers,
  YouVersionPlatformConfiguration,
  type CreateNote,
  type Highlight,
} from '@youversion/platform-core';
import {
  useChapterNotes,
  useHighlights,
  useUpdateNote,
  useDeleteNote,
  useYVAuth,
} from '@youversion/platform-react-hooks';
import { http, HttpResponse } from 'msw';
import { getWorker } from 'msw-storybook-addon';
import { useState } from 'react';
import { expect, fn, spyOn, userEvent, within } from 'storybook/test';
import * as z from 'zod/mini';
import spanish from '@/i18n/locales/es.json';
import english from '@/i18n/locales/en.json';
import { globalHandlers } from '@/test/mocks/handlers';
import { YvComponentStyles } from '@/lib/yv-styles-components';
import { ReuseShadowBoundary } from '@/lib/shadow-isolation';
import { mockBooks } from '@/test/mock-data/books';
import mockPassages from '@/test/mock-data/passages.json';
import {
  clearPendingHighlight,
  peekPendingHighlights,
  stashPendingHighlight,
} from '@/lib/pending-highlight';
import {
  getBackgroundColorChannels,
  getColorChannels,
  verifyNativeBrowserKey,
  waitFor,
  waitForShadowContent,
  waitForShadowRoot,
} from '@/test/storybook-dom';
import { BibleReader, type BibleReaderRootProps } from './bible-reader';
import { BibleReaderNavigation } from './bible-reader-navigation';
import { BibleReaderSavedNotes } from './bible-reader-saved-notes';
import { BibleReaderNotesDialog } from './bible-reader-notes-dialog';
import type { AttachedNote } from './use-bible-note-indicators';
import type { NoteDraft } from './use-bible-reader-note';
import { BibleTextView } from './verse';
import { YouVersionProvider } from './YouVersionProvider';

const applyHighlightName = /^(Add \w+|Apply) highlight$/;
const removeHighlightName = /^(Remove \w+|Clear) highlight$/;
const pendingNoteKey = 'youversion-platform:pending-note';

const meta: Meta = {
  title: 'Components/BibleReader/Notes',
  // In the shared Firefox process, the Reader's network calls can bypass MSW
  // after switching preview files. The existing runner isolates tagged files.
  tags: ['shadow-fresh-process'],
  parameters: { layout: 'fullscreen' },
  render: () => <StoryReader />,
};
export default meta;
type Story = StoryObj<typeof meta>;

function readerVerse(root: ShadowRoot, verse: number) {
  return waitFor(() => {
    const target = root.querySelector<HTMLElement>(`.yv-v[v="${verse}"]`);
    if (!target) throw new Error(`Verse ${verse} is missing`);
    return target;
  });
}

async function selectVerses(root: ShadowRoot, verses: number[]) {
  for (const verse of verses) await userEvent.click(await readerVerse(root, verse));
}

async function fillEditor(editor: HTMLTextAreaElement, value: string) {
  if (__YV_STORYBOOK_VITEST__) {
    const { userEvent } = await import('vitest/browser');
    // Native keys avoid the WebDriver lookup of an escaped Radix ID in the shadow tree.
    editor.focus();
    editor.select();
    await userEvent.keyboard(value || '{Backspace}');
    return;
  }
  await userEvent.type(editor, value || '{Backspace}', {
    initialSelectionStart: 0,
    initialSelectionEnd: editor.value.length,
  });
}

async function readerOverlays(root: ShadowRoot) {
  return within(
    await waitFor(() => {
      const overlay = root.querySelector<HTMLElement>('[data-yv-shadow-local-overlay]');
      if (!overlay) throw new Error('Reader overlay is missing');
      return overlay;
    }),
  );
}

async function verifyNoteDialogName(
  root: ShadowRoot,
  dialog: HTMLElement,
  name: string,
  described = false,
) {
  // Radix's development warning checks document.getElementById, which cannot
  // see these labels. Verify both the name and the browser's shadow-local ARIA links.
  await expect(dialog.getRootNode()).toBe(root);
  await expect(dialog).toHaveAccessibleName(name);
  const labelId = dialog.getAttribute('aria-labelledby');
  if (!labelId) throw new Error('Note dialog has no label reference');
  const label = root.getElementById(labelId);
  await expect(label).not.toBeNull();
  // SAFETY: Match the reflected-ARIA check used by the sign-in shadow browser journey.
  const reflected = dialog as HTMLElement & {
    ariaLabelledByElements?: readonly Element[];
    ariaDescribedByElements?: readonly Element[];
  };
  await expect(reflected.ariaLabelledByElements).toEqual([label]);
  const descriptionId = dialog.getAttribute('aria-describedby');
  if (described) await expect(descriptionId).toBeTruthy();
  if (descriptionId) {
    const description = root.getElementById(descriptionId);
    await expect(description).not.toBeNull();
    await expect(description?.textContent).not.toBe('');
    await expect(label).toHaveAttribute('dir', 'auto');
    await expect(description).toHaveAttribute('dir', 'auto');
    await expect(reflected.ariaDescribedByElements).toEqual([description]);
  }
}

function tokenResponse(scope: string) {
  return HttpResponse.json({
    access_token: 'notes-story-token',
    expires_in: 3600,
    id_token: `e30.${btoa(JSON.stringify({ sub: 'notes-story-user', name: 'Reader' }))}.fixture`,
    refresh_token: 'notes-story-refresh',
    scope,
    token_type: 'Bearer',
  });
}

function stageCallback(state: string) {
  const callback = new URL(location.href);
  callback.searchParams.set('state', state);
  callback.searchParams.set('code', crypto.randomUUID());
  localStorage.setItem('youversion-auth-state', state);
  localStorage.setItem('youversion-auth-code-verifier', 'notes-story-verifier');
  localStorage.setItem('youversion-auth-redirect-uri', callback.origin);
  history.replaceState(history.state, '', callback);
}

async function prepareCallback() {
  YouVersionPlatformConfiguration.clearAuthTokens();
  const originalNotesCallbackUrl = location.href;
  stageCallback('notes-story-state');
  return { originalNotesCallbackUrl };
}

async function prepareSignedOut() {
  YouVersionPlatformConfiguration.clearAuthTokens();
  return { originalNotesCallbackUrl: location.href };
}

type Play = NonNullable<Story['play']>;

function withWritableSession(play: Play): Play {
  return async (context) => {
    try {
      await play(context);
    } finally {
      YouVersionPlatformConfiguration.clearAuthTokens();
      const url = z.url().parse(context.loaded.originalNotesCallbackUrl);
      history.replaceState(history.state, '', url);
    }
  };
}

const writableSession = {
  msw: {
    handlers: [
      http.post('*/auth/token', () => tokenResponse('profile read_notes write_notes')),
      http.get('*/v1/highlights', () => HttpResponse.json({ data: [], next_page_token: null })),
      http.get('*/v1/notes', () => new HttpResponse(null, { status: 204 })),
      ...globalHandlers,
    ],
  },
};

function sessionWithNotes(...notes: object[]) {
  return {
    msw: {
      handlers: [
        http.get('*/v1/notes', () => HttpResponse.json({ data: notes })),
        ...writableSession.msw.handlers,
      ],
    },
  };
}

type NoteRequest = Omit<CreateNote, 'passage'> & {
  passage: { bible_id: number; passage_id: string };
};

const noteResponse = (body: NoteRequest) =>
  HttpResponse.json({ ...body, id: 'saved-note' }, { status: 201 });

function deferred<T>() {
  let resolve!: (result: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function openComposer(root: ShadowRoot, reference: string) {
  const overlays = await readerOverlays(root);
  const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
  // Save snapshots the passage label. Wait for the book title before it can capture "JHN".
  await waitFor(() => expect(root.querySelector('h1')).toHaveTextContent('John'));
  await userEvent.click(actions.getByRole('button', { name: 'Save' }));
  const composer = await overlays.findByRole('dialog', { name: reference });
  await waitFor(() => expect(composer).toBeVisible());
  await waitFor(() => expect(overlays.queryByRole('dialog', { name: 'Verse actions' })).toBeNull());
  return { overlays, composer: within(composer) };
}

async function pressEscape() {
  const nativeKeys = await verifyNativeBrowserKey('{Escape}', () => Promise.resolve());
  if (!nativeKeys) await userEvent.keyboard('{Escape}');
}

async function expectSwatchBorder(swatch: HTMLElement | undefined, expectedColor: string) {
  if (!swatch) throw new Error('Reader highlight swatch is missing');
  const { ownerDocument } = swatch;
  const style = getComputedStyle(swatch);
  await expect(style.borderTopWidth).toBe('1px');
  await expect(style.borderTopStyle).toBe('solid');
  await expect(getColorChannels(style.borderTopColor, ownerDocument)).toEqual(
    getColorChannels(expectedColor, ownerDocument),
  );
}

export const SavePassage: Story = {
  render: function CustomNotesReader() {
    const [includeSave, setIncludeSave] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setIncludeSave(true)}>
          Include Save
        </button>
        <div className="yv:h-screen">
          <BibleReader.Root
            defaultBook="JHN"
            defaultChapter="1"
            defaultVersionId={111}
            verseActionItems={['highlights', 'copy', 'share']}
            includeSave={includeSave}
          >
            <BibleReader.Content />
          </BibleReader.Root>
        </div>
      </>
    );
  },
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const saved = deferred<{ body: NoteRequest; authorization: string | null }>();
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        saved.resolve({ body, authorization: request.headers.get('authorization') });
        return noteResponse(body);
      }),
    );
    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [4, 1, 3]);
    const overlays = await readerOverlays(root);
    const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
    await expect(actions.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    await expect(actions.getByRole('button', { name: 'Share' })).toBeInTheDocument();
    await expectSwatchBorder(
      actions.getAllByRole('button', { name: applyHighlightName })[0],
      'rgba(18, 18, 18, 0.2)',
    );
    await expect(actions.queryByRole('button', { name: 'Save' })).toBeNull();
    within(canvasElement).getByRole('button', { name: 'Include Save' }).click();
    await waitFor(() =>
      expect(
        actions
          .getAllByRole('button')
          .map((button) => button.textContent)
          .filter(Boolean),
      ).toEqual(['Copy', 'Share', 'Save']),
    );
    const { composer } = await openComposer(root, 'John 1:1, John 1:3-4');
    const editor = composer.getByRole('textbox', { name: 'Add Note…' });
    await expect(editor).toHaveValue('');
    if (window.matchMedia('(any-pointer: coarse)').matches) {
      await expect(parseFloat(getComputedStyle(editor).fontSize)).toBeGreaterThanOrEqual(16);
    }
    await expect(composer.getByRole('switch', { name: 'Visibility' })).not.toBeChecked();
    await expect(composer.getByRole('switch')).toHaveAccessibleDescription('Private');
    await expect(composer.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.click(composer.getByRole('switch'));
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await expect(await saved.promise).toEqual({
      authorization: 'Bearer notes-story-token',
      body: {
        request_id: expect.stringMatching(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i),
        content: '',
        status: 'public',
        passage: { bible_id: 111, passage_id: 'JHN.1.1+JHN.1.3-4' },
      },
    });
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
  }),
};

export const EditAndRetry: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  globals: { theme: 'dark' },
  parameters: writableSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const requests: NoteRequest[] = [];
    const updates: Pick<NoteRequest, 'content' | 'status' | 'color'>[] = [];
    let stored: NoteRequest | undefined;
    const validationFailures = [400, 422, 413].flatMap((status) => [
      HttpResponse.error(),
      new HttpResponse(null, { status }),
    ]);
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        requests.push(body);
        const failure = validationFailures.shift();
        if (failure) return failure;
        if (stored) return noteResponse(stored);
        stored = body;
        return HttpResponse.error();
      }),
      http.patch<never, Pick<NoteRequest, 'content' | 'status' | 'color'>>(
        '*/v1/notes/saved-note',
        async ({ request }) => {
          if (!stored) return new HttpResponse(null, { status: 404 });
          const update = await request.json();
          updates.push(update);
          stored = { ...stored, ...update, content: update.content.trim() };
          return updates.length === 1 ? HttpResponse.error() : noteResponse(stored);
        },
      ),
    );
    const root = await waitForShadowRoot(canvasElement);
    const settings = root.querySelector<HTMLButtonElement>('button[aria-label="Settings"]');
    if (!settings) throw new Error('Reader settings control is missing');
    settings.focus();
    await selectVerses(root, [2]);
    const actions = within(
      await (await readerOverlays(root)).findByRole('dialog', { name: 'Verse actions' }),
    );
    await expectSwatchBorder(
      actions.getAllByRole('button', { name: applyHighlightName })[0],
      'rgba(255, 255, 255, 0.2)',
    );
    const { overlays, composer } = await openComposer(root, 'John 1:2');
    const editor = composer.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add Note…' });
    await waitFor(() => expect(root.activeElement).toBe(editor));
    const colors = within(composer.getByRole('group', { name: 'Highlight colors' }));
    const palette = ['yellow', 'green', 'blue', 'orange', 'pink', 'purple'];
    await expect(
      colors.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual(palette);
    const selected = colors.getByRole('button', { name: 'orange' });
    await expect(getBackgroundColorChannels(selected)).toEqual([79, 70, 60, 255]);

    async function confirmDirty() {
      await userEvent.click(composer.getByRole('button', { name: 'Cancel' }));
      const confirmation = await overlays.findByRole('dialog', { name: 'Discard note?' });
      await userEvent.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
      await waitFor(() =>
        expect(overlays.queryByRole('dialog', { name: 'Discard note?' })).toBeNull(),
      );
    }

    await fillEditor(editor, 'First thought ');
    editor.focus();
    await verifyNativeBrowserKey('{Shift>}{Tab}{/Shift}', async () => {
      await expect(root.activeElement).toBe(colors.getByRole('button', { name: 'purple' }));
    });
    await verifyNativeBrowserKey('{Tab}', async () => {
      await expect(root.activeElement).toBe(editor);
    });
    const dismiss = composer.getByRole('button', { name: 'Cancel' });
    dismiss.focus();
    const nativeKeys = await verifyNativeBrowserKey('{Enter}', async () => {
      const confirmation = within(await overlays.findByRole('dialog', { name: 'Discard note?' }));
      const stay = confirmation.getByRole('button', { name: 'Cancel' });
      const discard = confirmation.getByRole('button', { name: 'Discard' });
      await waitFor(() => expect(root.activeElement).toBe(stay));
      await verifyNativeBrowserKey('{Tab}', async () => expect(root.activeElement).toBe(discard));
      await verifyNativeBrowserKey('{Tab}', async () => expect(root.activeElement).toBe(stay));
      await verifyNativeBrowserKey('{Escape}', async () => {
        await waitFor(() =>
          expect(overlays.queryByRole('dialog', { name: 'Discard note?' })).toBeNull(),
        );
        await waitFor(() => expect(root.activeElement).toBe(dismiss));
      });
    });
    if (!nativeKeys) await confirmDirty();
    await expect(editor).toHaveValue('First thought ');
    await fillEditor(editor, '');

    const privacy = composer.getByRole('switch', { name: 'Visibility' });
    const initialWidth = privacy.offsetWidth;
    privacy.focus();
    const toggledWithEnter = await verifyNativeBrowserKey('{Enter}', async () => {
      await expect(privacy).toBeChecked();
    });
    if (!toggledWithEnter) await userEvent.click(privacy);
    await expect(privacy.offsetWidth).toBe(initialWidth);
    await confirmDirty();
    await expect(privacy).toBeChecked();
    await expect(privacy).toHaveAccessibleDescription('Public');
    privacy.focus();
    await verifyNativeBrowserKey('{Escape}', async () => {
      await overlays.findByRole('dialog', { name: 'Discard note?' });
      await verifyNativeBrowserKey('{Escape}', async () => {
        await waitFor(() => expect(root.activeElement).toBe(privacy));
      });
    });
    const toggledWithSpace = await verifyNativeBrowserKey(' ', async () => {
      await expect(privacy).not.toBeChecked();
    });
    if (!toggledWithSpace) await userEvent.click(privacy);

    await userEvent.click(selected);
    await confirmDirty();
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    await expect(
      colors.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual(palette);

    await userEvent.click(composer.getByRole('switch'));
    for (const status of [400, 422, 413]) {
      const rejectedText = `Rejected thought ${status}`;
      await fillEditor(editor, rejectedText);
      const retrySave = composer.getByRole('button', { name: 'Save' });
      const top = retrySave.offsetTop;
      retrySave.focus();
      await userEvent.click(retrySave);
      await expect(await composer.findByRole('alert')).toBeVisible();
      await expect(retrySave.offsetTop).toBe(top);
      await expect(root.activeElement).toBe(retrySave);
      await expect(requests.at(-1)?.content).toBe(rejectedText);
      await fillEditor(editor, 'First thought ');
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await expect(await composer.findByRole('alert')).toBeVisible();
      await expect(requests.at(-1)?.content).toBe(rejectedText);
    }

    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(requests.at(-1)?.content).toBe('First thought '));
    await expect(await composer.findByRole('alert')).toBeVisible();
    await expect(editor).toHaveValue('First thought ');
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    await expect(composer.getByRole('switch')).toBeChecked();
    await fillEditor(editor, 'Edited thought');
    await userEvent.click(composer.getByRole('switch'));
    await userEvent.click(selected);
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(updates).toEqual([{ content: 'Edited thought', status: 'private', color: null }]),
    );
    await waitFor(() => expect(composer.getByRole('alert')).toBeVisible());
    await expect(editor).toHaveValue('Edited thought');
    await expect(composer.getByRole('switch')).not.toBeChecked();
    await expect(selected).toHaveAttribute('aria-pressed', 'false');

    // PATCH cannot clear already saved text. The empty draft remains editable.
    await fillEditor(editor, '');
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(composer.getByRole('alert')).toBeVisible());
    await expect(editor).toHaveValue('');

    // The lost update may have reached the server. Restore the original fields;
    // a successful PATCH may trim the replacement text.
    await fillEditor(editor, 'First thought ');
    await userEvent.click(composer.getByRole('switch'));
    await userEvent.click(selected);
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(root.activeElement).toBe(settings));

    const common = {
      request_id: expect.stringMatching(/^[\da-f-]{36}$/i),
      status: 'public',
      color: 'ffdca7',
      passage: { bible_id: 111, passage_id: 'JHN.1.2' },
    };
    await expect(requests).toEqual([
      ...[400, 422, 413].flatMap((status) => [
        { ...common, content: `Rejected thought ${status}` },
        { ...common, content: `Rejected thought ${status}` },
      ]),
      { ...common, content: 'First thought ' },
      { ...common, content: 'First thought ' },
    ]);
    await expect(new Set(requests.map(({ request_id }) => request_id)).size).toBe(1);
    await expect(updates).toEqual([
      { content: 'Edited thought', status: 'private', color: null },
      { content: 'First thought ', status: 'public', color: 'ffdca7' },
    ]);
    await expect(stored).toEqual({ ...requests[2], content: 'First thought' });
  }),
};

export const SavesDraftAfterDeletingRecoveredNote: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const creates: NoteRequest[] = [];
    const updates: string[] = [];
    let stored: (NoteRequest & { id: string }) | undefined;
    getWorker().use(
      http.get('*/v1/notes', () => HttpResponse.json({ data: stored ? [stored] : [] })),
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        creates.push(body);
        if (stored?.request_id === body.request_id)
          return HttpResponse.json(stored, { status: 201 });
        stored = { ...body, id: `note-${creates.length}` };
        return creates.length === 1
          ? HttpResponse.error()
          : HttpResponse.json(stored, { status: 201 });
      }),
      http.patch<{ id: string }>('*/v1/notes/:id', ({ params }) => {
        updates.push(params.id);
        return new HttpResponse(null, { status: stored?.id === params.id ? 500 : 404 });
      }),
      http.delete<{ id: string }>('*/v1/notes/:id', ({ params }) => {
        if (stored?.id !== params.id) return new HttpResponse(null, { status: 404 });
        stored = undefined;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [2]);
    const { overlays, composer } = await openComposer(root, 'John 1:2');
    const editor = composer.getByRole<HTMLTextAreaElement>('textbox');
    const save = composer.getByRole('button', { name: 'Save' });
    await fillEditor(editor, 'Original thought');
    await userEvent.click(save);
    await expect(await composer.findByRole('alert')).toBeVisible();

    await fillEditor(editor, 'Keep this revision');
    await userEvent.click(composer.getByRole('switch', { name: 'Visibility' }));
    await userEvent.click(composer.getByRole('button', { name: 'green' }));
    await userEvent.click(save);
    await expect(await composer.findByRole('alert')).toBeVisible();
    await expect(creates).toHaveLength(2);
    await expect(creates[1]).toEqual(creates[0]);
    await expect(updates).toEqual(['note-1']);
    const row = within(await composer.findByRole('article', { name: /John 1:2$/ }));
    await expect(row.getByText('Original thought')).toBeVisible();
    await userEvent.click(row.getByRole('button', { name: /^Delete\b/ }));
    const confirmation = within(
      await overlays.findByRole('dialog', { name: english.notesDeleteTitle }),
    );
    await userEvent.click(confirmation.getByRole('button', { name: 'Delete' }));

    const resumed = within(await overlays.findByRole('dialog', { name: 'John 1:2' }));
    await waitFor(() => expect(resumed.queryByText('Original thought')).toBeNull());
    await expect(resumed.getByRole('textbox')).toHaveValue('Keep this revision');
    await expect(resumed.getByRole('switch', { name: 'Visibility' })).toBeChecked();
    await expect(resumed.getByRole('button', { name: 'green' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(resumed.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(creates).toHaveLength(3));
    await expect(creates[2]).toMatchObject({
      content: 'Keep this revision',
      status: 'public',
      color: 'b4ffc1',
      passage: { bible_id: 111, passage_id: 'JHN.1.2' },
    });
    await expect(creates[2]?.request_id).not.toBe(creates[0]?.request_id);
    await expect(updates).toEqual(['note-1']);
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
  }),
};

export const SavesDraftAfterCreateReplayReturnsNotFound: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const creates: NoteRequest[] = [];
    let stored: NoteRequest | undefined;
    let deletedRequestId: string | undefined;
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        creates.push(body);
        if (body.request_id === deletedRequestId) return new HttpResponse(null, { status: 404 });
        stored = body;
        return creates.length === 1 ? HttpResponse.error() : noteResponse(body);
      }),
    );

    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [2]);
    const { overlays, composer } = await openComposer(root, 'John 1:2');
    const editor = composer.getByRole<HTMLTextAreaElement>('textbox');
    const save = composer.getByRole('button', { name: 'Save' });
    await fillEditor(editor, 'Original thought');
    await userEvent.click(save);
    await waitFor(() => expect(composer.getByRole('alert')).toBeVisible());
    await expect(stored).toEqual(creates[0]);
    // Another client deletes the note while this Reader still has the failed draft.
    deletedRequestId = stored?.request_id;
    await expect(deletedRequestId).toBeTruthy();
    stored = undefined;

    await fillEditor(editor, 'Latest thought');
    save.focus();
    await userEvent.click(save);
    await waitFor(() => expect(creates).toEqual([creates[0], creates[0]]));
    const resumed = await waitFor(async () => {
      const dialog = within(overlays.getByRole('dialog', { name: 'John 1:2' }));
      await expect(dialog.getByRole('alert')).toBeVisible();
      return dialog;
    });
    await expect(resumed.getByRole('textbox')).toHaveValue('Latest thought');
    await expect(root.activeElement).toBe(save);

    await userEvent.click(resumed.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(creates).toHaveLength(3));
    await expect(creates[2]?.request_id).not.toBe(deletedRequestId);
    await expect(stored).toEqual({
      ...creates[0],
      request_id: creates[2]?.request_id,
      content: 'Latest thought',
    });
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
  }),
};

const yellow = { bible_id: 111, passage_id: 'JHN.1.1', color: 'ffec5b' };
const green = { ...yellow, color: 'b4ffc1' };
const highlightPage = (highlight: typeof yellow) =>
  HttpResponse.json({ data: [highlight], next_page_token: null });

const rangeNote = {
  id: 'range',
  passage: { bible_id: 111, passage_id: 'JHN.1.1-2+JHN.1.4' },
  content: 'One range and one verse',
  status: 'private',
  color: 'ffec5b',
  created_dt: new Date(Date.now() - 3.1 * 86_400_000).toISOString(),
};
const singleNote = {
  id: 'single',
  passage: { bible_id: 111, passage_id: 'JHN.1.2' },
  content: 'One verse only',
  status: 'public',
  created_dt: rangeNote.created_dt,
};
const editRangeNoteName = /^You added a note on John 1:1-2,4$/;
const editableRangeNote = {
  ...rangeNote,
  status: 'public',
  title: 'Existing title',
  tags: ['study'],
};

async function openVerseTwoNotes(root: ShadowRoot) {
  // Wait for the book title so the composer does not capture the fallback “JHN 1:2”.
  const reader = within(await waitForShadowContent(root));
  await waitFor(() => reader.getByRole('heading', { name: 'John 1' }));
  const marker = await within(await readerVerse(root, 2)).findByRole('button', { name: 'Notes 2' });
  await userEvent.click(marker);
  const overlays = await readerOverlays(root);
  const dialog = await overlays.findByRole('dialog', { name: 'John 1:2' });
  return { marker, overlays, dialog, list: within(dialog) };
}

function setNotesScope(scope: string, authorizationId?: string) {
  YouVersionPlatformConfiguration.saveAuthData(
    'notes-story-token',
    'notes-story-refresh',
    new Date('2100-01-01'),
    { userId: 'notes-story-user', scope, ...(authorizationId != null && { authorizationId }) },
  );
}

export const EditsSavedNote: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: sessionWithNotes(editableRangeNote),
  play: withWritableSession(async ({ canvasElement }) => {
    let saved = editableRangeNote;
    const updates: unknown[] = [];
    const refresh = deferred<void>();
    const releaseRefresh = deferred<void>();
    getWorker().use(
      http.get('*/v1/notes', () => HttpResponse.json({ data: [saved] })),
      http.get('*/v1/highlights', async () => {
        if (saved.content === rangeNote.content) return highlightPage(yellow);
        refresh.resolve();
        await releaseRefresh.promise;
        return HttpResponse.json({
          data: [
            { ...yellow, color: saved.color },
            { ...green, passage_id: 'JHN.1.3' },
          ],
        });
      }),
      http.patch<never, Partial<typeof saved>>('*/v1/notes/range', async ({ request }) => {
        const patch = await request.json();
        updates.push(patch);
        saved = { ...saved, ...patch };
        if (updates.length === 1) return HttpResponse.error();
        return HttpResponse.json(saved);
      }),
    );
    const root = await waitForShadowRoot(canvasElement);
    const painted = await readerVerse(root, 1);
    await waitFor(() => expect(getBackgroundColorChannels(painted)).toEqual([255, 236, 91, 255]));
    const marker = await within(await readerVerse(root, 2)).findByRole('button', {
      name: 'Notes 2',
    });
    await selectVerses(root, [2]);
    const { overlays, composer: notesDialog } = await openComposer(root, 'John 1:2');
    const initialDialog = overlays.getByRole('dialog', { name: 'John 1:2' });
    await verifyNoteDialogName(root, initialDialog, 'John 1:2');
    const row = within(notesDialog.getByRole('article', { name: /John 1:1-2,4$/ }));
    await userEvent.click(row.getByRole('button', { name: editRangeNoteName }));
    const composerDialog = await overlays.findByRole('dialog', { name: english.notesEdit });
    await expect(composerDialog).toBe(initialDialog);
    await verifyNoteDialogName(root, composerDialog, english.notesEdit, true);
    await expect(composerDialog).toHaveAccessibleDescription('John 1:1-2,4');
    const composer = within(composerDialog);
    await expect(composer.getByRole('heading', { name: english.notesEdit })).toBeVisible();
    await expect(composer.queryByRole('article')).toBeNull();
    await expect(composer.queryByRole('button', { name: english.cancel })).toBeNull();
    await fillEditor(composer.getByRole<HTMLTextAreaElement>('textbox'), 'Discard on Back');
    const back = composer.getByRole('button', { name: english.back });
    await userEvent.click(back);
    const backPrompt = within(await overlays.findByRole('dialog', { name: 'Discard note?' }));
    await userEvent.click(backPrompt.getByRole('button', { name: english.cancel }));
    await waitFor(() => expect(root.activeElement).toBe(back));
    await expect(composer.getByRole('textbox')).toHaveValue('Discard on Back');
    await userEvent.click(back);
    await userEvent.click(backPrompt.getByRole('button', { name: english.notesDiscard }));
    await expect(await overlays.findByRole('dialog', { name: 'John 1:2' })).toBe(initialDialog);
    await expect(composer.getByRole('textbox')).toHaveValue('');
    await expect(
      composer.getByRole('group', { name: english.highlightColorsAriaLabel }),
    ).toBeVisible();
    await expect(composer.getByRole('button', { name: english.cancel })).toBeVisible();
    await expect(composer.getByRole('button', { name: english.notesSave })).toBeDisabled();
    const savedNoteButton = composer.getByRole('button', { name: editRangeNoteName });
    await waitFor(() => expect(root.activeElement).toBe(savedNoteButton));
    const openedWithEnter = await verifyNativeBrowserKey('{Enter}', () => Promise.resolve());
    if (!openedWithEnter) savedNoteButton.click();
    await overlays.findByRole('dialog', { name: english.notesEdit });
    const editor = composer.getByRole<HTMLTextAreaElement>('textbox');
    // Keyboard focus must be visible immediately, even during the first frame.
    await expect(editor.form?.parentElement).toHaveStyle({
      opacity: '1',
      transitionDuration: '0s',
    });
    const save = composer.getByRole('button', { name: 'Save' });
    const savedColor = composer.getByRole('button', { name: 'yellow' });
    await expect(editor).toHaveValue(rangeNote.content);
    const swatches = composer.getByRole('group', { name: english.highlightColorsAriaLabel });
    await expect(swatches.getBoundingClientRect().top).toBeGreaterThan(
      editor.getBoundingClientRect().bottom,
    );
    await waitFor(() => expect(root.activeElement).toBe(editor));
    await expect(composer.getByRole('switch')).toBeChecked();
    await expect(savedColor).toHaveAttribute('aria-pressed', 'true');
    await expect(save).toBeDisabled();
    await fillEditor(editor, 'Change the saved text');
    await expect(save).toBeEnabled();
    await fillEditor(editor, rangeNote.content);
    await expect(save).toBeDisabled();
    const visibility = composer.getByRole('switch');
    // Starting a scroll on the switch must release the press without toggling it.
    const touch = { pointerType: 'touch', isPrimary: true, bubbles: true, composed: true };
    visibility.dispatchEvent(new PointerEvent('pointerdown', touch));
    await waitFor(() => expect(Number(getComputedStyle(visibility).opacity)).toBeLessThan(1));
    visibility.dispatchEvent(new PointerEvent('pointercancel', touch));
    await expect(getComputedStyle(visibility).opacity).toBe('1');
    await expect(visibility).toBeChecked();

    for (const control of [visibility, savedColor]) {
      await expect(getComputedStyle(control).touchAction).toBe('manipulation');
      await userEvent.click(control);
      await expect(save).toBeEnabled();
      await userEvent.click(composer.getByRole('button', { name: english.notesDelete }));
      const confirmation = await overlays.findByRole('dialog', { name: english.notesDeleteTitle });
      await expect(confirmation).toHaveAccessibleDescription(english.notesDeleteMessage);
      await userEvent.click(within(confirmation).getByRole('button', { name: english.cancel }));
      await expect(editor).toHaveValue(rangeNote.content);
      await userEvent.click(control);
      await expect(save).toBeDisabled();
    }
    await fillEditor(editor, 'Updated note text');
    await userEvent.click(savedColor);
    const saveTop = save.offsetTop;
    await userEvent.click(save);
    const saveError = await composer.findByRole('alert');
    await expect(save.offsetTop).toBe(saveTop);
    await expect(root.activeElement).toBe(save);
    await expect(saveError).toBeVisible();
    const deleteButton = composer.getByRole('button', { name: english.notesDelete });
    await expect(getComputedStyle(saveError).color).toBe(getComputedStyle(deleteButton).color);
    await expect(editor).toHaveValue('Updated note text');
    await userEvent.click(savedColor);
    await fillEditor(editor, rangeNote.content);
    await expect(save).toBeEnabled();
    await userEvent.click(composer.getByRole('button', { name: english.close }));
    const discardDialog = await overlays.findByRole('dialog', { name: 'Discard note?' });
    await verifyNoteDialogName(root, discardDialog, 'Discard note?', true);
    const discard = within(discardDialog);
    await userEvent.click(discard.getByRole('button', { name: 'Cancel' }));
    await fillEditor(editor, 'Updated note text');
    await userEvent.click(composer.getByRole('switch'));
    try {
      await userEvent.click(save);
      await refresh.promise;
      await expect(getBackgroundColorChannels(painted)).toEqual([255, 236, 91, 255]);
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await expect(root.querySelector('.yv-v-selected')).toBeNull();
      await expect(updates).toEqual([
        { content: 'Updated note text', color: null },
        { content: 'Updated note text', status: 'private', color: 'ffec5b' },
      ]);
    } finally {
      releaseRefresh.resolve();
    }
    await waitFor(async () =>
      expect(getBackgroundColorChannels(await readerVerse(root, 3))).toEqual([180, 255, 193, 255]),
    );
    await expect(getBackgroundColorChannels(painted)).toEqual([255, 236, 91, 255]);
    await userEvent.click(marker);
    const reopened = within(await overlays.findByRole('dialog', { name: 'John 1:2' }));
    await waitFor(() => expect(reopened.getByText('Updated note text')).toBeVisible());
    await userEvent.click(reopened.getByRole('button', { name: editRangeNoteName }));
    const edit = within(await overlays.findByRole('dialog', { name: english.notesEdit }));
    await userEvent.click(edit.getByRole('button', { name: english.back }));
    await expect(await reopened.findByRole('textbox')).toHaveValue('');
    await userEvent.click(reopened.getByRole('button', { name: editRangeNoteName }));
    const reopenedEditor = edit.getByRole<HTMLTextAreaElement>('textbox');
    await fillEditor(reopenedEditor, '');
    await expect(edit.getByRole('button', { name: 'Save' })).toBeDisabled();
    await fillEditor(reopenedEditor, 'Discard this edit');
    const closeEdit = edit.getByRole('button', { name: english.close });
    await userEvent.click(closeEdit);
    const confirmDiscard = within(await overlays.findByRole('dialog', { name: 'Discard note?' }));
    await userEvent.click(confirmDiscard.getByRole('button', { name: english.cancel }));
    await waitFor(() => expect(root.activeElement).toBe(closeEdit));
    await pressEscape();
    await overlays.findByRole('dialog', { name: 'Discard note?' });
    await userEvent.click(confirmDiscard.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await expect(updates).toHaveLength(2);

    await userEvent.click(marker);
    const history = within(await overlays.findByRole('dialog', { name: 'John 1:2' }));
    await userEvent.click(history.getByRole('button', { name: editRangeNoteName }));
    const unchanged = within(await overlays.findByRole('dialog', { name: english.notesEdit }));
    await expect(unchanged.getByRole('textbox')).toHaveValue('Updated note text');
    await waitFor(() =>
      expect(unchanged.getByRole('button', { name: english.notesDelete })).toBeVisible(),
    );

    getWorker().use(
      http.get('*/v1/notes', () => HttpResponse.json({ data: [] })),
      http.patch('*/v1/notes/range', () => new HttpResponse(null, { status: 404 })),
    );
    const missingNoteEditor = unchanged.getByRole<HTMLTextAreaElement>('textbox');
    await fillEditor(missingNoteEditor, 'Keep this edit when the saved note is gone');
    await userEvent.click(unchanged.getByRole('button', { name: 'Save' }));
    await expect(await unchanged.findByRole('alert')).toBeVisible();
    await waitFor(() =>
      expect(unchanged.queryByRole('button', { name: english.notesDelete })).toBeNull(),
    );
    await waitFor(() => expect(marker).not.toBeInTheDocument());
    await expect(missingNoteEditor).toHaveValue('Keep this edit when the saved note is gone');
  }),
};

function readOnlyNotesSession(...notes: object[]) {
  return {
    msw: {
      handlers: [
        http.post('*/auth/token', () => tokenResponse('profile read_notes')),
        ...sessionWithNotes(...notes).msw.handlers,
      ],
    },
  };
}

export const UpdatesOpenListWhenBooksLoad: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [
    prepareCallback,
    async () => {
      const books = deferred<void>();
      getWorker().use(
        http.get('*/v1/bibles/111/books', async () => {
          await books.promise;
          return HttpResponse.json({
            data: mockBooks.data.map((book) =>
              book.id === 'JHN' ? { ...book, title: 'يوحنا' } : book,
            ),
          });
        }),
      );
      return { releaseBooks: books.resolve };
    },
  ],
  parameters: readOnlyNotesSession(rangeNote),
  play: withWritableSession(async ({ canvasElement, loaded }) => {
    let dialog: HTMLElement;
    try {
      const root = await waitForShadowRoot(canvasElement);
      await userEvent.click(
        await within(await readerVerse(root, 2)).findByRole('button', { name: 'Notes 2' }),
      );
      dialog = await (await readerOverlays(root)).findByRole('dialog', { name: 'JHN 1:2' });
    } finally {
      loaded.releaseBooks();
    }
    await waitFor(() => expect(dialog).toHaveAccessibleName('يوحنا 1:2'));
    await userEvent.click(within(dialog).getByRole('button', { name: /^Delete\b/ }));
    const remove = await within(dialog).findByRole('button', { name: english.notesDelete });
    await expect(remove).toHaveAccessibleDescription(`يوحنا 1:1-2,4 ${rangeNote.content}`);
    // The logical description alone cannot detect visually reversed Arabic ranges.
    await expect(within(dialog).getByText('1:1-2,4')).toHaveAttribute('dir', 'ltr');
  }),
};

export const ClosesAfterReturningFromDeleteAuthorization: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: readOnlyNotesSession(singleNote, rangeNote),
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { marker, overlays, list } = await openVerseTwoNotes(root);
    const signIn = stayOnAuthorizationHandoff();
    try {
      const card = within(list.getByRole('article', { name: editRangeNoteName }));
      await userEvent.click(card.getByRole('button', { name: /^Delete\b/ }));
      const confirmation = within(
        await overlays.findByRole('dialog', { name: english.notesDeleteTitle }),
      );
      await userEvent.click(confirmation.getByRole('button', { name: english.notesDelete }));
      await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const edit = within(await overlays.findByRole('dialog', { name: english.notesEdit }));
      await userEvent.click(edit.getByRole('button', { name: english.close }));
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(root.activeElement).toBe(marker));
    } finally {
      signIn.mockRestore();
    }
  }),
};

export const WaitsForSavedNotesWhenReturningToCachedChapter: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: { ...readOnlyNotesSession(singleNote), includeAuth: false },
  render: function ReaderWithChangingHeaders() {
    const [alternate, setAlternate] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setAlternate((value) => !value)}>
          Change headers
        </button>
        <YouVersionProvider
          appKey="storybook-notes"
          authRedirectUrl={location.origin}
          locale="en"
          additionalHeaders={{ 'X-Edition': alternate ? 'alternate' : 'default' }}
          includeAuth
        >
          <div className="yv:h-screen">
            <BibleReader.Root defaultBook="JHN" defaultChapter="1" defaultVersionId={111}>
              <BibleReader.Content />
            </BibleReader.Root>
          </div>
        </YouVersionProvider>
      </>
    );
  },
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    // Prime the default cache with a note on verse 2 only. The alternate
    // response also includes the range note on verse 4.
    await within(await readerVerse(root, 2)).findByRole('button', { name: 'Notes 2' });
    await expect(within(await readerVerse(root, 4)).queryByRole('button')).toBeNull();
    getWorker().use(
      http.get('*/v1/notes', () => HttpResponse.json({ data: [rangeNote, singleNote] })),
    );
    const toggle = within(canvasElement).getByRole('button', { name: 'Change headers' });
    await userEvent.click(toggle);
    const marker = await waitFor(async () =>
      within(await readerVerse(root, 4)).getByRole('button', { name: 'Notes 4' }),
    );
    await userEvent.click(marker);
    const overlays = await readerOverlays(root);
    const dialog = await overlays.findByRole('dialog', { name: 'John 1:4' });
    const list = within(dialog);
    const listHeight = dialog.offsetHeight;
    await userEvent.click(list.getByRole('button', { name: editRangeNoteName }));
    const reload = delayedRangeNote();
    getWorker().use(reload.handler);
    try {
      // Switch back to the cached response that has no note for verse 4.
      toggle.click();
      await reload.started;
      await userEvent.click(list.getByRole('button', { name: english.back }));
      await expect(list.getByRole('status')).toBeVisible();
      await expect(dialog.offsetHeight).toBeGreaterThanOrEqual(listHeight);
    } finally {
      reload.release();
    }
    const restored = await list.findByRole('button', { name: editRangeNoteName });
    await waitFor(() => expect(root.activeElement).toBe(restored));
    await pressEscape();
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
  }),
};

export const ReturnsToSavedNotesAndDeletesFromTheList: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: readOnlyNotesSession(singleNote, rangeNote),
  play: withWritableSession(async ({ canvasElement }) => {
    let remaining = [singleNote, rangeNote];
    const releaseRefresh = deferred<void>();
    getWorker().use(
      http.get('*/v1/notes', async () => {
        if (remaining.length === 1) await releaseRefresh.promise;
        return HttpResponse.json({ data: remaining });
      }),
      http.delete('*/v1/notes/:id', ({ params }) => {
        remaining = remaining.filter((note) => note.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const root = await waitForShadowRoot(canvasElement);
    const { marker, overlays, dialog: source } = await openVerseTwoNotes(root);
    await expect(within(source).queryByRole('textbox')).toBeNull();
    await userEvent.click(within(source).getByRole('button', { name: editRangeNoteName }));
    const edit = await overlays.findByRole('dialog', { name: english.notesEdit });
    await expect(edit).toBe(source);
    await verifyNoteDialogName(root, edit, english.notesEdit, true);
    const title = within(edit).getByRole('heading', { name: english.notesEdit });
    await expect(edit).toHaveAttribute('aria-labelledby', title.id);
    await expect(within(edit).queryByRole('article')).toBeNull();
    await userEvent.click(within(edit).getByRole('button', { name: english.back }));
    const list = await overlays.findByRole('dialog', { name: 'John 1:2' });
    await expect(list).toBe(edit);
    const history = within(list);
    await expect(history.queryByRole('textbox')).toBeNull();
    const edited = history.getByRole('button', { name: editRangeNoteName });
    await waitFor(() => expect(root.activeElement).toBe(edited));
    await userEvent.click(edited);
    await expect(await overlays.findByRole('dialog', { name: english.notesEdit })).toBe(source);
    await expect(within(source).getByRole('textbox')).toHaveValue(rangeNote.content);
    await userEvent.click(within(source).getByRole('button', { name: english.back }));
    await waitFor(() =>
      expect(root.activeElement).toBe(history.getByRole('button', { name: editRangeNoteName })),
    );
    // Grant write access after returning to the list-only view.
    setNotesScope('profile read_notes write_notes');

    // Force overflow even on tall screens so restoring the deleted card's
    // scroll position would leave Close outside the visible dialog.
    list.style.maxBlockSize = '160px';
    const rangeCard = within(history.getByRole('article', { name: editRangeNoteName }));
    const remove = rangeCard.getByRole('button', { name: /^Delete\b/ });
    remove.scrollIntoView({ block: 'center' });
    remove.focus();
    await expect(list.scrollTop).toBeGreaterThan(0);
    await userEvent.click(remove);
    const confirmation = within(
      await overlays.findByRole('dialog', { name: english.notesDeleteTitle }),
    );
    try {
      const cancel = confirmation.getByRole('button', { name: english.cancel });
      await expect(root.activeElement).toBe(cancel);
      await expect(cancel.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        list.getBoundingClientRect().bottom,
      );
      await userEvent.click(confirmation.getByRole('button', { name: english.notesDelete }));
      await waitFor(() =>
        expect(root.activeElement).toBe(history.getByRole('button', { name: english.close })),
      );
      await expect(list.scrollTop).toBe(0);

      // Start the next delete while the first delete's refresh is still pending.
      const lastCard = within(await history.findByRole('article', { name: /John 1:2$/ }));
      await userEvent.click(lastCard.getByRole('button', { name: /^Delete\b/ }));
      const confirm = confirmation.getByRole('button', { name: english.notesDelete });
      await expect(root.activeElement).toBe(
        confirmation.getByRole('button', { name: english.cancel }),
      );
      const tabbed = await verifyNativeBrowserKey('{Tab}', async () =>
        expect(root.activeElement).toBe(confirm),
      );
      if (!tabbed) confirm.focus();
      releaseRefresh.resolve();
      await waitFor(() => expect(history.queryByText(rangeNote.content)).toBeNull());
      await expect(root.activeElement).toBe(confirm);
      if (tabbed) await verifyNativeBrowserKey('{Enter}', () => Promise.resolve());
      else await userEvent.click(confirm);
    } finally {
      releaseRefresh.resolve();
    }
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await expect(marker).not.toBeInTheDocument();
  }),
};

export const RevokingReadCancelsReplaceAndKeepsDraft: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: sessionWithNotes(rangeNote),
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { overlays, list: composer } = await openVerseTwoNotes(root);
    const editor = composer.getByRole<HTMLTextAreaElement>('textbox');
    await fillEditor(editor, 'Keep my draft');
    await userEvent.click(await composer.findByRole('button', { name: editRangeNoteName }));
    await overlays.findByRole('dialog', { name: english.notesReplaceTitle });

    setNotesScope('profile write_notes');
    await waitFor(() =>
      expect(overlays.queryByRole('dialog', { name: english.notesReplaceTitle })).toBeNull(),
    );
    await expect(editor).toBeVisible();
    await expect(editor).toHaveValue('Keep my draft');
    await expect(composer.queryByRole('article')).toBeNull();
    await expect(composer.getByRole('button', { name: english.notesSave })).toBeEnabled();
  }),
};

async function openVerseTwoDeletePrompt(root: ShadowRoot, afterBack = false) {
  const notes = await openVerseTwoNotes(root);
  if (afterBack) {
    await userEvent.click(notes.list.getByRole('button', { name: editRangeNoteName }));
    await userEvent.click(await notes.overlays.findByRole('button', { name: english.back }));
  }
  const otherNote = within(await notes.list.findByRole('article', { name: /John 1:2$/ }));
  await userEvent.click(otherNote.getByRole('button', { name: /^Delete\b/ }));
  const prompt = await notes.overlays.findByRole('dialog', { name: english.notesDeleteTitle });
  return { ...notes, prompt };
}

async function expectRevokedNotes(list: ReturnType<typeof within>, afterBack: boolean) {
  await expect(list.queryByText(singleNote.content)).toBeNull();
  if (afterBack) {
    await expect(list.getByRole('alert')).toBeVisible();
    await expect(list.queryByRole('textbox')).toBeNull();
  } else await waitFor(() => expect(list.getByRole('textbox')).toBeVisible());
}

function playRevokeReadAtConfirmation(afterBack: boolean): Play {
  return withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { marker, list, overlays } = await openVerseTwoDeletePrompt(root, afterBack);
    setNotesScope('profile');
    await waitFor(() => expect(marker).not.toBeInTheDocument());
    await waitFor(() =>
      expect(overlays.queryByRole('dialog', { name: english.notesDeleteTitle })).toBeNull(),
    );
    await expectRevokedNotes(list, afterBack);
  });
}

export const RevokingReadCancelsDeleteConfirmation: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: sessionWithNotes(singleNote, rangeNote),
  play: playRevokeReadAtConfirmation(false),
};

function playDeleteDenial(
  grant: 'earlier' | 'revoked' | 'restored' | 'renewed' | 'unchanged' | 'restoredWithoutTarget',
  afterBack = false,
): Play {
  return withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { marker, overlays, list, prompt } = await openVerseTwoDeletePrompt(root, afterBack);
    if (afterBack) setNotesScope('profile read_notes write_notes');
    const started = deferred<void>();
    const release = deferred<void>();
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockRejectedValue(
      new Error('OAuth unavailable'),
    );
    try {
      getWorker().use(
        http.delete('*/v1/notes/single', async () => {
          started.resolve();
          await release.promise;
          return new HttpResponse(null, { status: 403 });
        }),
      );
      await userEvent.click(within(prompt).getByRole('button', { name: english.notesDelete }));
      await started.promise;
      if (grant === 'restoredWithoutTarget') {
        getWorker().use(http.get('*/v1/notes', () => HttpResponse.json({ data: [rangeNote] })));
      }
      if (grant === 'earlier') {
        // A queued event from another tab arrives while the current grant is still in storage.
        const earlier = {
          userId: 'notes-story-user',
          authorizationId: 'earlier-grant',
          accessToken: 'notes-story-token',
          refreshToken: 'notes-story-refresh',
          scope: 'profile read_notes write_notes',
        };
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: 'youversion-auth-scope',
            storageArea: window.localStorage,
            oldValue: JSON.stringify(earlier),
            newValue: JSON.stringify({ ...earlier, scope: 'profile write_notes' }),
          }),
        );
      }
      const originalGrant = YouVersionPlatformConfiguration.oauthGrantId;
      const retainedGrant = grant === 'restored' ? (originalGrant ?? undefined) : undefined;
      if (grant === 'restored') await expect(retainedGrant).toBeDefined();
      const regrant = grant === 'restored' || grant === 'restoredWithoutTarget';
      if (grant === 'revoked' || regrant) {
        setNotesScope(afterBack ? 'profile' : 'profile write_notes', retainedGrant);
        await waitFor(() => expect(marker).not.toBeInTheDocument());
      }
      if (regrant || grant === 'renewed') {
        setNotesScope('profile read_notes write_notes', retainedGrant);
        await within(await readerVerse(root, 2)).findByRole('button', { name: 'Notes 2' });
      }
      release.resolve();
      if (grant === 'unchanged' || grant === 'earlier') {
        await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
        return;
      }
      await waitFor(() =>
        expect(overlays.queryByRole('dialog', { name: english.notesDeleteTitle })).toBeNull(),
      );
      await expect(signIn).not.toHaveBeenCalled();
      if (grant === 'revoked') return expectRevokedNotes(list, afterBack);
      if (afterBack) await expect(list.queryByRole('textbox')).toBeNull();
      else await expect(await list.findByRole('textbox')).toBeVisible();
      await expect(list.getByRole('article', { name: editRangeNoteName })).toBeVisible();
      if (grant === 'restored' || grant === 'renewed')
        await expect(list.getByText(singleNote.content)).toBeVisible();
      else await expect(list.queryByText(singleNote.content)).toBeNull();
    } finally {
      release.resolve();
      signIn.mockRestore();
    }
  });
}

export const RevokingReadDuringDeletePreventsAuthorization: Story = {
  ...RevokingReadCancelsDeleteConfirmation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playDeleteDenial('revoked'),
};

export const RegrantDuringDeleteIgnoresStaleDenial: Story = {
  ...RevokingReadCancelsDeleteConfirmation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playDeleteDenial('restoredWithoutTarget'),
};

export const RestoringDeleteTargetIgnoresStaleDenial: Story = {
  ...RevokingReadCancelsDeleteConfirmation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playDeleteDenial('restored'),
};

export const SameTokenReauthorizationIgnoresStaleDeleteDenial: Story = {
  ...RevokingReadCancelsDeleteConfirmation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playDeleteDenial('renewed'),
};

export const EarlierGrantLossDoesNotSuppressDeleteAuthorization: Story = {
  ...RevokingReadCancelsDeleteConfirmation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playDeleteDenial('earlier'),
};

export const CurrentDeleteDenialRequestsAuthorization: Story = {
  ...RevokingReadCancelsDeleteConfirmation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playDeleteDenial('unchanged'),
};

export const RetriesDeniedDeleteAfterTokenRefresh: Story = {
  ...RevokingReadCancelsDeleteConfirmation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { overlays, list, prompt } = await openVerseTwoDeletePrompt(root);
    const confirm = within(prompt).getByRole('button', { name: english.notesDelete });
    const started = deferred<void>();
    const release = deferred<void>();
    const deletes: string[] = [];
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockRejectedValue(
      new Error('OAuth unavailable'),
    );
    try {
      getWorker().use(
        http.post('*/auth/token', () =>
          HttpResponse.json({
            access_token: 'rotated-token',
            refresh_token: 'rotated-refresh',
            expires_in: 3600,
            token_type: 'Bearer',
          }),
        ),
        http.delete('*/v1/notes/single', async ({ request }) => {
          deletes.push(request.headers.get('authorization') ?? '');
          if (deletes.length === 1) {
            started.resolve();
            await release.promise;
            return new HttpResponse(null, { status: 401 });
          }
          return new HttpResponse(null, { status: 204 });
        }),
      );
      await userEvent.click(confirm);
      await started.promise;
      await YouVersionAPIUsers.refreshTokens();
      release.resolve();
      await expect(await within(prompt).findByRole('alert')).toBeVisible();
      await expect(confirm).toBeEnabled();
      await expect(deletes).toEqual(['Bearer notes-story-token']);

      getWorker().use(http.get('*/v1/notes', () => HttpResponse.json({ data: [rangeNote] })));
      await userEvent.click(confirm);
      await waitFor(() =>
        expect(overlays.queryByRole('dialog', { name: english.notesDeleteTitle })).toBeNull(),
      );
      await waitFor(() => expect(list.queryByText(singleNote.content)).toBeNull());
      await expect(list.getByRole('article', { name: editRangeNoteName })).toBeVisible();
      await expect(deletes).toEqual(['Bearer notes-story-token', 'Bearer rotated-token']);
      await expect(signIn).not.toHaveBeenCalled();
    } finally {
      release.resolve();
      signIn.mockRestore();
    }
  }),
};

export const RevokingReadCancelsDeleteConfirmationAfterBack: Story = {
  ...RevokingReadCancelsDeleteConfirmation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: readOnlyNotesSession(singleNote, rangeNote),
  play: playRevokeReadAtConfirmation(true),
};

export const RevokingReadDuringDeletePreventsAuthorizationAfterBack: Story = {
  ...RevokingReadCancelsDeleteConfirmationAfterBack,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playDeleteDenial('revoked', true),
};

export const RegrantDuringDeleteIgnoresStaleDenialAfterBack: Story = {
  ...RevokingReadCancelsDeleteConfirmationAfterBack,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playDeleteDenial('restoredWithoutTarget', true),
};

const savedRangeNoteSession = sessionWithNotes(rangeNote);

async function editRangeNoteFromVerseTwo(root: ShadowRoot) {
  await selectVerses(root, [2]);
  const { overlays, composer } = await openComposer(root, 'John 1:2');
  const row = within(await composer.findByRole('article', { name: /John 1:1-2,4$/ }));
  await userEvent.click(row.getByRole('button', { name: editRangeNoteName }));
  const editor = within(await overlays.findByRole('dialog', { name: english.notesEdit }));
  await expect(editor.getByRole('textbox')).toHaveValue(rangeNote.content);
  await expect(await readerVerse(root, 2)).toHaveClass('yv-v-selected');
  return { overlays, editor };
}

export const KeepsComposerPassageAfterDeletingAndEditingAgain: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: sessionWithNotes(rangeNote, singleNote),
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { overlays, editor } = await editRangeNoteFromVerseTwo(root);
    const created = deferred<NoteRequest>();
    getWorker().use(
      http.delete('*/v1/notes/range', () => new HttpResponse(null, { status: 204 })),
      http.get('*/v1/notes', () => HttpResponse.json({ data: [singleNote] })),
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        created.resolve(body);
        return noteResponse(body);
      }),
    );
    await userEvent.click(editor.getByRole('button', { name: english.notesDelete }));
    const confirm = within(await overlays.findByRole('dialog', { name: english.notesDeleteTitle }));
    await userEvent.click(confirm.getByRole('button', { name: english.notesDelete }));
    const dialog = await overlays.findByRole('dialog', { name: 'John 1:1-2,4' });
    const composer = within(dialog);
    await waitFor(() => expect(composer.queryByText(rangeNote.content)).toBeNull());
    await expect(root.activeElement).toBe(composer.getByRole('textbox'));
    await userEvent.click(composer.getByRole('button', { name: /^You added a note on John 1:2$/ }));
    await userEvent.click(composer.getByRole('button', { name: english.back }));
    await expect(dialog).toHaveAccessibleName('John 1:1-2,4');
    await fillEditor(composer.getByRole<HTMLTextAreaElement>('textbox'), 'For the whole passage');
    await userEvent.click(composer.getByRole('button', { name: english.notesSave }));
    await expect(await created.promise).toMatchObject({
      passage: { bible_id: 111, passage_id: 'JHN.1.1-2+JHN.1.4' },
    });
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await expect(await readerVerse(root, 2)).not.toHaveClass('yv-v-selected');
  }),
};

export const SignOutClearsSavedNoteSourceSelection: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  render: function ReaderWithSignOut() {
    const { auth, signOut } = useYVAuth();
    return (
      <div className="yv:h-screen">
        <button type="button" onClick={signOut} disabled={!auth.isAuthenticated}>
          Sign out
        </button>
        <BibleReader.Root defaultBook="JHN" defaultChapter="1" defaultVersionId={111}>
          <BibleReader.Content />
        </BibleReader.Root>
      </div>
    );
  },
  parameters: savedRangeNoteSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const signOut = within(canvasElement).getByRole('button', { name: 'Sign out' });
    const { overlays } = await editRangeNoteFromVerseTwo(root);

    // Keep the modal open while triggering the app's sign-out action.
    await expect(signOut).toBeEnabled();
    signOut.click();
    await waitFor(async () => {
      await expect(await readerVerse(root, 2)).not.toHaveClass('yv-v-selected');
      await expect(overlays.queryByRole('dialog')).toBeNull();
    });
  }),
};

export const SignOutClearsSelectionAfterCancelingCreate: Story = {
  ...SignOutClearsSavedNoteSourceSelection,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: writableSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const signOut = within(canvasElement).getByRole('button', { name: 'Sign out' });
    const verse = await readerVerse(root, 2);
    await userEvent.click(verse);
    const { composer, overlays } = await openComposer(root, 'John 1:2');
    await userEvent.click(composer.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(overlays.queryByRole('dialog', { name: 'John 1:2' })).toBeNull());
    await expect(verse).toHaveClass('yv-v-selected');
    await expect(signOut).toBeEnabled();
    // The host can sign out without a pointer interaction that dismisses verse actions.
    signOut.click();
    await waitFor(async () => {
      await expect(signOut).toBeDisabled();
      await expect(verse).not.toHaveClass('yv-v-selected');
      await expect(overlays.queryByRole('dialog', { name: 'Verse actions' })).toBeNull();
    });
  }),
};

export const BrowserBackClearsInvalidatedSavedNoteSelection: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: savedRangeNoteSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { overlays, editor } = await editRangeNoteFromVerseTwo(root);
    const patchSavedNote = fn(() => new HttpResponse(null, { status: 403 }));
    getWorker().use(
      http.post('*/auth/token', () => tokenResponse('profile read_notes')),
      http.patch('*/v1/notes/:id', patchSavedNote),
    );
    await YouVersionAPIUsers.refreshTokens();

    const signIn = stayOnAuthorizationHandoff();
    const draftText = 'Changed saved note';
    try {
      await fillEditor(editor.getByRole<HTMLTextAreaElement>('textbox'), draftText);
      await userEvent.click(editor.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await expect(patchSavedNote).not.toHaveBeenCalled();
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const resumed = within(await overlays.findByRole('dialog', { name: english.notesEdit }));
      await expect(resumed.getByRole('textbox')).toHaveValue(draftText);

      await userEvent.click(resumed.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(signIn).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await expect(patchSavedNote).not.toHaveBeenCalled();
      await expect(await readerVerse(root, 2)).toHaveClass('yv-v-selected');

      // The restored page can see the cleared session before receiving a storage event.
      YouVersionAPIUsers.signOut();
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      await waitFor(async () => {
        await expect(await readerVerse(root, 2)).not.toHaveClass('yv-v-selected');
        await expect(overlays.queryByRole('dialog')).toBeNull();
      });
    } finally {
      signIn.mockRestore();
    }
  }),
};

export const RetriesDeleteAndKeepsDrafts: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: sessionWithNotes(rangeNote, singleNote),
  play: withWritableSession(async ({ canvasElement }) => {
    let deleted = false;
    let rangeDeleted = false;
    const deletes: string[] = [];
    const failDelete = deferred<void>();
    const created = deferred<NoteRequest>();
    const refresh = deferred<void>();
    const releaseRefresh = deferred<void>();
    getWorker().use(
      http.get('*/v1/notes', () =>
        HttpResponse.json({
          data: [...(rangeDeleted ? [] : [rangeNote]), ...(deleted ? [] : [singleNote])],
        }),
      ),
      http.delete('*/v1/notes/single', async ({ request }) => {
        deletes.push(request.headers.get('authorization') ?? '');
        if (deleted) return new HttpResponse(null, { status: 404 });
        deleted = true;
        await failDelete.promise;
        return HttpResponse.error();
      }),
      http.delete('*/v1/notes/range', () => {
        rangeDeleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        created.resolve(body);
        return noteResponse(body);
      }),
      http.get('*/v1/highlights', async () => {
        if (!deleted) return highlightPage(yellow);
        refresh.resolve();
        await releaseRefresh.promise;
        return highlightPage(green);
      }),
    );
    const root = await waitForShadowRoot(canvasElement);
    const painted = await readerVerse(root, 1);
    await waitFor(() => expect(getBackgroundColorChannels(painted)).toEqual([255, 236, 91, 255]));
    const { overlays, list: notesDialog } = await openVerseTwoNotes(root);
    const editor = notesDialog.getByRole<HTMLTextAreaElement>('textbox');
    await fillEditor(editor, 'Keep my draft');
    const editRange = notesDialog.getByRole('button', {
      name: editRangeNoteName,
    });
    await userEvent.click(editRange);
    const replaceDialog = await overlays.findByRole('dialog', { name: 'Replace unsaved changes?' });
    const replace = within(replaceDialog);
    await userEvent.click(replace.getByRole('button', { name: 'Cancel' }));
    await expect(editor).toHaveValue('Keep my draft');
    const single = within(notesDialog.getByRole('article', { name: /John 1:2$/ }));
    const deleteAction = single.getByRole('button', { name: /^Delete\b/ });
    await userEvent.click(deleteAction);
    const deleteDialog = await overlays.findByRole('dialog', { name: english.notesDeleteTitle });
    const confirmDelete = within(deleteDialog);
    await expect(deleteDialog).toHaveAccessibleDescription(english.notesDeleteMessage);
    await expect(deletes).toEqual([]);
    await waitFor(() =>
      expect(root.activeElement).toBe(confirmDelete.getByRole('button', { name: 'Cancel' })),
    );
    await userEvent.click(confirmDelete.getByRole('button', { name: 'Cancel' }));
    await expect(editor).toHaveValue('Keep my draft');
    await expect(deletes).toEqual([]);
    await userEvent.click(deleteAction);
    const deleteButton = confirmDelete.getByRole('button', { name: 'Delete' });
    const deleteTop = deleteButton.offsetTop;
    try {
      await userEvent.click(deleteButton);
      await expect(deleteButton).toHaveAttribute('aria-busy', 'true');
      await expect(deleteButton).toBeDisabled();
      await waitFor(() => expect(deleteButton.querySelector('svg')).toBeVisible());
    } finally {
      failDelete.resolve();
    }
    await expect(await confirmDelete.findByRole('alert')).toBeVisible();
    await expect(deleteButton).toBeEnabled();
    await expect(deleteButton.querySelector('svg')).toBeNull();
    await expect(deleteButton.offsetTop).toBe(deleteTop);
    await expect(root.activeElement).toBe(deleteButton);
    await expect(deletes).toEqual(['Bearer notes-story-token']);
    try {
      await userEvent.click(confirmDelete.getByRole('button', { name: 'Delete' }));
      await refresh.promise;
      await expect(getBackgroundColorChannels(painted)).toEqual([255, 236, 91, 255]);
      await waitFor(() => expect(notesDialog.queryByText('One verse only')).toBeNull());
      await expect(editor).toHaveValue('Keep my draft');
      await expect(deletes).toEqual(['Bearer notes-story-token', 'Bearer notes-story-token']);
    } finally {
      releaseRefresh.resolve();
    }
    await waitFor(() => expect(getBackgroundColorChannels(painted)).toEqual([180, 255, 193, 255]));
    await userEvent.click(editRange);
    await userEvent.click(replace.getByRole('button', { name: 'Replace' }));
    const selectedDialog = await overlays.findByRole('dialog', { name: english.notesEdit });
    await expect(selectedDialog).toBe(replaceDialog);
    const selected = within(selectedDialog);
    const selectedEditor = selected.getByRole<HTMLTextAreaElement>('textbox');
    await expect(selectedEditor).toHaveValue(rangeNote.content);
    await waitFor(() => expect(root.activeElement).toBe(selectedEditor));
    await fillEditor(selectedEditor, 'Keep the edited text');
    await userEvent.click(selected.getByRole('button', { name: /^Delete\b/ }));
    const currentConfirmation = await overlays.findByRole('dialog', {
      name: english.notesDeleteTitle,
    });
    await expect(currentConfirmation).toHaveAccessibleDescription(english.notesDeleteMessage);
    const deleteCurrent = within(currentConfirmation);
    await expect(deleteCurrent.getByRole('button', { name: 'Delete' })).toHaveAccessibleDescription(
      `John 1:1-2,4 ${rangeNote.content}`,
    );
    await userEvent.click(deleteCurrent.getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(overlays.queryByRole('dialog', { name: english.notesDeleteTitle })).toBeNull(),
    );
    await expect(selected.getByRole('button', { name: english.cancel })).toBeVisible();
    await waitFor(() =>
      expect(selected.queryByRole('article', { name: editRangeNoteName })).toBeNull(),
    );
    await expect(selected.queryByRole('button', { name: english.close })).toBeNull();
    await expect(selected.getByRole('textbox')).toHaveValue('Keep the edited text');
    await waitFor(() => expect(root.activeElement).toBe(selected.getByRole('textbox')));
    await userEvent.click(selected.getByRole('button', { name: 'Save' }));
    await expect(await created.promise).toMatchObject({
      content: 'Keep the edited text',
      passage: { bible_id: 111, passage_id: 'JHN.1.1-2+JHN.1.4' },
    });
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
  }),
};

const savedNotesPreview: AttachedNote[] = [
  {
    note: {
      ...rangeNote,
      passage: { version_id: 111, passage_id: 'ROM.5.1-2' },
      content:
        'This passage reminds me to pause, notice the people around me, and make time to listen. I want to carry that thought into my conversations this week.',
      status: 'private',
    },
    verses: [1, 2],
  },
  {
    note: {
      ...singleNote,
      passage: { version_id: 111, passage_id: 'ROM.5.2' },
      status: 'public',
    },
    verses: [2],
  },
];

export const SavedNoteCards: Story = {
  render: (_args, { globals }) => (
    <>
      <YvComponentStyles />
      <BibleReaderNotesDialog
        dialog={{ view: 'savedNotes', reference: 'Romans 5:2', chapter: '5' }}
        onBack={fn()}
        theme={globals.theme === 'dark' ? 'dark' : 'light'}
        restoreFocusTarget={null}
        onDismiss={fn()}
        bookName="Romans"
        savedNotesStatus="ready"
        savedNotes={savedNotesPreview}
      />
    </>
  ),
};

function SavedNotesComposerPreview({
  theme,
  savedNotes = savedNotesPreview,
}: {
  theme: 'light' | 'dark';
  savedNotes?: AttachedNote[];
}) {
  const [draft, setDraft] = useState<NoteDraft>({
    selection: { versionId: 111, book: 'ROM', chapter: '5', verses: [2], reference: 'Romans 5:2' },
    requestId: '12b88fba-ce03-4334-b695-5deec7ef0af0',
    ownerId: 'preview',
    text: '',
    visibility: 'private',
    color: null,
  });
  return (
    <>
      <YvComponentStyles />
      <BibleReaderNotesDialog
        dialog={{
          view: 'create',
          draft,
          onChange: (fields) => setDraft((current) => ({ ...current, ...fields })),
          onSave: fn(),
          saving: false,
          failed: false,
        }}
        onBack={fn()}
        onDismiss={fn()}
        theme={theme}
        restoreFocusTarget={null}
        savedNotes={savedNotes}
        savedNotesStatus="ready"
        bookName="Romans"
      />
    </>
  );
}

export const ComposerWithSavedNotes: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  render: (_args, { globals }) => (
    <SavedNotesComposerPreview theme={globals.theme === 'dark' ? 'dark' : 'light'} />
  ),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const composer = within(await page.findByRole('dialog', { name: 'Romans 5:2' }));
    await waitFor(() => expect(composer.getByRole('button', { name: 'Cancel' })).toBeVisible());
    await expect(composer.queryByRole('button', { name: 'Close' })).toBeNull();
    const save = composer.getByRole('button', { name: 'Save' });
    await expect(save).toBeVisible();
    await expect(save).toBeDisabled();
    const editor = composer.getByRole<HTMLTextAreaElement>('textbox');
    const colors = composer.getByRole('group', { name: 'Highlight colors' });
    await expect(colors.getBoundingClientRect().bottom).toBeLessThan(
      editor.getBoundingClientRect().top,
    );
    await expect(getComputedStyle(within(colors).getAllByRole('button')[0]!).width).toBe('36px');
    await expect(getComputedStyle(editor.closest('[role=dialog]')!).borderRadius).toBe('24px');
    await fillEditor(editor, 'First line');
    await expect(save).toBeEnabled();
    const singleLineHeight = editor.clientHeight;
    await fillEditor(editor, 'First line\nSecond line\nThird line');
    await waitFor(() => expect(editor.clientHeight).toBeGreaterThan(singleLineHeight));
    const threeLineHeight = editor.clientHeight;

    await fillEditor(
      editor,
      Array.from({ length: 10 }, (_, index) => `Line ${index + 1}`).join('\n'),
    );
    await expect(Math.abs(editor.clientHeight - threeLineHeight)).toBeLessThanOrEqual(1);
    await expect(editor.scrollHeight).toBeGreaterThan(editor.clientHeight);
    await waitFor(() => expect(editor.scrollTop).toBeGreaterThan(0));
    await expect(composer.getByRole('region', { name: 'Previously Saved' })).toBeVisible();
    await expect(composer.getByRole('button', { name: 'Save' })).toBeVisible();
    await expect(composer.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await expect(
      composer.getByRole('button', { name: 'Save' }).getBoundingClientRect().height,
    ).toBe(48);

    await fillEditor(editor, '');
    await waitFor(() => expect(editor.clientHeight).toBe(singleLineHeight));
    await expect(composer.getByRole('region', { name: 'Previously Saved' })).toBeVisible();
    await expect(composer.getByRole('button', { name: 'Save' })).toBeVisible();
    await expect(save).toBeDisabled();
    await userEvent.click(composer.getByRole('switch'));
    await expect(save).toBeEnabled();
    await expect(composer.getByRole('button', { name: 'Save' })).toBeVisible();
    await expect(composer.getByRole('region', { name: 'Previously Saved' })).toBeVisible();
    await userEvent.click(composer.getByRole('switch'));
    await expect(save).toBeDisabled();
    await userEvent.click(within(colors).getByRole('button', { name: 'green' }));
    await expect(save).toBeEnabled();
    await userEvent.click(within(colors).getByRole('button', { name: 'green' }));
    await expect(save).toBeDisabled();
  },
};

const expandableSavedNotesPreview = [
  { id: 'long-note', lines: 10 },
  { id: 'short-note', lines: 1 },
  { id: 'six-line-note', lines: 6 },
  { id: 'another-long-note', lines: 9 },
].map(
  ({ id, lines }): AttachedNote => ({
    note: {
      ...rangeNote,
      id,
      status: 'private',
      passage: { version_id: 111, passage_id: 'ROM.5.2' },
      content: Array.from({ length: lines }, (_, index) => `${id} line ${index + 1}`).join('\n'),
    },
    verses: [2],
  }),
);

export const ExpandableNoteHistory: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  render: (_args, { globals }) => (
    <SavedNotesComposerPreview
      theme={globals.theme === 'dark' ? 'dark' : 'light'}
      savedNotes={expandableSavedNotesPreview}
    />
  ),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const composer = within(await page.findByRole('dialog', { name: 'Romans 5:2' }));
    const cards = composer.getAllByRole('article');
    const first = within(cards[0]!);
    const short = within(cards[1]!);
    const boundary = within(cards[2]!);
    const other = within(cards[3]!);
    const text = first.getByText(/long-note line 1/);
    const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight);
    await expect(Math.abs(text.clientHeight - lineHeight * 6)).toBeLessThanOrEqual(1);
    await expect(text.scrollHeight).toBeGreaterThan(text.clientHeight);
    const more = first.getByRole('button', { name: /^More\b/ });
    await expect(more).toHaveTextContent(/^More$/);
    await expect(more).toHaveAccessibleName(`More ${first.getByRole('heading').textContent}`);
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(more).toHaveAttribute('aria-controls', text.id);
    await expect(short.queryByRole('button', { name: /^More\b/ })).toBeNull();
    await expect(boundary.queryByRole('button', { name: /^More\b/ })).toBeNull();

    const editor = composer.getByRole<HTMLTextAreaElement>('textbox');
    await fillEditor(editor, 'Keep this unsaved thought');
    await userEvent.click(more);
    await waitFor(() => expect(first.queryByRole('button', { name: /^More\b/ })).toBeNull());
    await expect(text.clientHeight).toBe(text.scrollHeight);
    await expect(canvasElement.ownerDocument.activeElement).toBe(text);
    await expect(editor).toHaveValue('Keep this unsaved thought');
    await expect(other.getByRole('button', { name: /^More\b/ })).toBeVisible();

    const otherMore = other.getByRole('button', { name: /^More\b/ });
    await expect(otherMore).toHaveAccessibleName(`More ${other.getByRole('heading').textContent}`);
    otherMore.focus();
    const nativeKey = await verifyNativeBrowserKey('{Enter}', () =>
      waitFor(() => expect(other.queryByRole('button', { name: /^More\b/ })).toBeNull()),
    );
    if (!nativeKey) await userEvent.click(otherMore);
    const otherText = other.getByText(/another-long-note line 1/);
    await expect(otherText.clientHeight).toBe(otherText.scrollHeight);
    await expect(composer.getByRole('button', { name: 'Save' })).toBeEnabled();
  },
};

export const OpensPreviouslySavedNotes: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: {
    locale: 'es',
    msw: {
      handlers: [
        http.get('*/v1/highlights', () =>
          HttpResponse.json({
            data: [yellow, { ...yellow, passage_id: 'JHN.1.4', color: '000000' }],
          }),
        ),
        http.get('*/v1/notes', ({ request }) => {
          const params = new URL(request.url).searchParams;
          if (
            params.get('bible_id') !== '111' ||
            params.get('passage_id') !== 'JHN.1' ||
            request.headers.get('authorization') !== 'Bearer notes-story-token'
          ) {
            return new HttpResponse(null, { status: 403 });
          }
          switch (params.get('page_token')) {
            case null:
              return HttpResponse.json({ data: [rangeNote], next_page_token: 'empty-page' });
            case 'empty-page':
              return HttpResponse.json({ data: [], next_page_token: 'last-page' });
            case 'last-page':
              return HttpResponse.json({ data: [rangeNote, singleNote] });
            default:
              return new HttpResponse(null, { status: 400 });
          }
        }),
        ...writableSession.msw.handlers,
      ],
    },
  },
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const first = await readerVerse(root, 1);
    const second = await readerVerse(root, 2);
    const firstMarker = await within(first).findByRole('button', {
      name: spanish.notesVerseIndicatorAccessibilityLabel.replace('{{verse}}', '1'),
    });
    const secondMarker = await within(second).findByRole('button', {
      name: spanish.notesVerseIndicatorAccessibilityLabel.replace('{{verse}}', '2'),
    });
    await expect(
      within(await readerVerse(root, 4)).getByRole('button', {
        name: spanish.notesVerseIndicatorAccessibilityLabel.replace('{{verse}}', '4'),
      }),
    ).toBeVisible();
    await expect(
      within(await readerVerse(root, 3)).queryByRole('button', {
        name: spanish.notesVerseIndicatorAccessibilityLabel.replace('{{verse}}', '3'),
      }),
    ).toBeNull();
    const firstMark = firstMarker.parentElement?.querySelector(
      '[data-slot="verse-indicator-mark"]',
    );
    const secondMark = secondMarker.parentElement?.querySelector(
      '[data-slot="verse-indicator-mark"]',
    );
    if (!(firstMark instanceof HTMLElement) || !(secondMark instanceof HTMLElement)) {
      throw new Error('Note indicator marks are missing');
    }
    await waitFor(() =>
      expect(getComputedStyle(firstMark).backgroundColor).toBe('rgba(142, 142, 147, 0.25)'),
    );
    const blueChannels = getBackgroundColorChannels(secondMark);
    await expect(blueChannels[3]).toBe(140);
    // Percentage conversion and alpha premultiplication can round by one byte.
    for (const [index, channel] of [89, 158, 219].entries()) {
      await expect(Math.abs(blueChannels[index]! - channel)).toBeLessThanOrEqual(1);
    }
    await expect(secondMarker.getBoundingClientRect().width).toBeGreaterThanOrEqual(24);
    await expect(secondMarker.getBoundingClientRect().width).toBeGreaterThan(
      secondMark.getBoundingClientRect().width,
    );
    const darkVerse = await readerVerse(root, 4);
    const darkMarker = within(darkVerse).getByRole('button');
    const darkNumber = darkMarker.parentElement;
    if (!darkNumber) throw new Error('Dark-highlight verse number is missing');
    await waitFor(() => expect(getBackgroundColorChannels(darkVerse)).toEqual([0, 0, 0, 255]));
    await expect(getComputedStyle(darkNumber).color).toBe('rgb(255, 255, 255)');
    await expect(getComputedStyle(firstMarker.parentElement!).color).toBe(
      getComputedStyle(first).color,
    );
    await expect(getComputedStyle(secondMarker.parentElement!).color).toBe(
      getComputedStyle(second).color,
    );

    await userEvent.click(secondMarker);
    const overlays = await readerOverlays(root);
    const notesDialog = within(await overlays.findByRole('dialog', { name: 'John 1:2' }));
    const saved = within(notesDialog.getByRole('region', { name: spanish.notesPreviouslySaved }));
    const range = within(saved.getByRole('article', { name: /John 1:1-2,4$/ }));
    const single = within(saved.getByRole('article', { name: /John 1:2$/ }));
    await expect(saved.getAllByRole('article')).toHaveLength(2);
    await waitFor(() => expect(range.getByText('One range and one verse')).toBeVisible());
    await expect(range.getByText(spanish.notesPrivate)).toBeVisible();
    await expect(single.getByText('One verse only')).toBeVisible();
    await expect(single.getByText(spanish.notesPublic)).toBeVisible();
    await expect(range.getByRole('heading')).toHaveAccessibleName(
      spanish.notesAddedNoteOnPassage.replace('{{passage}}', 'John 1:1-2,4'),
    );
    await expect(range.getByRole('heading').querySelector('strong')).toHaveTextContent(
      'John 1:1-2,4',
    );
    const ageLabel = new Intl.RelativeTimeFormat('es', { numeric: 'auto' }).format(-3, 'day');
    const age = range.getByLabelText(ageLabel);
    await expect(age).toHaveTextContent(/^3\s+d$/);
    const dot = age.previousElementSibling;
    if (!(dot instanceof HTMLElement)) throw new Error('Saved-note color dot is missing');
    await expect(getBackgroundColorChannels(dot)).toEqual([255, 236, 91, 255]);
    await expect(single.getByLabelText(ageLabel).previousElementSibling).toBeNull();

    const visibility = notesDialog.getByRole('switch');
    await userEvent.click(visibility);
    await expect(visibility).toBeChecked();
    await expect(
      notesDialog.getByRole('region', { name: spanish.notesPreviouslySaved }),
    ).toBeVisible();
    await expect(saved.getAllByRole('article')).toHaveLength(2);
    await userEvent.click(visibility);
    await expect(visibility).not.toBeChecked();

    const editor = notesDialog.getByRole<HTMLTextAreaElement>('textbox', {
      name: spanish.notesPlaceholder,
    });
    await fillEditor(editor, 'New thought');
    await expect(
      notesDialog.getByRole('region', { name: spanish.notesPreviouslySaved }),
    ).toBeVisible();
    await expect(notesDialog.getByRole('button', { name: spanish.notesSave })).toBeVisible();
    await expect(saved.getAllByRole('article')).toHaveLength(2);
    await fillEditor(editor, '');
    await expect(
      notesDialog.getByRole('region', { name: spanish.notesPreviouslySaved }),
    ).toBeVisible();
    await userEvent.click(
      notesDialog.getByRole('button', {
        name: spanish.highlightGreen,
      }),
    );
    await expect(
      notesDialog.getByRole('region', { name: spanish.notesPreviouslySaved }),
    ).toBeVisible();
    await userEvent.click(
      notesDialog.getByRole('button', {
        name: spanish.highlightGreen,
      }),
    );
    await pressEscape();
    await waitFor(() => expect(root.activeElement).toBe(secondMarker));

    await userEvent.click(firstMarker);
    const firstNotesDialog = within(await overlays.findByRole('dialog', { name: 'John 1:1' }));
    await waitFor(() =>
      expect(firstNotesDialog.getByRole('article', { name: /John 1:1-2,4$/ })).toBeVisible(),
    );
    await expect(firstNotesDialog.queryByText('One verse only')).toBeNull();
    const inheritedColor = firstNotesDialog.getByRole('button', {
      name: spanish.highlightYellow,
    });
    await expect(inheritedColor).toHaveAttribute('aria-pressed', 'true');
    await expect(inheritedColor.querySelector('svg')).not.toBeNull();
    await expect(
      firstNotesDialog.getByRole('region', { name: spanish.notesPreviouslySaved }),
    ).toBeVisible();
    // Closing an untouched draft doesn't ask to discard.
    await userEvent.click(firstNotesDialog.getByRole('button', { name: spanish.cancel }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());

    await userEvent.click(within(await readerVerse(root, 4)).getByRole('button'));
    const customNotesDialog = within(await overlays.findByRole('dialog', { name: 'John 1:4' }));
    await userEvent.click(
      customNotesDialog.getByRole('button', {
        name: spanish.notesAddedNoteOnPassage.replace('{{passage}}', 'John 1:1-2,4'),
      }),
    );
    await userEvent.click(customNotesDialog.getByRole('button', { name: spanish.back }));
    const customColor = customNotesDialog.getByRole('button', {
      name: spanish.clearHighlightAriaLabel,
    });
    await expect(customColor).not.toHaveAttribute('aria-pressed');
    await expect(customColor.querySelector('svg')).not.toBeNull();
    customColor.focus();
    const cleared = await verifyNativeBrowserKey('{Enter}', () => Promise.resolve());
    if (!cleared) await userEvent.click(customColor);
    await waitFor(() => expect(root.activeElement).toBe(customNotesDialog.getByRole('textbox')));
    await expect(customNotesDialog.queryByRole('button', { pressed: true })).toBeNull();
    await userEvent.click(customNotesDialog.getByRole('button', { name: spanish.cancel }));
    await userEvent.click(overlays.getByRole('button', { name: spanish.notesDiscard }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
  }),
};

export const SavedNoteCount: Story = {
  ...OpensPreviouslySavedNotes,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await within(await readerVerse(root, 2)).findByRole('button');
    // One gapped note spans verses 1, 2 and 4; verse 2 also has its own note.
    for (const { toggle, count } of [
      { toggle: [1], count: 1 },
      { toggle: [4], count: 1 },
      { toggle: [2], count: 2 },
      { toggle: [1, 4], count: 2 },
      { toggle: [3, 2], count: 0 },
    ]) {
      await selectVerses(root, toggle);
      const overlays = await readerOverlays(root);
      const actions = within(
        await overlays.findByRole('dialog', { name: 'Acciones del versículo' }),
      );
      const save = actions.getByRole('button', { name: spanish.notesSave });
      await waitFor(() => {
        const badge = save.querySelector('[data-slot="saved-note-count"]');
        return expect(badge?.textContent ?? '').toBe(count > 0 ? String(count) : '');
      });
      if (count > 0) {
        const legacyDescription = `${spanish.notesPreviouslySaved} ${count}`;
        const expectedDescription =
          'notesCount' in spanish
            ? // SAFETY: `in` confirms `notesCount` exists on es.json after localization sync.
              (spanish as typeof english).notesCount.replace('{{count}}', String(count))
            : legacyDescription;
        await expect(save).toHaveAccessibleDescription(expectedDescription);
      } else await expect(save).not.toHaveAttribute('aria-describedby');
    }
  }),
};

export const ScrollableSavedNotes: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/notes', () =>
          HttpResponse.json({
            data: Array.from({ length: 12 }, (_, index) => ({
              ...rangeNote,
              id: `scroll-note-${index}`,
              content:
                index === 0
                  ? Array.from({ length: 8 }, (_, line) => `Saved thought, line ${line + 1}`).join(
                      '\n',
                    )
                  : `Saved thought ${index + 1}`,
            })),
          }),
        ),
        ...writableSession.msw.handlers,
      ],
    },
  },
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [1]);
    const { overlays, composer } = await openComposer(root, 'John 1:1');
    const dialog = overlays.getByRole('dialog', { name: 'John 1:1' });
    const history = await composer.findByRole('region', { name: 'Previously Saved' });
    const cards = within(history).getAllByRole('article');
    await expect(cards).toHaveLength(12);
    await expect(dialog.scrollHeight).toBeGreaterThan(dialog.clientHeight);
    await expect(getComputedStyle(dialog).overflowY).toBe('auto');
    await expect(getComputedStyle(dialog).overscrollBehaviorY).toBe('contain');

    // A composed event reaches the document with the shadow host as its target.
    // The modal's scroll lock must still allow scrolling its saved-note history.
    const wheel = new WheelEvent('wheel', {
      deltaY: 120,
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    history.dispatchEvent(wheel);
    await expect(wheel.defaultPrevented).toBe(false);
    const touchMove = Object.assign(
      new Event('touchmove', { bubbles: true, cancelable: true, composed: true }),
      {
        touches: [{ clientX: 0, clientY: 100 }],
        changedTouches: [{ clientX: 0, clientY: 100 }],
      },
    );
    history.dispatchEvent(touchMove);
    await expect(touchMove.defaultPrevented).toBe(false);
    const backdrop = root.querySelector('[data-slot="dialog-overlay"]');
    if (!backdrop) throw new Error('Modal backdrop is missing');
    const outsideWheel = new WheelEvent('wheel', {
      deltaY: 120,
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    backdrop.dispatchEvent(outsideWheel);
    await expect(outsideWheel.defaultPrevented).toBe(true);
    dialog.focus();
    await verifyNativeBrowserKey('{PageDown}', async () => {
      await waitFor(() => expect(dialog.scrollTop).toBeGreaterThan(0));
    });
    const first = within(cards[0]!);
    await userEvent.click(first.getByRole('button', { name: /^More\b/ }));
    await waitFor(() => expect(first.queryByRole('button', { name: /^More\b/ })).toBeNull());
    await expect(dialog).toBeVisible();
    await expect(composer.getByRole('textbox')).toHaveValue('');

    const deleteButton = within(cards[11]!).getByRole('button', { name: /^Delete\b/ });
    deleteButton.scrollIntoView({ block: 'center' });
    deleteButton.focus({ preventScroll: true });
    let historyScrollTop = 0;
    // The browser can scroll the button into view as part of clicking it.
    deleteButton.addEventListener(
      'click',
      () => {
        historyScrollTop = dialog.scrollTop;
      },
      { once: true },
    );
    await userEvent.click(deleteButton);
    await expect(historyScrollTop).toBeGreaterThan(0);
    const confirmationDialog = await overlays.findByRole('dialog', {
      name: english.notesDeleteTitle,
    });
    const confirmation = within(confirmationDialog);
    await expect(confirmationDialog).toHaveAccessibleDescription(
      english.notesDeletePermanentMessage,
    );
    await expect(dialog.scrollTop).toBe(0);
    await userEvent.click(confirmation.getByRole('button', { name: 'Cancel' }));
    await waitFor(async () => {
      await expect(dialog.scrollTop).toBe(historyScrollTop);
      await expect(root.activeElement).toBe(deleteButton);
    });
    await pressEscape();
    await waitFor(() => expect(overlays.queryByRole('dialog', { name: 'John 1:1' })).toBeNull());
  }),
};

export const ThemedNoteIndicators: Story = {
  ...OpensPreviouslySavedNotes,
  tags: ['integration', 'cross-browser'],
  render: function ThemedNotes() {
    const [customTheme, setCustomTheme] = useState(false);
    const [dark, setDark] = useState(false);
    return (
      <div data-notes-theme-fixture>
        <button type="button" onClick={() => setCustomTheme(!customTheme)}>
          Toggle Notes theme
        </button>
        <button type="button" onClick={() => setDark(!dark)}>
          Toggle saved note theme
        </button>
        {customTheme && (
          <style>{`
            [data-notes-theme-fixture] [data-yv-sdk] {
              --yv-notes-indicator-background: rgb(180 220 240);
              --yv-notes-indicator-highlighted-background: rgb(220 180 240);
              --yv-notes-text-background: rgb(240 220 180);
            }
          `}</style>
        )}
        {/* Exercise document-level overrides on the light-DOM composition. */}
        <ReuseShadowBoundary>
          <BibleTextView
            versionId={111}
            reference="JHN.1"
            highlightedVerses={{ 1: 'ffec5b' }}
            onNoteIndicatorPress={fn()}
          />
        </ReuseShadowBoundary>
        <section data-yv-sdk data-yv-theme={dark ? 'dark' : 'light'}>
          <BibleReaderSavedNotes bookName="Romans" chapter="5" notes={savedNotesPreview.slice(1)} />
        </section>
      </div>
    );
  },
  play: withWritableSession(async ({ canvasElement }) => {
    const page = within(canvasElement);
    const noteSurface = (await page.findByText(singleNote.content)).parentElement;
    if (!noteSurface) throw new Error('Saved note text surface is missing');
    await expect(getBackgroundColorChannels(noteSurface)).toEqual([237, 235, 235, 255]);
    await userEvent.click(page.getByRole('button', { name: 'Toggle saved note theme' }));
    await waitFor(() => expect(getBackgroundColorChannels(noteSurface)).toEqual([53, 51, 51, 255]));
    const marks = await waitFor(() => {
      const first = canvasElement.querySelector<HTMLElement>(
        '.yv-v[v="1"] [data-slot="verse-indicator-mark"]',
      );
      const second = canvasElement.querySelector<HTMLElement>(
        '.yv-v[v="2"] [data-slot="verse-indicator-mark"]',
      );
      if (!first || !second) throw new Error('Light-DOM Notes indicators are missing');
      return { first, second };
    });
    await expect(getComputedStyle(marks.first).backgroundColor).toBe('rgba(142, 142, 147, 0.25)');
    await expect(getBackgroundColorChannels(marks.second)[3]).toBe(140);
    await userEvent.click(page.getByRole('button', { name: 'Toggle Notes theme' }));
    await waitFor(async () => {
      await expect(getBackgroundColorChannels(marks.first)).toEqual([220, 180, 240, 255]);
      await expect(getBackgroundColorChannels(marks.second)).toEqual([180, 220, 240, 255]);
      await expect(getBackgroundColorChannels(noteSurface)).toEqual([240, 220, 180, 255]);
    });
    await userEvent.click(page.getByRole('button', { name: 'Toggle saved note theme' }));
    await expect(getBackgroundColorChannels(noteSurface)).toEqual([240, 220, 180, 255]);
    await userEvent.click(page.getByRole('button', { name: 'Toggle Notes theme' }));
    await waitFor(async () => {
      await expect(getComputedStyle(marks.first).backgroundColor).toBe('rgba(142, 142, 147, 0.25)');
      await expect(getBackgroundColorChannels(marks.second)[3]).toBe(140);
      await expect(getBackgroundColorChannels(noteSurface)).toEqual([237, 235, 235, 255]);
    });
  }),
};

export const StandaloneNoteIndicators: Story = {
  ...OpensPreviouslySavedNotes,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  args: { onNoteIndicatorPress: fn(), onVerseSelect: fn(), onVerseIndicatorPress: fn() },
  render: function StandaloneNotes(args) {
    const [custom, setCustom] = useState(false);
    const [notesEnabled, setNotesEnabled] = useState(true);
    return (
      <>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setCustom(!custom)}
        >
          Toggle custom marker
        </button>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setNotesEnabled(!notesEnabled)}
        >
          Toggle Notes callback
        </button>
        <BibleTextView
          versionId={111}
          reference="JHN.1"
          onNoteIndicatorPress={notesEnabled ? args.onNoteIndicatorPress : undefined}
          onVerseSelect={args.onVerseSelect}
          getVerseIndicator={custom ? () => ({ label: 'Custom marker' }) : undefined}
          onVerseIndicatorPress={args.onVerseIndicatorPress}
        />
      </>
    );
  },
  play: withWritableSession(async ({ args, canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const marker = await within(await readerVerse(root, 2)).findByRole('button', {
      name: spanish.notesVerseIndicatorAccessibilityLabel.replace('{{verse}}', '2'),
    });
    marker.focus();
    const ranNative = await verifyNativeBrowserKey('{Enter}', async () => {
      await expect(args.onNoteIndicatorPress).toHaveBeenCalledTimes(1);
    });
    if (!ranNative) await userEvent.click(marker);
    await expect(args.onNoteIndicatorPress).toHaveBeenCalledOnce();
    await expect(args.onNoteIndicatorPress).toHaveBeenCalledWith(
      { versionId: 111, passageId: 'JHN.1.2' },
      [expect.objectContaining({ id: 'range' }), expect.objectContaining({ id: 'single' })],
    );
    await expect(args.onVerseSelect).not.toHaveBeenCalled();
    await expect(root.querySelector('[role="dialog"]')).toBeNull();

    const page = within(canvasElement);
    const passageElement = root.querySelector('[data-slot="yv-bible-renderer"]');
    await userEvent.click(page.getByRole('button', { name: 'Toggle custom marker' }));
    const custom = await within(await readerVerse(root, 2)).findByRole('button', {
      name: 'Custom marker',
    });
    await expect(custom).toBe(marker);
    await expect(root.activeElement).toBe(marker);
    await userEvent.click(custom);
    await expect(args.onVerseIndicatorPress).toHaveBeenCalledWith({
      versionId: 111,
      passageId: 'JHN.1.2',
    });
    await expect(args.onNoteIndicatorPress).toHaveBeenCalledOnce();
    for (let toggle = 0; toggle < 2; toggle += 1) {
      await userEvent.click(page.getByRole('button', { name: 'Toggle Notes callback' }));
      await expect(
        within(await readerVerse(root, 2)).getByRole('button', { name: 'Custom marker' }),
      ).toBe(marker);
      await expect(root.activeElement).toBe(marker);
      await expect(root.querySelector('[data-slot="yv-bible-renderer"]')).toBe(passageElement);
    }
    await userEvent.click(page.getByRole('button', { name: 'Toggle custom marker' }));
    const restored = await within(await readerVerse(root, 2)).findByRole('button', {
      name: spanish.notesVerseIndicatorAccessibilityLabel.replace('{{verse}}', '2'),
    });
    await expect(restored).toBe(marker);
    await expect(root.activeElement).toBe(marker);
    await userEvent.click(restored);
    await expect(args.onNoteIndicatorPress).toHaveBeenCalledTimes(2);
    await expect(root.querySelector('[data-slot="yv-bible-renderer"]')).toBe(passageElement);
  }),
};

function NotesReadHarness({
  chapter,
  versionId,
  onChapterChange,
  onVersionChange,
}: {
  chapter: string;
  versionId: number;
  onChapterChange: (chapter: string) => void;
  onVersionChange: (versionId: number) => void;
}) {
  const [readExcluded, setReadExcluded] = useState(false);
  const query = useChapterNotes({ version_id: versionId, passage_id: `JHN.${chapter}` });
  const excluded = useChapterNotes(
    { version_id: 3034, passage_id: 'JHN.1' },
    { enabled: readExcluded },
  );
  return (
    <>
      <button type="button" onClick={query.refetch}>
        Refresh notes
      </button>
      <button type="button" onClick={() => onChapterChange('3')}>
        Open John 3
      </button>
      <button type="button" onClick={() => onVersionChange(1)}>
        Use KJV
      </button>
      <button type="button" onClick={() => setReadExcluded(true)}>
        Read excluded version
      </button>
      <output aria-label="Excluded version Notes status">{getHttpStatus(excluded.error)}</output>
      <output aria-label="Notes read IDs">{query.notes?.map(({ id }) => id).join(',')}</output>
      <output aria-label="Notes read error code">{getHttpStatus(query.error)}</output>
      <output aria-label="Notes read status">
        {query.loading ? 'Loading' : query.error ? 'Failed' : query.notes ? 'Ready' : 'Unavailable'}
      </output>
      <div className="yv:h-screen">
        <BibleReader.Root book="JHN" chapter={chapter} versionId={versionId}>
          <BibleReader.Content />
        </BibleReader.Root>
      </div>
    </>
  );
}

function ScopedNotesStory() {
  const [chapter, setChapter] = useState('1');
  const [locale, setLocale] = useState('en');
  const [versionId, setVersionId] = useState(111);
  const [showNotes, setShowNotes] = useState(true);
  return (
    <YouVersionProvider
      appKey={import.meta.env.STORYBOOK_YOUVERSION_APP_KEY || 'storybook-notes'}
      apiHost={import.meta.env.STORYBOOK_YOUVERSION_API_HOST}
      authRedirectUrl={location.origin}
      locale={locale}
      excludedVersionIds={locale === 'es' ? [3034, 9999] : [3034]}
      includeAuth
    >
      <button type="button" onClick={() => setLocale('es')}>
        Use Spanish and tighter filter
      </button>
      <button type="button" onClick={() => setLocale('en')}>
        Use English and original filter
      </button>
      <button type="button" onClick={() => setShowNotes(!showNotes)}>
        {showNotes ? 'Hide Notes reader' : 'Show Notes reader'}
      </button>
      {showNotes && (
        <NotesReadHarness
          chapter={chapter}
          versionId={versionId}
          onChapterChange={setChapter}
          onVersionChange={setVersionId}
        />
      )}
    </YouVersionProvider>
  );
}

function chapterNote(verse: number, chapter: string, bible_id = 111) {
  return {
    ...singleNote,
    id: `note-${bible_id}-${chapter}-${verse}`,
    passage: { bible_id, passage_id: `JHN.${chapter}.${verse}` },
    content: `Saved thought ${bible_id}/${chapter}/${verse}`,
    status: 'private',
  };
}

export const NotesFollowChapterVersionAccountAndAccess: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: {
    includeAuth: false,
    msw: {
      handlers: [
        http.post('*/auth/token', () => tokenResponse('profile read_notes')),
        http.get('*/v1/notes', () => HttpResponse.json({ data: [chapterNote(2, '1')] })),
        http.get('*/v1/bibles/1/passages/JHN.3', () => HttpResponse.json(mockPassages['JHN.3'])),
        ...writableSession.msw.handlers,
      ],
    },
  },
  render: () => <ScopedNotesStory />,
  play: withWritableSession(async ({ canvasElement }) => {
    const page = within(canvasElement);
    const root = await waitForShadowRoot(canvasElement);
    const ids = () => page.getByLabelText('Notes read IDs');
    await waitFor(() => expect(ids()).toHaveTextContent('note-111-1-2'));
    await userEvent.click(page.getByRole('button', { name: 'Read excluded version' }));
    await waitFor(() =>
      expect(page.getByLabelText('Excluded version Notes status')).toHaveTextContent('403'),
    );
    await expect(ids()).toHaveTextContent('note-111-1-2');

    const requests: { version: string | null; passage: string | null; token: string | null }[] = [];
    let status = 200;
    let accountGate: Promise<void> | undefined;
    getWorker().use(
      http.get('*/v1/notes', async ({ request }) => {
        const query = new URL(request.url).searchParams;
        requests.push({
          version: query.get('bible_id'),
          passage: query.get('passage_id'),
          token: request.headers.get('authorization'),
        });
        if (status !== 200) return new HttpResponse(null, { status });
        const chapter = query.get('passage_id')?.split('.')[1] ?? '1';
        const note = chapterNote(16, chapter, Number(query.get('bible_id')));
        const second = request.headers.get('authorization') === 'Bearer second-account-token';
        if (second) await accountGate;
        return HttpResponse.json({
          data: [
            {
              ...note,
              id: second ? `second-${note.id}` : note.id,
              content: second ? `Second account: ${note.content}` : note.content,
            },
          ],
        });
      }),
    );
    await userEvent.click(page.getByRole('button', { name: 'Open John 3' }));
    await waitFor(() => expect(ids()).toHaveTextContent('note-111-3-16'));
    await userEvent.click(page.getByRole('button', { name: 'Use KJV' }));
    await waitFor(() => expect(ids()).toHaveTextContent('note-1-3-16'));
    await expect(requests.at(-1)).toMatchObject({
      version: '1',
      passage: 'JHN.3',
      token: 'Bearer notes-story-token',
    });

    const pending = deferred<void>();
    getWorker().use(
      http.get(
        '*/v1/notes',
        async () => {
          await pending.promise;
          return new HttpResponse(null, { status: 503 });
        },
        { once: true },
      ),
    );
    await userEvent.click(page.getByRole('button', { name: 'Refresh notes' }));
    const marker = within(await readerVerse(root, 16)).getByRole('button', { name: 'Notes 16' });
    await userEvent.click(marker);
    const overlays = await readerOverlays(root);
    const history = within(await overlays.findByRole('dialog', { name: 'John 3:16' }));
    await waitFor(() => expect(history.getByText('Saved thought 1/3/16')).toBeVisible());
    pending.resolve();
    await waitFor(() =>
      expect(page.getByLabelText('Notes read error code')).toHaveTextContent('503'),
    );
    await expect(ids()).toHaveTextContent('note-1-3-16');
    await expect(history.getByText('Saved thought 1/3/16')).toBeVisible();
    await expect(marker).toBeVisible();
    await userEvent.click(history.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await userEvent.click(page.getByRole('button', { name: 'Use Spanish and tighter filter' }));
    await waitFor(() =>
      expect(page.getByLabelText('Notes read status')).toHaveTextContent('Ready'),
    );
    status = 403;
    await userEvent.click(page.getByRole('button', { name: 'Refresh notes' }));
    await waitFor(() => expect(ids()).toBeEmptyDOMElement());
    await userEvent.click(page.getByRole('button', { name: 'Use English and original filter' }));
    await expect(ids()).toBeEmptyDOMElement();
    await expect(within(await readerVerse(root, 16)).queryByRole('button')).toBeNull();
    status = 200;
    setNotesScope('profile read_notes');
    await waitFor(() => expect(ids()).toHaveTextContent('note-1-3-16'));

    // Account changes and revocation must also clear Notes while the reader is hidden.
    const frame = canvasElement.ownerDocument.createElement('iframe');
    frame.hidden = true;
    canvasElement.append(frame);
    try {
      const storage = frame.contentWindow?.localStorage;
      if (!storage) throw new Error('Same-origin account writer did not mount');
      await userEvent.click(
        within(await readerVerse(root, 16)).getByRole('button', { name: 'Notes 16' }),
      );
      await overlays.findByRole('dialog', { name: 'John 3:16' });
      const secondRead = deferred<void>();
      accountGate = secondRead.promise;
      YouVersionPlatformConfiguration.saveAuthData(
        'second-account-token',
        'second-account-refresh',
        new Date('2100-01-01'),
        { userId: 'second-account', scope: 'profile read_notes' },
      );
      storage.setItem('userInfo', JSON.stringify({ id: 'second-account', name: 'Second account' }));
      await waitFor(() => expect(requests.at(-1)?.token).toBe('Bearer second-account-token'));
      await waitFor(() => expect(ids()).toBeEmptyDOMElement());
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await expect(within(await readerVerse(root, 16)).queryByRole('button')).toBeNull();
      secondRead.resolve();
      await waitFor(() => expect(ids()).toHaveTextContent('second-note-1-3-16'));
      await userEvent.click(
        within(await readerVerse(root, 16)).getByRole('button', { name: 'Notes 16' }),
      );
      const secondHistory = within(await overlays.findByRole('dialog', { name: 'John 3:16' }));
      await waitFor(() =>
        expect(secondHistory.getByText('Second account: Saved thought 1/3/16')).toBeVisible(),
      );
      await expect(secondHistory.queryByText('Saved thought 1/3/16')).toBeNull();
      await userEvent.click(secondHistory.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await userEvent.click(page.getByRole('button', { name: 'Hide Notes reader' }));
      YouVersionPlatformConfiguration.saveAuthData(
        'second-account-token',
        'second-account-refresh',
        new Date('2100-01-01'),
        { userId: 'second-account', scope: 'profile' },
      );
      status = 503;
      YouVersionPlatformConfiguration.saveAuthData(
        'second-account-token',
        'second-account-refresh',
        new Date('2100-01-01'),
        { userId: 'second-account', scope: 'profile read_notes' },
      );
      await userEvent.click(page.getByRole('button', { name: 'Show Notes reader' }));
      await waitFor(() =>
        expect(page.getByLabelText('Notes read error code')).toHaveTextContent('503'),
      );
      await expect(ids()).toBeEmptyDOMElement();
    } finally {
      frame.remove();
    }
  }),
};

function NotesMutationHarness() {
  const { userInfo } = useYVAuth();
  const update = useUpdateNote();
  const remove = useDeleteNote();
  const highlights = useHighlights({ version_id: 111, passage_id: 'JHN.1' });
  const token = YouVersionPlatformConfiguration.getOAuthAccessToken(
    userInfo?.userId ?? null,
    'write_notes',
  );
  return (
    <>
      <button type="button" onClick={highlights.refetch}>
        Refresh highlights
      </button>
      <output aria-label="Highlights read status">
        {highlights.loading
          ? 'Loading'
          : (getHttpStatus(highlights.error) ?? (highlights.highlights ? 'Ready' : 'Unavailable'))}
      </output>
      {token && (
        <>
          <button
            type="button"
            onClick={() => void update('saved-note', { color: 'b4ffc1' }, token)}
          >
            Change note color
          </button>
          <button type="button" onClick={() => void update('saved-note', { color: null }, token)}>
            Clear note color
          </button>
          <button type="button" onClick={() => void remove('older-colored-note', token)}>
            Delete colored note
          </button>
        </>
      )}
      <div className="yv:h-screen">
        <BibleReader.Root defaultBook="JHN" defaultChapter="1" defaultVersionId={111}>
          <BibleReader.Content />
        </BibleReader.Root>
      </div>
    </>
  );
}

const olderNoteHighlight = { ...yellow, passage_id: 'JHN.1.2', color: 'bbf4ff' };
const initialHighlightsPage = () =>
  HttpResponse.json({ data: [yellow, olderNoteHighlight], next_page_token: null });
const olderNote = {
  ...chapterNote(2, '1'),
  id: 'older-colored-note',
  color: olderNoteHighlight.color,
};

export const MixedHighlightColors: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/highlights', () =>
          HttpResponse.json({
            data: [
              yellow,
              { ...green, passage_id: 'JHN.1.2' },
              { ...yellow, passage_id: 'JHN.1.3', color: '000000' },
            ],
            next_page_token: null,
          }),
        ),
        ...writableSession.msw.handlers,
      ],
    },
  },
  play: withWritableSession(async ({ canvasElement }) => {
    const requests: NoteRequest[] = [];
    const updates: Partial<NoteRequest>[] = [];
    let uncertain: NoteRequest | undefined;
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        requests.push(body);
        if (!uncertain) {
          uncertain = body;
          return HttpResponse.error();
        }
        return noteResponse(body.request_id === uncertain.request_id ? uncertain : body);
      }),
      http.patch<never, Partial<NoteRequest>>('*/v1/notes/saved-note', async ({ request }) => {
        const update = await request.json();
        updates.push(update);
        return noteResponse({ ...uncertain!, ...update });
      }),
    );
    const root = await waitForShadowRoot(canvasElement);
    const verseOne = await readerVerse(root, 1);
    const verseTwo = await readerVerse(root, 2);
    const paint = () => [
      getBackgroundColorChannels(verseOne),
      getBackgroundColorChannels(verseTwo),
    ];
    const originalPaint = [
      [255, 236, 91, 255],
      [180, 255, 193, 255],
    ];
    await waitFor(() => expect(paint()).toEqual(originalPaint));

    // A color on only part of the selection is mixed even without a second color.
    await selectVerses(root, [1, 4]);
    const partial = await openComposer(root, 'John 1:1, John 1:4');
    await expect(partial.composer.getByRole('button', { name: 'yellow' })).toHaveAttribute(
      'aria-pressed',
      'mixed',
    );
    await userEvent.click(partial.composer.getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(partial.overlays.queryByRole('dialog', { name: 'John 1:1, John 1:4' })).toBeNull(),
    );
    await selectVerses(root, [1, 4]);

    await selectVerses(root, [1, 2]);
    const untouched = await openComposer(root, 'John 1:1-2');
    const colors = within(untouched.composer.getByRole('group', { name: 'Highlight colors' }));
    await expect(colors.getAllByRole('button')).toHaveLength(6);
    await expect(colors.queryAllByRole('button', { pressed: true })).toHaveLength(0);
    for (const color of ['yellow', 'green']) {
      await expect(colors.getByRole('button', { name: color })).toHaveAttribute(
        'aria-pressed',
        'mixed',
      );
    }
    await expect(untouched.composer.getByRole('button', { name: 'Save' })).toBeDisabled();
    await fillEditor(
      untouched.composer.getByRole<HTMLTextAreaElement>('textbox'),
      'Keep the existing colors',
    );
    await userEvent.click(untouched.composer.getByRole('button', { name: 'Save' }));
    await untouched.composer.findByRole('alert');
    await fillEditor(
      untouched.composer.getByRole<HTMLTextAreaElement>('textbox'),
      'Corrected text, same inherited colors',
    );
    await userEvent.click(untouched.composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(untouched.overlays.queryByRole('dialog')).toBeNull());
    await expect(requests).toHaveLength(2);
    await expect(requests[0]).toEqual(requests[1]);
    await expect(requests[0]).not.toHaveProperty('color');
    await expect(updates).toEqual([
      { content: 'Corrected text, same inherited colors', status: 'private' },
    ]);
    await waitFor(() => expect(paint()).toEqual(originalPaint));

    await selectVerses(root, [1, 2]);
    const chosen = await openComposer(root, 'John 1:1-2');
    const chosenColors = within(chosen.composer.getByRole('group', { name: 'Highlight colors' }));
    // Clicking an inherited checkmark chooses that color for the whole passage.
    await userEvent.click(chosenColors.getByRole('button', { name: 'green' }));
    await expect(chosenColors.getAllByRole('button', { pressed: true })).toHaveLength(1);
    await expect(chosenColors.getByRole('button', { name: 'green' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(chosenColors.getByRole('button', { name: 'yellow' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await userEvent.click(chosenColors.getByRole('button', { name: 'green' }));
    await expect(chosenColors.queryAllByRole('button', { pressed: true })).toHaveLength(0);
    await userEvent.click(chosen.composer.getByRole('button', { name: 'Cancel' }));
    const discard = within(await chosen.overlays.findByRole('dialog', { name: 'Discard note?' }));
    await userEvent.click(discard.getByRole('button', { name: 'Cancel' }));
    await expect(chosenColors.queryAllByRole('button', { pressed: true })).toHaveLength(0);
    await userEvent.click(chosenColors.getByRole('button', { name: 'green' }));
    await userEvent.click(chosen.composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(chosen.overlays.queryByRole('dialog')).toBeNull());
    await expect(requests).toHaveLength(3);
    await expect(requests[2]).toMatchObject({
      color: 'b4ffc1',
      passage: { bible_id: 111, passage_id: 'JHN.1.1-2' },
    });

    await selectVerses(root, [1]);
    const cleared = await openComposer(root, 'John 1:1');
    await userEvent.click(cleared.composer.getByRole('button', { name: 'yellow' }));
    await fillEditor(
      cleared.composer.getByRole<HTMLTextAreaElement>('textbox'),
      'Clear the inherited color',
    );
    await userEvent.click(cleared.composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(requests).toHaveLength(4));
    await expect(requests[3]).toMatchObject({ color: null });
    await waitFor(() => expect(cleared.overlays.queryByRole('dialog')).toBeNull());

    // Stored custom colors can be cleared, but never applied to the selection.
    for (const verses of [
      [2, 3],
      [3, 4],
    ]) {
      await selectVerses(root, verses);
      const mixed = await openComposer(root, `John 1:${verses[0]}-${verses[1]}`);
      const mixedColors = within(mixed.composer.getByRole('group', { name: 'Highlight colors' }));
      const clearCustom = mixedColors.getByRole('button', { name: 'Clear highlight' });
      await expect(clearCustom).not.toHaveAttribute('aria-pressed');
      await userEvent.click(clearCustom);
      await waitFor(() => expect(root.activeElement).toBe(mixed.composer.getByRole('textbox')));
      await expect(mixedColors.queryAllByRole('button', { pressed: true })).toHaveLength(0);
      await expect(mixedColors.queryByRole('button', { name: 'Clear highlight' })).toBeNull();
      await fillEditor(
        mixed.composer.getByRole<HTMLTextAreaElement>('textbox'),
        'Clear custom color',
      );
      const previousRequests = requests.length;
      await userEvent.click(mixed.composer.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(mixed.overlays.queryByRole('dialog')).toBeNull());
      await expect(requests).toHaveLength(previousRequests + 1);
      await expect(requests[previousRequests]).toMatchObject({ color: null });
    }
  }),
};

export const NoOpColorClear: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const requests: NoteRequest[] = [];
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        requests.push(body);
        return noteResponse(body);
      }),
    );
    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [1]);
    const { composer, overlays } = await openComposer(root, 'John 1:1');
    const yellow = composer.getByRole('button', { name: 'yellow' });
    await userEvent.click(yellow);
    await expect(yellow).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(yellow);
    await expect(yellow).toHaveAttribute('aria-pressed', 'false');
    await fillEditor(
      composer.getByRole<HTMLTextAreaElement>('textbox'),
      'Save without a color change',
    );
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await expect(requests).toHaveLength(1);
    await expect(requests[0]).not.toHaveProperty('color');

    // A lost PATCH may have applied color after an earlier lost create.
    const retryUpdates: { color?: string | null }[] = [];
    let creates = 0;
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        creates += 1;
        return creates === 1 ? HttpResponse.error() : noteResponse(body);
      }),
      http.patch<never, { color?: string | null }>('*/v1/notes/saved-note', async ({ request }) => {
        const update = await request.json();
        retryUpdates.push(update);
        return retryUpdates.length === 1
          ? HttpResponse.error()
          : HttpResponse.json({
              id: 'saved-note',
              content: 'Retry color change',
              status: 'private',
            });
      }),
    );
    await selectVerses(root, [1]);
    const retry = await openComposer(root, 'John 1:1');
    await fillEditor(
      retry.composer.getByRole<HTMLTextAreaElement>('textbox'),
      'Retry color change',
    );
    await userEvent.click(retry.composer.getByRole('button', { name: 'Save' }));
    await retry.composer.findByRole('alert');
    await userEvent.click(retry.composer.getByRole('button', { name: 'green' }));
    await userEvent.click(retry.composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(retryUpdates).toHaveLength(1));
    await retry.composer.findByRole('alert');
    await userEvent.click(retry.composer.getByRole('button', { name: 'green' }));
    await userEvent.click(retry.composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(retry.overlays.queryByRole('dialog')).toBeNull());
    await expect(retryUpdates.map(({ color }) => color)).toEqual(['b4ffc1', null]);
  }),
};

function markerWithoutSave(verseActionItems: 'copy'[]): Story {
  return {
    loaders: [prepareCallback],
    parameters: sessionWithNotes(singleNote),
    render: () => (
      <div className="yv:h-screen">
        <BibleReader.Root
          defaultBook="JHN"
          defaultChapter="1"
          defaultVersionId={111}
          verseActionItems={verseActionItems}
        >
          <BibleReader.Content />
        </BibleReader.Root>
      </div>
    ),
    play: withWritableSession(async ({ canvasElement }) => {
      const root = await waitForShadowRoot(canvasElement);
      const marker = await within(await readerVerse(root, 2)).findByRole('button', {
        name: 'Notes 2',
      });
      await selectVerses(root, [1]);
      if (verseActionItems.length) {
        const overlays = await readerOverlays(root);
        await overlays.findByRole('button', { name: 'Copy' });
        await expect(overlays.queryByRole('button', { name: 'Save' })).toBeNull();
      } else {
        await expect(root.querySelector('[role="dialog"]')).toBeNull();
      }
      await userEvent.click(marker);
      const overlays = await readerOverlays(root);
      const dialog = within(await overlays.findByRole('dialog', { name: 'John 1:2' }));
      await waitFor(() => expect(dialog.getByText(singleNote.content)).toBeVisible());
      const saved = deferred<NoteRequest>();
      getWorker().use(
        http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
          const body = await request.json();
          saved.resolve(body);
          return noteResponse(body);
        }),
      );
      await fillEditor(dialog.getByRole<HTMLTextAreaElement>('textbox'), 'Another note');
      await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
      await expect(await saved.promise).toMatchObject({
        content: 'Another note',
        passage: singleNote.passage,
      });
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());

      YouVersionPlatformConfiguration.saveAuthData(
        'notes-story-token',
        'notes-story-refresh',
        new Date('2100-01-01'),
        { userId: 'notes-story-user', scope: 'profile read_notes' },
      );
      const verse = within(await readerVerse(root, 2));
      await userEvent.click(await verse.findByRole('button', { name: 'Notes 2' }));
      const history = within(await overlays.findByRole('dialog', { name: 'John 1:2' }));
      await waitFor(() => expect(history.getByText(singleNote.content)).toBeVisible());
      await expect(history.queryByRole('textbox')).toBeNull();
      await expect(within(history.getByRole('article')).queryByRole('button')).toBeNull();

      YouVersionPlatformConfiguration.clearAuthTokens();
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(verse.queryByRole('button', { name: 'Notes 2' })).toBeNull());
    }),
  };
}

export const MarkerWithCustomActions: Story = {
  ...markerWithoutSave(['copy']),
  tags: ['integration', 'shadow-dom', 'cross-browser'],
};

export const MarkerWithEmptyActions: Story = {
  ...markerWithoutSave([]),
  tags: ['integration', 'shadow-dom', 'cross-browser'],
};

export const ReadOnlyAfterWritePermissionLoss: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: sessionWithNotes(singleNote),
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await within(await readerVerse(root, 2)).findByRole('button', { name: 'Notes 2' });
    setNotesScope('profile read_notes');
    const { marker, overlays, list: notesDialog } = await openVerseTwoNotes(root);
    await waitFor(
      async () => await expect(notesDialog.getByText(singleNote.content)).toBeVisible(),
    );
    await expect(notesDialog.queryByRole('textbox')).toBeNull();
    await userEvent.click(notesDialog.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(root.activeElement).toBe(marker));
    await userEvent.click(marker);
    await overlays.findByRole('dialog', { name: 'John 1:2' });
    await pressEscape();
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(root.activeElement).toBe(marker));
  }),
};

export const HostSignInKeepsSavedNotesReadOnly: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: readOnlyNotesSession(singleNote),
  render: () => (
    <div className="yv:h-screen">
      <BibleReader.Root
        defaultBook="JHN"
        defaultChapter="1"
        defaultVersionId={111}
        onSignInPress={fn()}
      >
        <BibleReader.Content />
      </BibleReader.Root>
    </div>
  ),
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { list: notesDialog } = await openVerseTwoNotes(root);
    const note = within(notesDialog.getByRole('article', { name: /John 1:2$/ }));
    await waitFor(() => expect(note.getByText(singleNote.content)).toBeVisible());
    await expect(within(note.getByRole('heading')).queryByRole('button')).toBeNull();
    await expect(note.queryByRole('button', { name: /^Delete\b/ })).toBeNull();
    await expect(notesDialog.queryByRole('textbox')).toBeNull();
  }),
};

function NotesSnapshot({ label }: { label: string }) {
  const query = useChapterNotes({ version_id: 111, passage_id: 'JHN.1' });
  return (
    <section aria-label={label}>
      <button type="button" onClick={query.refetch}>
        Refresh notes
      </button>
      <output aria-label="Saved Notes">
        {query.notes?.map(({ content }) => content).join(', ')}
      </output>
    </section>
  );
}

export const NotesDenialAcrossProviders: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: sessionWithNotes(singleNote),
  render: () => (
    <>
      {['First provider', 'Second provider'].map((label) => (
        <YouVersionProvider
          key={label}
          appKey={import.meta.env.STORYBOOK_YOUVERSION_APP_KEY || 'storybook-notes'}
          apiHost={import.meta.env.STORYBOOK_YOUVERSION_API_HOST}
          includeAuth
          authRedirectUrl={location.origin}
          userInfo={{ id: 'notes-story-user', name: 'Reader' }}
        >
          <NotesSnapshot label={label} />
        </YouVersionProvider>
      ))}
    </>
  ),
  play: withWritableSession(async ({ canvasElement }) => {
    const page = within(canvasElement);
    const first = within(await page.findByRole('region', { name: 'First provider' }));
    const second = within(await page.findByRole('region', { name: 'Second provider' }));
    const firstNotes = first.getByLabelText('Saved Notes');
    const secondNotes = second.getByLabelText('Saved Notes');
    await waitFor(() => expect(firstNotes).toHaveTextContent(singleNote.content));
    await waitFor(() => expect(secondNotes).toHaveTextContent(singleNote.content));
    getWorker().use(http.get('*/v1/notes', () => new HttpResponse(null, { status: 403 })));
    await userEvent.click(first.getByRole('button', { name: 'Refresh notes' }));
    await waitFor(() => expect(firstNotes).toBeEmptyDOMElement());
    await waitFor(() => expect(secondNotes).toBeEmptyDOMElement());
    await expect(
      YouVersionPlatformConfiguration.getOAuthAccessToken('notes-story-user', 'read_notes'),
    ).toBeNull();
    await expect(
      YouVersionPlatformConfiguration.getOAuthAccessToken('notes-story-user', 'write_notes'),
    ).not.toBeNull();

    getWorker().use(http.get('*/v1/notes', () => HttpResponse.json({ data: [singleNote] })));
    const regrant = () => setNotesScope('profile read_notes write_notes');
    regrant();
    await waitFor(() => expect(firstNotes).toHaveTextContent(singleNote.content));
    await waitFor(() => expect(secondNotes).toHaveTextContent(singleNote.content));
    // A denial from a read that predates a new grant must not revoke that grant.
    const started = deferred<void>();
    const release = deferred<void>();
    getWorker().use(
      http.get(
        '*/v1/notes',
        async () => {
          started.resolve();
          await release.promise;
          return new HttpResponse(null, { status: 403 });
        },
        { once: true },
      ),
      http.get('*/v1/notes', () =>
        HttpResponse.json({ data: [{ ...singleNote, content: 'Newly granted Notes' }] }),
      ),
    );
    await userEvent.click(first.getByRole('button', { name: 'Refresh notes' }));
    await started.promise;
    regrant();
    release.resolve();
    await waitFor(() => expect(firstNotes).toBeEmptyDOMElement());
    await expect(secondNotes).toHaveTextContent(singleNote.content);
    await expect(
      YouVersionPlatformConfiguration.getOAuthAccessToken('notes-story-user', 'read_notes'),
    ).toBe('notes-story-token');
    await userEvent.click(first.getByRole('button', { name: 'Refresh notes' }));
    await waitFor(() => expect(firstNotes).toHaveTextContent('Newly granted Notes'));
    await expect(secondNotes).toHaveTextContent(singleNote.content);
  }),
};

export const SaveRefreshesHistory: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const saved: NoteRequest[] = [];
    const firstRead = deferred<void>();
    let reads = 0;
    getWorker().use(
      http.get('*/v1/notes', () => {
        reads += 1;
        firstRead.resolve();
        return HttpResponse.json({
          data: saved.map((note, index) => ({ ...note, id: `new-note-${index}` })),
        });
      }),
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const note = await request.json();
        saved.push(note);
        return HttpResponse.json({ ...note, id: `new-note-${saved.length - 1}` }, { status: 201 });
      }),
    );
    const root = await waitForShadowRoot(canvasElement);
    await firstRead.promise;
    await selectVerses(root, [1]);
    let { overlays, composer } = await openComposer(root, 'John 1:1');
    const texts = ['New note in this session', 'Second note in this session'];
    for (const [index, text] of texts.entries()) {
      await fillEditor(composer.getByRole<HTMLTextAreaElement>('textbox'), text);
      const previousReads = reads;
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(overlays.queryByRole('dialog', { name: 'John 1:1' })).toBeNull());
      await waitFor(() => expect(reads).toBeGreaterThan(previousReads));
      await selectVerses(root, [1]);
      const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await waitFor(() =>
        expect(actions.getByRole('button', { name: 'Save' })).toHaveAccessibleDescription(
          english.notesCount.replace('{{count}}', String(index + 1)),
        ),
      );
      ({ overlays, composer } = await openComposer(root, 'John 1:1'));
      await expect(composer.getAllByRole('article')).toHaveLength(index + 1);
      for (const savedText of texts.slice(0, index + 1)) {
        await expect(composer.getByText(savedText)).toBeVisible();
      }
    }
  }),
};

export const RefreshHighlights: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/highlights', initialHighlightsPage),
        http.get('*/v1/notes', () => HttpResponse.json({ data: [olderNote] })),
        ...writableSession.msw.handlers,
      ],
    },
  },
  render: () => <NotesMutationHarness />,
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const verseOne = await readerVerse(root, 1);
    const verseTwo = await readerVerse(root, 2);
    const paint = () => [
      getBackgroundColorChannels(verseOne),
      getBackgroundColorChannels(verseTwo),
    ];
    const yellowPaint = [255, 236, 91, 255];
    const greenPaint = [180, 255, 193, 255];
    const bluePaint = [187, 244, 255, 255];
    const transparent = [0, 0, 0, 0];
    await waitFor(() => expect(paint()).toEqual([yellowPaint, bluePaint]));
    await expect(await within(verseTwo).findByRole('button', { name: 'Notes 2' })).toBeVisible();

    const action = within(canvasElement);
    let externalHighlight = yellow;
    getWorker().use(
      http.get('*/v1/highlights', () =>
        HttpResponse.json({ data: [externalHighlight, olderNoteHighlight] }),
      ),
    );
    await selectVerses(root, [1]);
    const untouched = await openComposer(root, 'John 1:1');
    await pressEscape();
    await waitFor(() =>
      expect(untouched.overlays.queryByRole('dialog', { name: 'John 1:1' })).toBeNull(),
    );
    await selectVerses(root, [1]);
    externalHighlight = green;
    await userEvent.click(action.getByRole('button', { name: 'Refresh highlights' }));
    await waitFor(() => expect(paint()).toEqual([greenPaint, bluePaint]));
    await selectVerses(root, [1]);
    const reopened = await openComposer(root, 'John 1:1');
    await expect(reopened.composer.getByRole('button', { name: 'green' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await pressEscape();
    await waitFor(() =>
      expect(reopened.overlays.queryByRole('dialog', { name: 'John 1:1' })).toBeNull(),
    );
    await selectVerses(root, [1]);
    externalHighlight = yellow;
    await userEvent.click(action.getByRole('button', { name: 'Refresh highlights' }));
    await waitFor(() => expect(paint()).toEqual([yellowPaint, bluePaint]));
    const readStatus = () => action.getByLabelText('Highlights read status');
    const steps = [
      {
        press: async () => {
          await selectVerses(root, [1]);
          const { overlays, composer } = await openComposer(root, 'John 1:1');
          await fillEditor(
            composer.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add Note…' }),
            'A colored note',
          );
          await expect(composer.getByRole('button', { name: 'yellow' })).toHaveAttribute(
            'aria-pressed',
            'true',
          );
          await userEvent.click(composer.getByRole('button', { name: 'Save' }));
          await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
        },
        response: new HttpResponse(null, { status: 503 }),
        settledStatus: '503',
        before: [yellowPaint, bluePaint],
        after: [yellowPaint, bluePaint],
      },
      {
        press: () => userEvent.click(action.getByRole('button', { name: 'Change note color' })),
        response: initialHighlightsPage(),
        pendingStatus: 'Loading',
        settledStatus: 'Ready',
        before: [yellowPaint, bluePaint],
        after: [yellowPaint, bluePaint],
      },
      {
        press: () => userEvent.click(action.getByRole('button', { name: 'Change note color' })),
        response: HttpResponse.json({ data: [green, olderNoteHighlight] }),
        settledStatus: 'Ready',
        before: [yellowPaint, bluePaint],
        after: [greenPaint, bluePaint],
      },
      {
        press: () => userEvent.click(action.getByRole('button', { name: 'Clear note color' })),
        response: highlightPage(olderNoteHighlight),
        settledStatus: 'Ready',
        before: [greenPaint, bluePaint],
        after: [transparent, bluePaint],
      },
      {
        press: () => userEvent.click(action.getByRole('button', { name: 'Delete colored note' })),
        response: HttpResponse.json({ data: [] }),
        settledStatus: 'Ready',
        before: [transparent, bluePaint],
        after: [transparent, transparent],
      },
    ];
    const reads = steps.map((step) => ({
      ...step,
      release: deferred<void>(),
      request: deferred<URL>(),
    }));
    const queued = reads.slice();
    const requests: unknown[] = [];
    let saved: NoteRequest | undefined;
    let olderDeleted = false;
    getWorker().use(
      http.get('*/v1/notes', () =>
        HttpResponse.json({
          data: [
            ...(saved ? [{ ...saved, id: 'saved-note' }] : []),
            ...(!olderDeleted ? [olderNote] : []),
          ],
        }),
      ),
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        saved = await request.json();
        requests.push(['create', saved.content, saved.color, saved.passage.passage_id]);
        return noteResponse(saved);
      }),
      http.patch<never, { color: string | null }>('*/v1/notes/saved-note', async ({ request }) => {
        if (!saved) return new HttpResponse(null, { status: 404 });
        const { color } = await request.json();
        requests.push(['update', color]);
        saved = { ...saved, color };
        return noteResponse(saved);
      }),
      http.delete('*/v1/notes/older-colored-note', () => {
        requests.push(['delete', 'older-colored-note']);
        olderDeleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get('*/v1/highlights', async ({ request }) => {
        const read = queued.shift();
        if (!read) return HttpResponse.json({ data: [] });
        read.request.resolve(new URL(request.url));
        await read.release.promise;
        return read.response;
      }),
    );

    try {
      for (const read of reads) {
        await read.press();
        const scope = (await read.request.promise).searchParams;
        await expect(scope.get('bible_id')).toBe('111');
        await expect(scope.get('passage_id')).toBe('JHN.1');
        const { pendingStatus } = read;
        if (pendingStatus)
          await waitFor(() => expect(readStatus()).toHaveTextContent(pendingStatus));
        await expect(paint()).toEqual(read.before);
        read.release.resolve();
        await waitFor(() => expect(readStatus()).toHaveTextContent(read.settledStatus));
        await waitFor(() => expect(paint()).toEqual(read.after));
      }
      await expect(requests).toEqual([
        ['create', 'A colored note', 'ffec5b', 'JHN.1.1'],
        ['update', 'b4ffc1'],
        ['update', 'b4ffc1'],
        ['update', null],
        ['delete', 'older-colored-note'],
      ]);
      await expect(within(verseOne).getByRole('button', { name: 'Notes 1' })).toBeVisible();
      await waitFor(() =>
        expect(within(verseTwo).queryByRole('button', { name: 'Notes 2' })).toBeNull(),
      );
    } finally {
      for (const read of reads) read.release.resolve();
    }
  }),
};

const storyNavigation = z.instanceof(BibleReaderNavigation);

export const ControlledColorsStayWithHost: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback, async () => ({ hostNavigation: new BibleReaderNavigation() })],
  parameters: writableSession,
  render: function ControlledNotesReader(_args, { loaded }) {
    const [highlights, setHighlights] = useState<Highlight[]>([
      { version_id: 111, passage_id: 'JHN.1.1', color: 'ffec5b' },
      { version_id: 111, passage_id: 'JHN.3.1', color: 'b4ffc1' },
    ]);
    const [intent, setIntent] = useState('');
    return (
      <>
        <output aria-label="Host color intent">{intent}</output>
        <button
          type="button"
          onClick={() =>
            setHighlights([
              ...(intent.startsWith('apply:')
                ? [{ version_id: 111, passage_id: 'JHN.1.1', color: intent.slice(6) }]
                : []),
              { version_id: 111, passage_id: 'JHN.3.1', color: 'b4ffc1' },
            ])
          }
        >
          Commit host color
        </button>
        <BibleReader.Root
          defaultBook="JHN"
          defaultChapter="1"
          defaultVersionId={111}
          navigation={storyNavigation.parse(loaded.hostNavigation)}
          highlights={highlights}
          onHighlightApply={({ color }) => {
            setIntent(`apply:${color}`);
          }}
          onHighlightRemove={() => {
            setIntent('remove');
          }}
        >
          <BibleReader.Content />
        </BibleReader.Root>
      </>
    );
  },
  play: withWritableSession(async ({ canvasElement, loaded }) => {
    const requests: NoteRequest[] = [];
    type Update = Pick<NoteRequest, 'status' | 'color'> & { content?: string };
    const updates: Update[] = [];
    const savedEdits: unknown[] = [];
    const savedColor = 'ffdca7';
    let savedNote = {
      ...singleNote,
      color: savedColor,
      passage: { bible_id: 111, passage_id: 'JHN.1.1' },
    };
    let highlightRequests = 0;
    getWorker().use(
      http.get('*/v1/notes', () => HttpResponse.json({ data: [savedNote] })),
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const note = await request.json();
        requests.push(note);
        return requests.length === 1 ? HttpResponse.error() : noteResponse(note);
      }),
      http.patch<never, Update>('*/v1/notes/saved-note', async ({ request }) => {
        const update = await request.json();
        updates.push(update);
        return HttpResponse.json({ ...update, id: 'saved-note' });
      }),
      http.patch<never, Pick<NoteRequest, 'content'>>('*/v1/notes/single', async ({ request }) => {
        const update = await request.json();
        savedEdits.push(update);
        savedNote = { ...savedNote, ...update };
        return HttpResponse.json(savedNote);
      }),
      http.all('*/v1/highlights', () => {
        highlightRequests += 1;
        return HttpResponse.json({ data: [] });
      }),
    );
    const page = within(canvasElement);
    const root = await waitForShadowRoot(canvasElement);
    const verse = await readerVerse(root, 1);
    await waitFor(() => expect(getBackgroundColorChannels(verse)).toEqual([255, 236, 91, 255]));
    await selectVerses(root, [1]);
    const { composer, overlays } = await openComposer(root, 'John 1:1');
    await expect(composer.getByRole('button', { name: 'yellow' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(composer.getByRole('button', { name: 'yellow' }));
    await expect(page.getByLabelText('Host color intent')).toHaveTextContent('remove');
    page.getByText('Commit host color', { exact: true }).click();
    await waitFor(() => expect(getBackgroundColorChannels(verse)).toEqual([0, 0, 0, 0]));
    await expect(composer.getByRole('button', { name: 'Save' })).toBeDisabled();

    await userEvent.click(composer.getByRole('button', { name: 'green' }));
    await expect(page.getByLabelText('Host color intent')).toHaveTextContent('apply:b4ffc1');
    await expect(getBackgroundColorChannels(verse)).toEqual([0, 0, 0, 0]);
    await expect(composer.getByRole('button', { name: 'green' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // Simulate the host's delayed prop update while the modal owns interaction.
    page.getByText('Commit host color', { exact: true }).click();
    await waitFor(() => expect(getBackgroundColorChannels(verse)).toEqual([180, 255, 193, 255]));
    await expect(composer.getByRole('button', { name: 'Save' })).toBeDisabled();
    await expect(requests).toHaveLength(0);
    await fillEditor(
      composer.getByRole<HTMLTextAreaElement>('textbox'),
      'Text with host-owned color',
    );
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await composer.findByRole('alert');
    await fillEditor(
      composer.getByRole<HTMLTextAreaElement>('textbox'),
      'Corrected host-owned text',
    );
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await expect(requests).toHaveLength(2);
    await expect(requests[0]).toEqual(requests[1]);
    await expect(updates).toEqual([{ content: 'Corrected host-owned text', status: 'private' }]);
    await expect(requests[0]).not.toHaveProperty('color');
    await selectVerses(root, [1]);
    const history = await openComposer(root, 'John 1:1');
    await userEvent.click(
      await history.composer.findByRole('button', { name: /^You added a note on John 1:1$/ }),
    );
    const savedEditor = await waitFor(async () => {
      const dialog = within(overlays.getByRole('dialog', { name: english.notesEdit }));
      await expect(dialog.getByRole('textbox')).toHaveValue(savedNote.content);
      return dialog;
    });
    const savedText = savedEditor.getByRole<HTMLTextAreaElement>('textbox');
    const saveEdit = savedEditor.getByRole('button', { name: 'Save' });
    await userEvent.click(savedEditor.getByRole('button', { name: 'green' }));
    await expect(page.getByLabelText('Host color intent')).toHaveTextContent('remove');
    await expect(getBackgroundColorChannels(verse)).toEqual([180, 255, 193, 255]);
    // Simulate the host's delayed prop update while the modal owns interaction.
    page.getByText('Commit host color', { exact: true }).click();
    await waitFor(() => expect(getBackgroundColorChannels(verse)).toEqual([0, 0, 0, 0]));
    await expect(saveEdit).toBeDisabled();
    await expect(savedEdits).toEqual([]);
    await fillEditor(savedText, 'Edited note with host-owned color');
    await userEvent.click(saveEdit);
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await expect(savedEdits).toEqual([{ content: 'Edited note with host-owned color' }]);
    await expect(savedNote.color).toBe(savedColor);

    await selectVerses(root, [1]);
    const reopened = await openComposer(root, 'John 1:1');
    storyNavigation.parse(loaded.hostNavigation).request({ versionId: 111, passageId: 'JHN.3' });
    await waitFor(() =>
      expect(root.querySelector('[data-slot="yv-bible-renderer"]')).toHaveTextContent('Nicodemus'),
    );
    const retainedGreen = reopened.composer.getByRole('button', { name: 'green' });
    await expect(retainedGreen).toBeDisabled();
    await expect(retainedGreen).toHaveAttribute('aria-pressed', 'false');
    await pressEscape();
    await expect(requests).toHaveLength(2);
    await expect(highlightRequests).toBe(0);
  }),
};

export const ControlledHighlightsDuringSameChapterNavigation: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [async () => ({ hostNavigation: new BibleReaderNavigation() })],
  render: function ControlledReader(_args, { loaded }) {
    const [applied, setApplied] = useState('');
    return (
      <>
        <output aria-label="Applied highlight">{applied}</output>
        <div className="yv:h-screen">
          <BibleReader.Root
            defaultBook="JHN"
            defaultChapter="1"
            defaultVersionId={111}
            navigation={storyNavigation.parse(loaded.hostNavigation)}
            highlights={[]}
            onHighlightApply={({ versionId, passageIds, color }) =>
              setApplied(`${versionId}:${passageIds.join('+')}:${color}`)
            }
          >
            <BibleReader.Content />
          </BibleReader.Root>
        </div>
      </>
    );
  },
  play: async ({ canvasElement, loaded }) => {
    const passageRequested = deferred<void>();
    const releasePassage = deferred<void>();
    getWorker().use(
      http.get('*/v1/bibles/111/passages/JHN.1.4', async () => {
        passageRequested.resolve();
        await releasePassage.promise;
        return new HttpResponse(null, { status: 503 });
      }),
    );
    const root = await waitForShadowRoot(canvasElement);
    const retainedVerse = await readerVerse(root, 1);
    try {
      storyNavigation
        .parse(loaded.hostNavigation)
        .request({ versionId: 111, passageId: 'JHN.1.4' });
      await passageRequested.promise;
      await expect(retainedVerse).toBeVisible();
      await userEvent.click(retainedVerse);
      const overlays = await readerOverlays(root);
      const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await waitFor(() => expect(actions.getByRole('button', { name: 'Copy' })).toBeVisible());
      const [color] = actions.getAllByRole('button', { name: applyHighlightName });
      if (!color) throw new Error('Controlled highlight swatches are missing');
      await userEvent.click(color);
      await expect(
        within(canvasElement).getByRole('status', { name: 'Applied highlight' }),
      ).toHaveTextContent('111:JHN.1.1:ffec5b');
    } finally {
      releasePassage.resolve();
    }
  },
};

export const RefreshDisplayedChapterAfterNavigation: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback, async () => ({ hostNavigation: new BibleReaderNavigation() })],
  parameters: writableSession,
  render: (_args, { loaded }) => (
    <div className="yv:h-screen">
      <BibleReader.Root
        defaultBook="JHN"
        defaultChapter="1"
        defaultVersionId={111}
        navigation={storyNavigation.parse(loaded.hostNavigation)}
      >
        <BibleReader.Content />
      </BibleReader.Root>
    </div>
  ),
  play: withWritableSession(async ({ canvasElement, loaded }) => {
    const root = await waitForShadowRoot(canvasElement);
    const noteSent = deferred<NoteRequest>();
    const releaseNote = deferred<void>();
    const releaseFirstRead = deferred<void>();
    const chapterReads: string[] = [];
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const note = await request.json();
        noteSent.resolve(note);
        await releaseNote.promise;
        return noteResponse(note);
      }),
      http.get('*/v1/highlights', async ({ request }) => {
        const { searchParams } = new URL(request.url);
        const scope = `${searchParams.get('bible_id')}:${searchParams.get('passage_id')}`;
        if (scope === '111:JHN.3') {
          chapterReads.push(scope);
          if (chapterReads.length > 1) {
            return highlightPage({ ...green, passage_id: 'JHN.3.16' });
          }
          await releaseFirstRead.promise;
        }
        return HttpResponse.json({ data: [], next_page_token: null });
      }),
    );
    await selectVerses(root, [2]);
    const { overlays, composer } = await openComposer(root, 'John 1:2');
    await userEvent.click(composer.getByRole('switch'));
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await expect((await noteSent.promise).passage).toEqual({
      bible_id: 111,
      passage_id: 'JHN.1.2',
    });

    try {
      storyNavigation.parse(loaded.hostNavigation).request({ versionId: 111, passageId: 'JHN.3' });
      await waitFor(() =>
        expect(root.querySelector('[data-slot="yv-bible-renderer"]')).toHaveTextContent(
          'Nicodemus',
        ),
      );
      await waitFor(() => expect(chapterReads).toEqual(['111:JHN.3']));
      await expect(overlays.getByRole('dialog', { name: 'John 1:2' })).toBeVisible();
      releaseNote.resolve();
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      releaseFirstRead.resolve();
      await waitFor(() => expect(chapterReads).toEqual(['111:JHN.3', '111:JHN.3']));
      await waitFor(async () =>
        expect(getBackgroundColorChannels(await readerVerse(root, 16))).toEqual([
          180, 255, 193, 255,
        ]),
      );
    } finally {
      releaseNote.resolve();
      releaseFirstRead.resolve();
    }
  }),
};

export const InheritsDestinationHighlightOnBack: Story = {
  ...RefreshDisplayedChapterAfterNavigation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/highlights', ({ request }) =>
          new URL(request.url).searchParams.get('passage_id') === 'JHN.3'
            ? highlightPage({ ...green, passage_id: 'JHN.3.2' })
            : highlightPage({ ...yellow, passage_id: 'JHN.1.2' }),
        ),
        ...sessionWithNotes(rangeNote).msw.handlers,
      ],
    },
  },
  play: withWritableSession(async ({ canvasElement, loaded }) => {
    const root = await waitForShadowRoot(canvasElement);
    const nav = storyNavigation.parse(loaded.hostNavigation);
    const held = deferred<void>();
    const release = deferred<void>();
    const post = deferred<NoteRequest>();
    const expectVerseColor = (rgba: number[]) =>
      waitFor(async () =>
        expect(getBackgroundColorChannels(await readerVerse(root, 2))).toEqual(rgba),
      );
    getWorker().use(
      http.get('*/v1/bibles/111/passages/JHN.1.2', async () => {
        held.resolve();
        await release.promise;
        return HttpResponse.json(mockPassages['JHN.1']);
      }),
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        post.resolve(body);
        return noteResponse(body);
      }),
    );
    const yellowPaint = [255, 236, 91, 255];
    await expectVerseColor(yellowPaint);
    const { overlays, editor } = await editRangeNoteFromVerseTwo(root);
    nav.request({ versionId: 111, passageId: 'JHN.3' });
    await expectVerseColor([180, 255, 193, 255]);
    nav.request({ versionId: 111, passageId: 'JHN.1.2' });
    try {
      await held.promise;
      await userEvent.click(editor.getByRole('button', { name: english.back }));
      const create = within(await overlays.findByRole('dialog', { name: 'John 1:2' }));
      release.resolve();
      await expectVerseColor(yellowPaint);
      await fillEditor(create.getByRole('textbox'), 'Text only');
      await userEvent.click(create.getByRole('button', { name: english.notesSave }));
      await expect(await post.promise).toMatchObject({
        passage: { passage_id: 'JHN.1.2' },
        color: yellow.color,
      });
    } finally {
      release.resolve();
    }
  }),
};

function playChapterChange(view: 'edit' | 'list'): Play {
  return withWritableSession(async ({ canvasElement, loaded }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { overlays, list } = await openVerseTwoNotes(root);
    if (view === 'edit') await waitFor(() => expect(list.getByRole('textbox')).toBeVisible());
    await userEvent.click(list.getByRole('button', { name: editRangeNoteName }));
    const edit = within(await overlays.findByRole('dialog', { name: english.notesEdit }));
    if (view === 'list') {
      await userEvent.click(edit.getByRole('button', { name: english.back }));
      const returned = within(await overlays.findByRole('dialog', { name: 'John 1:2' }));
      await expect(returned.queryByRole('textbox')).toBeNull();
      await expect(returned.getByRole('button', { name: editRangeNoteName })).toBeVisible();
    }

    storyNavigation.parse(loaded.hostNavigation).request({ versionId: 111, passageId: 'JHN.3' });
    await waitFor(() =>
      expect(root.querySelector('[data-slot="yv-bible-renderer"]')).toHaveTextContent('Nicodemus'),
    );
    if (view === 'edit') await userEvent.click(edit.getByRole('button', { name: english.back }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
  });
}

export const BackDismissesEditOutsideOriginalChapter: Story = {
  ...RefreshDisplayedChapterAfterNavigation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: sessionWithNotes(rangeNote),
  play: playChapterChange('edit'),
};

export const ChapterChangeClosesReturnedList: Story = {
  ...BackDismissesEditOutsideOriginalChapter,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: readOnlyNotesSession(rangeNote),
  play: playChapterChange('list'),
};

export const OpeningSaveForAnotherPassageRetiresTheEarlierDraft: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  play: withWritableSession(async ({ canvasElement }) => {
    getWorker().use(http.post('*/v1/notes', () => HttpResponse.error()));
    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [1]);
    const { composer, overlays } = await openComposer(root, 'John 1:1');
    await userEvent.click(composer.getByRole('switch'));
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await expect(await composer.findByRole('alert')).toBeVisible();
    await userEvent.click(composer.getByRole('switch'));
    await expect(composer.getByRole('button', { name: 'Save' })).toBeEnabled();
    await userEvent.click(composer.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(overlays.queryByRole('dialog', { name: 'John 1:1' })).toBeNull());

    await selectVerses(root, [2, 1]);
    const { composer: other } = await openComposer(root, 'John 1:2');
    await userEvent.click(other.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(overlays.queryByRole('dialog', { name: 'John 1:2' })).toBeNull());

    await selectVerses(root, [1, 2]);
    const { composer: reopened } = await openComposer(root, 'John 1:1');
    await expect(reopened.getByRole('button', { name: 'Save' })).toBeDisabled();
  }),
};

export const CancelRetainsDraftAcrossNavigation: Story = {
  ...RefreshDisplayedChapterAfterNavigation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: withWritableSession(async ({ canvasElement, loaded }) => {
    const attempts: NoteRequest[] = [];
    type Update = Pick<NoteRequest, 'status' | 'color'> & { content?: string };
    const updates: Update[] = [];
    let stored: NoteRequest | undefined;
    getWorker().use(
      http.get('*/v1/notes', () => HttpResponse.json({ data: [rangeNote] })),
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        attempts.push(body);
        if (stored) return noteResponse(stored);
        stored = body;
        return HttpResponse.error();
      }),
      http.patch<never, Update>('*/v1/notes/saved-note', async ({ request }) => {
        if (!stored) return new HttpResponse(null, { status: 404 });
        const update = await request.json();
        updates.push(update);
        if (update.content !== undefined) return new HttpResponse(null, { status: 429 });
        return noteResponse({ ...stored, ...update });
      }),
    );
    const root = await waitForShadowRoot(canvasElement);
    const navigation = storyNavigation.parse(loaded.hostNavigation);
    const renderedPassage = () => root.querySelector('[data-slot="yv-bible-renderer"]');
    await selectVerses(root, [1, 4]);
    const { composer, overlays } = await openComposer(root, 'John 1:1, John 1:4');
    await userEvent.click(composer.getByRole('switch'));
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(composer.getByRole('alert')).toBeVisible());

    // Keep the pending save retryable even after reverting the local fields.
    await userEvent.click(composer.getByRole('switch'));
    await expect(composer.getByRole('button', { name: 'Save' })).toBeEnabled();
    navigation.request({ versionId: 111, passageId: 'JHN.3' });
    await waitFor(() => expect(renderedPassage()).toHaveTextContent('Nicodemus'));
    await userEvent.click(composer.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await expect(renderedPassage()).toHaveTextContent('Nicodemus');

    navigation.request({ versionId: 111, passageId: 'JHN.1' });
    await waitFor(() => expect(renderedPassage()).toHaveTextContent('The Word Became Flesh'));
    const { list: history } = await openVerseTwoNotes(root);
    await userEvent.click(history.getByRole('button', { name: editRangeNoteName }));
    const saved = within(await overlays.findByRole('dialog', { name: english.notesEdit }));
    await expect(saved.getByRole('textbox')).toHaveValue(rangeNote.content);
    await pressEscape();
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await selectVerses(root, [1, 4]);
    const { composer: reopened } = await openComposer(root, 'John 1:1, John 1:4');
    const editor = reopened.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add Note…' });
    await expect(editor).toHaveValue('');
    await expect(reopened.getByRole('button', { name: 'Save' })).toBeEnabled();
    await userEvent.click(reopened.getByRole('switch'));
    await fillEditor(editor, 'Rejected text update');
    await userEvent.click(reopened.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(reopened.getByRole('alert')).toBeVisible());
    const rejected = { content: 'Rejected text update', status: 'public' };
    await expect(updates).toEqual([rejected]);

    await fillEditor(editor, '');
    await userEvent.click(reopened.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updates).toEqual([rejected, { status: 'public' }]));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    const request = {
      request_id: expect.stringMatching(/^[\da-f-]{36}$/i),
      passage: { bible_id: 111, passage_id: 'JHN.1.1+JHN.1.4' },
      content: '',
      status: 'public',
    };
    await expect(attempts).toEqual([request, request]);
    await expect(attempts[1]?.request_id).toBe(attempts[0]?.request_id);
  }),
};

export const RefreshRetainedChapterWhileNavigationLoads: Story = {
  ...RefreshDisplayedChapterAfterNavigation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/highlights', () => highlightPage(yellow)),
        ...writableSession.msw.handlers,
      ],
    },
  },
  play: withWritableSession(async ({ canvasElement, loaded }) => {
    const root = await waitForShadowRoot(canvasElement);
    const noteSent = deferred<void>();
    const releaseNote = deferred<void>();
    const chapterRequested = deferred<void>();
    const releaseChapter = deferred<void>();
    const releaseDestinationRevalidation = deferred<void>();
    let destinationReads = 0;
    const postSaveReads: string[] = [];
    let noteSaved = false;
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        noteSent.resolve();
        await releaseNote.promise;
        noteSaved = true;
        return noteResponse({ ...body, content: body.content.trim().replace(/\n/g, '\r\n') });
      }),
      http.patch('*/v1/notes/saved-note', () => new HttpResponse(null, { status: 400 })),
      http.get('*/v1/bibles/111/passages/JHN.3', async () => {
        chapterRequested.resolve();
        await releaseChapter.promise;
        return HttpResponse.json(mockPassages['JHN.3']);
      }),
      http.get('*/v1/highlights', async ({ request }) => {
        const scope = new URL(request.url).searchParams.get('passage_id') ?? '';
        if (noteSaved) postSaveReads.push(scope);
        if (scope === 'JHN.3') {
          destinationReads += 1;
          const savedWhenRequested = noteSaved;
          if (savedWhenRequested) await releaseDestinationRevalidation.promise;
          return highlightPage({
            ...(savedWhenRequested ? green : yellow),
            passage_id: 'JHN.3.16',
          });
        }
        return highlightPage(noteSaved ? green : yellow);
      }),
    );
    const retained = await readerVerse(root, 1);
    await waitFor(() => expect(getBackgroundColorChannels(retained)).toEqual([255, 236, 91, 255]));
    await selectVerses(root, [2]);
    const { overlays, composer } = await openComposer(root, 'John 1:2');
    try {
      await fillEditor(composer.getByRole('textbox'), 'Amen \nThanks ');
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await noteSent.promise;
      storyNavigation.parse(loaded.hostNavigation).request({ versionId: 111, passageId: 'JHN.3' });
      await chapterRequested.promise;
      await expect(retained).toBeVisible();
      await expect(getBackgroundColorChannels(retained)).toEqual([255, 236, 91, 255]);
      await waitFor(() => expect(destinationReads).toBe(1));
      releaseNote.resolve();
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await waitFor(() =>
        expect(getBackgroundColorChannels(retained)).toEqual([180, 255, 193, 255]),
      );
      await expect(postSaveReads).toContain('JHN.1');
      await userEvent.click(retained);
      const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await waitFor(() => expect(actions.getByRole('button', { name: 'Copy' })).toBeVisible());
      await expect(actions.getByRole('button', { name: 'Share' })).toBeVisible();
      await expect(actions.queryByRole('button', { name: 'Save' })).toBeNull();
      await expect(actions.queryByRole('button', { name: removeHighlightName })).toBeNull();
      await expect(actions.queryAllByRole('button', { name: applyHighlightName })).toHaveLength(0);
      await expect(getBackgroundColorChannels(retained)).toEqual([180, 255, 193, 255]);
      releaseChapter.resolve();
      await waitFor(() =>
        expect(root.querySelector('[data-slot="yv-bible-renderer"]')).toHaveTextContent(
          'Nicodemus',
        ),
      );
      const destination = await readerVerse(root, 16);
      await expect(destination).toBeVisible();
      await waitFor(() => expect(postSaveReads).toContain('JHN.3'));
      // A fresh request can start before or after the passage arrives. Its
      // response must update paint; the pre-save prefetch cannot satisfy this.
      await expect(getBackgroundColorChannels(destination)).not.toEqual([180, 255, 193, 255]);
      releaseDestinationRevalidation.resolve();
      await waitFor(() =>
        expect(getBackgroundColorChannels(destination)).toEqual([180, 255, 193, 255]),
      );
      await selectVerses(root, [16]);
      const currentActions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await waitFor(() =>
        expect(currentActions.getAllByRole('button', { name: applyHighlightName })).toHaveLength(5),
      );
      await expect(
        currentActions.getByRole('button', { name: 'Remove green highlight' }),
      ).toBeVisible();
    } finally {
      releaseNote.resolve();
      releaseChapter.resolve();
      releaseDestinationRevalidation.resolve();
    }
  }),
};

export const WritePermissionChangesWhileEditing: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [1]);
    const { overlays, composer } = await openComposer(root, 'John 1:1');
    let creates = 0;
    getWorker().use(
      http.post('*/auth/token', () => tokenResponse('profile read_notes')),
      http.post('*/v1/notes', () => {
        creates += 1;
        return HttpResponse.json({}, { status: 403 });
      }),
    );
    await fillEditor(
      composer.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add Note…' }),
      'Retained thought',
    );
    await YouVersionAPIUsers.refreshTokens();
    const failedSignIn = spyOn(YouVersionAPIUsers, 'signIn').mockRejectedValueOnce(
      new Error('OAuth unavailable'),
    );
    try {
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(failedSignIn).toHaveBeenCalledTimes(1));
      await expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull();
      await expect(creates).toBe(0);
    } finally {
      failedSignIn.mockRestore();
    }
    const editor = await overlays.findByRole('textbox', { name: 'Add Note…' });
    await expect(editor).toHaveValue('Retained thought');
    await waitFor(() => expect(root.activeElement).toBe(editor));

    const signIn = stayOnAuthorizationHandoff();
    try {
      await userEvent.click(overlays.getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull(),
      );
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      await expect(await overlays.findByRole('textbox', { name: 'Add Note…' })).toHaveValue(
        'Retained thought',
      );
      await expect(creates).toBe(0);

      await userEvent.click(overlays.getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull(),
      );
      const profile = YouVersionPlatformConfiguration.storedUserInfo;
      if (!profile?.id) throw new Error('Missing initial Reader account');
      // Sign out and back into the same account while the original page is cached.
      YouVersionAPIUsers.signOut();
      YouVersionPlatformConfiguration.saveAuthData('new-access', 'new-refresh', null, {
        userId: profile.id,
        scope: 'profile read_notes write_notes',
      });
      YouVersionPlatformConfiguration.saveUserInfo(profile);
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await waitFor(async () =>
        expect(await readerVerse(root, 1)).not.toHaveClass('yv-v-selected'),
      );
      await selectVerses(root, [2]);
      const { composer: newDraft } = await openComposer(root, 'John 1:2');
      await expect(newDraft.getByRole('textbox', { name: 'Add Note…' })).toHaveValue('');
      await expect(creates).toBe(0);
    } finally {
      signIn.mockRestore();
    }
  }),
};

function ReaderPage({ version }: { version: number }) {
  const [mountedVersion] = useState(version);
  const { auth } = useYVAuth();
  return (
    <output aria-label="Reader page" data-authenticated={!auth.isLoading && auth.isAuthenticated}>
      {mountedVersion}
    </output>
  );
}

function waitForReaderPage(container: HTMLElement, version: number) {
  return waitFor(() =>
    expect(within(container).getByLabelText('Reader page')).toHaveTextContent(
      new RegExp(`^${version}$`),
    ),
  );
}

function PendingSessionSignOut() {
  const { auth, signOut } = useYVAuth();
  return (
    <button type="button" disabled={auth.isAuthenticated || auth.isLoading} onClick={signOut}>
      Sign out the pending session
    </button>
  );
}

function ReloadableReader() {
  const [pageVersion, setPageVersion] = useState(0);
  return (
    <>
      <button type="button" onClick={() => setPageVersion((version) => version + 1)}>
        Reload Reader
      </button>
      <button
        type="button"
        onClick={() => {
          const state = localStorage.getItem('youversion-auth-state');
          if (!state) throw new Error('Reader did not start an OAuth handoff');
          stageCallback(state);
          setPageVersion((version) => version + 1);
        }}
      >
        Return from sign-in
      </button>
      <YouVersionProvider
        key={pageVersion}
        appKey={import.meta.env.STORYBOOK_YOUVERSION_APP_KEY || 'storybook-notes'}
        apiHost={import.meta.env.STORYBOOK_YOUVERSION_API_HOST}
        authRedirectUrl={location.origin}
        locale="en"
        includeAuth
      >
        <ReaderPage version={pageVersion} />
        <PendingSessionSignOut />
        <div className="yv:h-screen">
          <BibleReader.Root defaultBook="JHN" defaultChapter="1" defaultVersionId={111}>
            <BibleReader.Content />
          </BibleReader.Root>
        </div>
      </YouVersionProvider>
    </>
  );
}

function delayedRangeNote() {
  const started = deferred<void>();
  const release = deferred<void>();
  return {
    started: started.promise,
    release: release.resolve,
    handler: http.get('*/v1/notes', async () => {
      started.resolve();
      await release.promise;
      return HttpResponse.json({ data: [rangeNote] });
    }),
  };
}

async function returnToEdit(canvas: HTMLElement, page: number) {
  await userEvent.click(within(canvas).getByRole('button', { name: 'Return from sign-in' }));
  await waitForReaderPage(canvas, page);
  const root = await waitForShadowRoot(canvas);
  const overlays = await readerOverlays(root);
  const dialog = await overlays.findByRole('dialog', { name: english.notesEdit });
  return { root, overlays, dialog, edit: within(dialog) };
}

function playDelayedComposerReturn(startTyping: boolean): Play {
  return withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const { editor, overlays } = await editRangeNoteFromVerseTwo(root);
    getWorker().use(http.post('*/auth/token', () => tokenResponse('profile read_notes')));
    await YouVersionAPIUsers.refreshTokens();
    const signIn = stayOnAuthorizationHandoff();
    const reload = delayedRangeNote();
    try {
      await userEvent.click(editor.getByRole('button', { name: english.notesDelete }));
      const confirmation = await overlays.findByRole('dialog', { name: english.notesDeleteTitle });
      await expect(confirmation).toHaveAccessibleDescription(english.notesDeletePermanentMessage);
      await userEvent.click(
        within(confirmation).getByRole('button', { name: english.notesDelete }),
      );
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      getWorker().use(reload.handler);
      const { root: returned, overlays: dialogs, edit } = await returnToEdit(canvasElement, 1);
      await reload.started;
      await expect(edit.getByRole('button', { name: english.notesDelete })).toBeDisabled();
      await userEvent.click(edit.getByRole('button', { name: english.back }));
      const composer = within(await dialogs.findByRole('dialog', { name: 'John 1:2' }));
      const textbox = composer.getByRole<HTMLTextAreaElement>('textbox');
      await expect(composer.queryByRole('article')).toBeNull();
      await expect(returned.activeElement).toBe(textbox);
      if (startTyping) await fillEditor(textbox, 'A new thought');
      reload.release();
      const note = await composer.findByRole('button', { name: editRangeNoteName });
      await waitFor(() => expect(returned.activeElement).toBe(startTyping ? textbox : note));
      if (startTyping) await expect(textbox).toHaveValue('A new thought');
    } finally {
      reload.release();
      signIn.mockRestore();
    }
  });
}

export const ReturnsToComposerBeforeNotesLoad: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: { ...savedRangeNoteSession, includeAuth: false },
  render: () => <ReloadableReader />,
  play: playDelayedComposerReturn(false),
};

export const KeepsTypingWhenNotesLoad: Story = {
  ...ReturnsToComposerBeforeNotesLoad,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playDelayedComposerReturn(true),
};

export const DeleteAuthorizationKeepsEarlierDraft: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: { ...writableSession, includeAuth: false },
  render: () => <ReloadableReader />,
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const creates: NoteRequest[] = [];
    const reload = delayedRangeNote();
    let deletes = 0;
    getWorker().use(
      http.get('*/v1/notes', () => HttpResponse.json({ data: [rangeNote] })),
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const draft = await request.json();
        creates.push(draft);
        return creates.length === 1 ? HttpResponse.error() : noteResponse(draft);
      }),
      http.delete('*/v1/notes/range', () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await selectVerses(root, [1, 4]);
    const { composer, overlays } = await openComposer(root, 'John 1:1, John 1:4');
    await userEvent.click(composer.getByRole('switch'));
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await expect(await composer.findByRole('alert')).toBeVisible();
    await userEvent.click(composer.getByRole('switch'));
    await userEvent.click(composer.getByRole('button', { name: 'Cancel' }));

    getWorker().use(http.post('*/auth/token', () => tokenResponse('profile read_notes')));
    await YouVersionAPIUsers.refreshTokens();
    const { list: notesDialog } = await openVerseTwoNotes(root);
    await expect(notesDialog.queryByRole('textbox')).toBeNull();
    await userEvent.click(notesDialog.getByRole('button', { name: /^Delete\b/ }));
    const confirmationDialog = await overlays.findByRole('dialog', {
      name: english.notesDeleteTitle,
    });
    const confirm = within(confirmationDialog);
    await verifyNoteDialogName(root, confirmationDialog, english.notesDeleteTitle, true);
    await expect(confirmationDialog).toHaveAccessibleDescription(
      english.notesDeletePermanentMessage,
    );
    await waitFor(() =>
      expect(root.activeElement).toBe(confirm.getByRole('button', { name: 'Cancel' })),
    );
    const signIn = stayOnAuthorizationHandoff();
    try {
      await userEvent.click(confirm.getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      const handoff: unknown = JSON.parse(sessionStorage.getItem(pendingNoteKey) ?? 'null');
      await expect(handoff).toMatchObject({ editDraft: { original: { id: rangeNote.id } } });
      await expect(handoff).not.toHaveProperty('draft');
      const { overlays: readOnlyOverlays, edit: readOnlyEdit } = await returnToEdit(
        canvasElement,
        1,
      );
      await waitFor(() => expect(readOnlyEdit.getByRole('alert')).toBeVisible());
      await expect(readOnlyEdit.getByRole('textbox')).toHaveValue(rangeNote.content);
      await expect(deletes).toBe(0);
      const retryDelete = await readOnlyEdit.findByRole('button', { name: english.notesDelete });
      await waitFor(() => expect(retryDelete).toBeEnabled());
      await userEvent.click(retryDelete);
      const retryConfirm = within(
        await readOnlyOverlays.findByRole('dialog', { name: english.notesDeleteTitle }),
      );
      await userEvent.click(retryConfirm.getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(readOnlyOverlays.queryByRole('dialog')).toBeNull());
      getWorker().use(
        http.post('*/auth/token', () => tokenResponse('profile read_notes write_notes')),
        reload.handler,
      );
      const {
        root: remountedRoot,
        overlays: remountedOverlays,
        dialog: editDialog,
      } = await returnToEdit(canvasElement, 2);
      await expect(deletes).toBe(0);
      await reload.started;
      await waitFor(() =>
        expect(remountedRoot.activeElement).toBe(within(editDialog).getByRole('textbox')),
      );
      await userEvent.click(within(editDialog).getByRole('button', { name: english.back }));
      const returned = await remountedOverlays.findByRole('dialog', { name: 'John 1:2' });
      await expect(returned).toBe(editDialog);
      const returnedNotes = within(returned);
      await expect(returnedNotes.getByRole('status')).toBeVisible();
      await expect(returnedNotes.queryByRole('article')).toBeNull();
      await waitFor(() =>
        expect(remountedRoot.activeElement).toBe(
          returnedNotes.getByRole('button', { name: english.close }),
        ),
      );
      reload.release();
      const restoredNote = await returnedNotes.findByRole('button', { name: editRangeNoteName });
      await waitFor(() => expect(remountedRoot.activeElement).toBe(restoredNote));
      await userEvent.click(returnedNotes.getByRole('button', { name: english.close }));
      await waitFor(() => expect(remountedOverlays.queryByRole('dialog')).toBeNull());
      await selectVerses(remountedRoot, [1, 4]);
      const { composer: reopened } = await openComposer(remountedRoot, 'John 1:1, John 1:4');
      await expect(reopened.getByRole('button', { name: 'Save' })).toBeEnabled();
      await userEvent.click(reopened.getByRole('switch'));
      await userEvent.click(reopened.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(remountedOverlays.queryByRole('dialog')).toBeNull());
      await expect(creates).toHaveLength(2);
      await expect(creates[1]).toEqual(creates[0]);
    } finally {
      reload.release();
      signIn.mockRestore();
    }
  }),
};

function playFailedRefreshDraft(
  afterFailure: (result: {
    canvasElement: HTMLElement;
    root: ShadowRoot;
    overlays: ReturnType<typeof within>;
    draftText: string;
    ownerId: string;
  }) => Promise<void>,
): Play {
  return withWritableSession(async ({ canvasElement }) => {
    const page = within(canvasElement);
    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [1, 4]);
    const { overlays, composer } = await openComposer(root, 'John 1:1, John 1:4');
    const draftText = 'A draft held while the session refreshes';
    await fillEditor(
      composer.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add Note…' }),
      draftText,
    );
    getWorker().use(http.post('*/auth/token', () => tokenResponse('profile read_notes')));
    await YouVersionAPIUsers.refreshTokens();
    const signIn = stayOnAuthorizationHandoff();
    try {
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      const profile = YouVersionPlatformConfiguration.storedUserInfo;
      if (!profile?.id) throw new Error('Missing initial Reader account');
      YouVersionPlatformConfiguration.saveAuthData(
        'notes-story-token',
        'notes-story-refresh',
        new Date(0),
        {
          userId: profile.id,
          scope: 'profile read_notes',
        },
      );
      const failedGrants: string[] = [];
      getWorker().use(
        http.post('*/auth/token', async ({ request }) => {
          const parameters = new URLSearchParams(await request.text());
          failedGrants.push(parameters.get('grant_type') ?? '');
          return new HttpResponse(null, { status: 503 });
        }),
      );
      await userEvent.click(page.getByRole('button', { name: 'Reload Reader' }));
      await waitForReaderPage(canvasElement, 1);
      const remounted = await waitForShadowRoot(canvasElement);
      const returnedOverlays = await readerOverlays(remounted);
      const actions = within(
        await returnedOverlays.findByRole('dialog', { name: 'Verse actions' }),
      );
      await expect(await readerVerse(remounted, 1)).toHaveClass('yv-v-selected');
      await expect(await readerVerse(remounted, 4)).toHaveClass('yv-v-selected');
      await userEvent.click(actions.getByRole('button', { name: 'Save' }));
      await userEvent.click(await returnedOverlays.findByRole('button', { name: 'Yes Please' }));
      await waitFor(() => expect(returnedOverlays.queryByRole('dialog')).toBeNull());

      await userEvent.click(page.getByRole('button', { name: 'Return from sign-in' }));
      await waitForReaderPage(canvasElement, 2);
      const failedRoot = await waitForShadowRoot(canvasElement);
      await waitFor(() => expect(failedGrants).toEqual(['refresh_token', 'authorization_code']));
      await waitFor(async () =>
        expect(await readerVerse(failedRoot, 1)).toHaveClass('yv-v-selected'),
      );
      await expect(await readerVerse(failedRoot, 4)).toHaveClass('yv-v-selected');
      const failedOverlays = await readerOverlays(failedRoot);
      const failedActions = within(
        await failedOverlays.findByRole('dialog', { name: 'Verse actions' }),
      );
      await expect(failedActions.getByRole('button', { name: 'Save' })).toBeInTheDocument();
      await afterFailure({
        canvasElement,
        root: failedRoot,
        overlays: failedOverlays,
        draftText,
        ownerId: profile.id,
      });
    } finally {
      signIn.mockRestore();
    }
  });
}

export const RemountRecoversDraftDuringFailedRefresh: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: { ...writableSession, includeAuth: false },
  render: () => <ReloadableReader />,
  play: playFailedRefreshDraft(async ({ canvasElement, overlays, draftText }) => {
    const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
    await userEvent.click(actions.getByRole('button', { name: 'Save' }));
    await userEvent.click(await overlays.findByRole('button', { name: 'Yes Please' }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    getWorker().use(
      http.post('*/auth/token', () => tokenResponse('profile read_notes write_notes')),
    );
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Return from sign-in' }),
    );
    await waitForReaderPage(canvasElement, 3);
    const finalRoot = await waitForShadowRoot(canvasElement);
    const finalOverlays = await readerOverlays(finalRoot);
    const returned = within(
      await finalOverlays.findByRole('dialog', { name: 'John 1:1, John 1:4' }),
    );
    await expect(returned.getByRole('textbox', { name: 'Add Note…' })).toHaveValue(draftText);
  }),
};

export const ExplicitSignOutClearsTheRecoveredDraft: Story = {
  ...RemountRecoversDraftDuringFailedRefresh,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: playFailedRefreshDraft(async ({ canvasElement, root, overlays, ownerId }) => {
    const saved = deferred<NoteRequest>();
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
        const body = await request.json();
        saved.resolve(body);
        return noteResponse(body);
      }),
    );
    const signOut = within(canvasElement).getByRole('button', {
      name: 'Sign out the pending session',
    });
    await waitFor(() => expect(signOut).toBeEnabled());
    // A pointer interaction can dismiss verse actions before the host signs out.
    signOut.click();

    const frame = canvasElement.ownerDocument.createElement('iframe');
    frame.hidden = true;
    canvasElement.append(frame);
    try {
      const storage = frame.contentWindow?.localStorage;
      if (!storage) throw new Error('Same-origin account writer did not mount');
      YouVersionPlatformConfiguration.saveAuthData(
        'returning-reader-token',
        'returning-reader-refresh',
        new Date('2100-01-01'),
        { userId: ownerId, scope: 'profile read_notes write_notes' },
      );
      storage.setItem('userInfo', JSON.stringify({ id: ownerId, name: 'Reader' }));
      await waitFor(() => expect(signOut).toBeDisabled());
      for (const verseNumber of [1, 4]) {
        const verse = await readerVerse(root, verseNumber);
        if (!verse.classList.contains('yv-v-selected')) await userEvent.click(verse);
      }
      const { composer } = await openComposer(root, 'John 1:1, John 1:4');
      await expect(composer.getByRole('textbox', { name: 'Add Note…' })).toHaveValue('');
      await userEvent.click(composer.getByRole('switch'));
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await expect(await saved.promise).toEqual({
        request_id: expect.stringMatching(/^[\da-f-]{36}$/i),
        content: '',
        status: 'public',
        passage: { bible_id: 111, passage_id: 'JHN.1.1+JHN.1.4' },
      });
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    } finally {
      frame.remove();
    }
  }),
};

function stayOnAuthorizationHandoff() {
  // Simulate sign-in handing off to OAuth without replacing the Reader document.
  // The SampleApp smoke exercises the actual redirect and token exchange.
  return spyOn(YouVersionAPIUsers, 'signIn').mockImplementation(
    async (_url, _scopes, _permissions, beforeRedirect) => {
      const state = crypto.randomUUID();
      beforeRedirect?.(state);
      localStorage.setItem('youversion-auth-state', state);
      localStorage.setItem('youversion-auth-code-verifier', 'notes-story-verifier');
    },
  );
}

function ParallelReaders({
  disableAuthenticationOnReturn,
}: {
  disableAuthenticationOnReturn?: boolean;
}) {
  const [callbackCount, setCallbackCount] = useState(0);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          const state = localStorage.getItem('youversion-auth-state');
          if (!state) throw new Error('Reader did not start an OAuth handoff');
          stageCallback(state);
          setCallbackCount((count) => count + 1);
        }}
      >
        Return from sign-in
      </button>
      <YouVersionProvider
        key={callbackCount}
        appKey={import.meta.env.STORYBOOK_YOUVERSION_APP_KEY || 'storybook-notes'}
        apiHost={import.meta.env.STORYBOOK_YOUVERSION_API_HOST}
        authRedirectUrl={location.origin}
        locale="en"
        includeAuth
      >
        <ReaderPage version={callbackCount} />
        <div className="yv:grid yv:grid-cols-2 yv:h-[30rem]">
          {['First Reader', 'Second Reader'].map((label) => (
            <section key={label} aria-label={label} className="yv:min-h-0">
              <BibleReader.Root
                authenticationEnabled={!disableAuthenticationOnReturn || callbackCount === 0}
                defaultBook="JHN"
                defaultChapter="1"
                defaultVersionId={111}
              >
                <BibleReader.Content />
              </BibleReader.Root>
            </section>
          ))}
        </div>
      </YouVersionProvider>
    </>
  );
}

async function returnFromNoteAuthorization(
  canvasElement: HTMLElement,
  verifyReturn: (root: ShadowRoot) => Promise<void>,
) {
  const signIn = stayOnAuthorizationHandoff();
  try {
    const page = within(canvasElement);
    const second = await page.findByRole('region', { name: 'Second Reader' });
    const secondRoot = await waitForShadowRoot(second);
    await selectVerses(secondRoot, [1, 4]);
    const overlays = await readerOverlays(secondRoot);
    const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
    await userEvent.click(actions.getByRole('button', { name: 'Save' }));
    await userEvent.click(await overlays.findByRole('button', { name: 'Yes Please' }));
    await waitFor(() => expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull());
    await userEvent.click(page.getByRole('button', { name: 'Return from sign-in' }));

    await waitForReaderPage(canvasElement, 1);
    await verifyReturn(
      await waitForShadowRoot(page.getByRole('region', { name: 'Second Reader' })),
    );
    await expect(signIn).toHaveBeenCalledTimes(1);
  } finally {
    signIn.mockRestore();
  }
}

const notesAuthorizationReturn = { ...writableSession, includeAuth: false };

export const OAuthReturnsToTheInitiatingReader: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: notesAuthorizationReturn,
  loaders: [prepareSignedOut],
  render: () => <ParallelReaders />,
  play: withWritableSession(async ({ canvasElement }) => {
    await returnFromNoteAuthorization(canvasElement, async (returned) => {
      const returnedOverlays = await readerOverlays(returned);
      const note = await returnedOverlays.findByRole('dialog', { name: 'John 1:1, John 1:4' });
      await waitFor(() => expect(note).toBeVisible());
      const first = canvasElement.querySelector('section[aria-label="First Reader"]');
      if (!first) throw new Error('The first Reader did not remount');
      const firstRoot = await waitForShadowRoot(first);
      await expect(firstRoot.querySelector('[role="dialog"]')).toBeNull();
    });
  }),
};

export const OAuthDoesNotResumeNotesInDisabledReader: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: notesAuthorizationReturn,
  loaders: [prepareSignedOut],
  render: () => <ParallelReaders disableAuthenticationOnReturn />,
  play: withWritableSession(async ({ canvasElement }) => {
    try {
      await returnFromNoteAuthorization(canvasElement, async (root) => {
        await waitFor(() =>
          expect(within(canvasElement).getByLabelText('Reader page')).toHaveAttribute(
            'data-authenticated',
            'true',
          ),
        );
        await expect(root.querySelector('[role="dialog"]')).toBeNull();
        await expect(root.querySelector('.yv-v-selected')).toBeNull();
        // The restored account can open a new note with its existing grant.
        await selectVerses(root, [2]);
        const { overlays } = await openComposer(root, 'John 1:2');
        await expect(overlays.queryByRole('dialog', { name: 'John 1:1, John 1:4' })).toBeNull();
      });
    } finally {
      sessionStorage.removeItem(pendingNoteKey);
    }
  }),
};

export const NoBuiltInAuth: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: { includeAuth: false },
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [1]);
    const overlays = await readerOverlays(root);
    const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
    await waitFor(() => expect(actions.getByRole('button', { name: 'Copy' })).toBeVisible());
    await expect(actions.queryByRole('button', { name: 'Save' })).toBeNull();
    await expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull();
  },
};

function StoryReader(props: BibleReaderRootProps) {
  return (
    <div className="yv:h-screen">
      <BibleReader.Root defaultBook="JHN" defaultChapter="1" defaultVersionId={111} {...props}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  );
}

export const ReaderAuthenticationIsFixedAtMount: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareSignedOut],
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/bibles/111/passages/JHN.2', () =>
          HttpResponse.json({
            id: 'JHN.2',
            reference: 'John 2',
            content:
              '<div><div class="p"><span class="v" v="1">The wedding at Cana.</span></div></div>',
          }),
        ),
        ...globalHandlers,
      ],
    },
  },
  render: function ReaderAuthenticationPolicy() {
    const [authenticationEnabled, setAuthenticationEnabled] = useState<boolean>();
    const [readerKey, setReaderKey] = useState(0);
    const [copied, setCopied] = useState('');
    const [shared, setShared] = useState('');
    return (
      <>
        <button
          type="button"
          onClick={() => setAuthenticationEnabled((enabled) => enabled === false)}
        >
          Toggle Reader authentication prop
        </button>
        <button type="button" onClick={() => setReaderKey((key) => key + 1)}>
          Remount Reader
        </button>
        <output aria-label="Copied reference">{copied}</output>
        <output aria-label="Shared reference">{shared}</output>
        <StoryReader
          key={readerKey}
          authenticationEnabled={authenticationEnabled}
          onCopy={({ reference }) => setCopied(reference)}
          onShare={({ reference }) => setShared(reference)}
        />
      </>
    );
  },
  play: async ({ canvasElement }) => {
    const authorizationState = 'mount-fixed-sign-in';
    const releaseSignIn = deferred<void>();
    let signInAttempt = Promise.resolve();
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockImplementation(
      (_url, _scopes, _permissions, beforeRedirect) => {
        signInAttempt = releaseSignIn.promise.then(() => {
          if (!beforeRedirect) throw new Error('The Reader did not prepare its Note handoff');
          beforeRedirect(authorizationState);
        });
        return signInAttempt;
      },
    );
    try {
      const host = within(canvasElement);
      const toggle = await host.findByRole('button', { name: 'Toggle Reader authentication prop' });
      const remount = host.getByRole('button', { name: 'Remount Reader' });
      const enabledRoot = await waitForShadowRoot(canvasElement);
      const enabled = within(await waitForShadowContent(enabledRoot));
      await userEvent.click(await enabled.findByRole('button', { name: 'Sign in' }));
      const enabledOverlays = await readerOverlays(enabledRoot);
      const menu = await enabledOverlays.findByRole('dialog', { name: 'Sign in' });
      await waitFor(() =>
        expect(within(menu).getByRole('button', { name: 'Sign in' })).toBeVisible(),
      );
      await userEvent.keyboard('{Escape}');
      await waitFor(() =>
        expect(enabledOverlays.queryByRole('dialog', { name: 'Sign in' })).toBeNull(),
      );

      await userEvent.click(toggle);
      await expect(enabled.getByRole('button', { name: 'Sign in' })).toBeVisible();
      await selectVerses(enabledRoot, [1]);
      const enabledActions = within(
        await enabledOverlays.findByRole('dialog', { name: 'Verse actions' }),
      );
      await userEvent.click(enabledActions.getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(enabledOverlays.getByRole('button', { name: 'Yes Please' })).toBeVisible(),
      );
      await userEvent.click(enabledOverlays.getByRole('button', { name: 'Yes Please' }));
      await waitFor(() =>
        expect(enabledOverlays.queryByRole('button', { name: 'Yes Please' })).toBeNull(),
      );
      await expect(signIn).toHaveBeenCalledTimes(1);
      await expect(signIn).toHaveBeenCalledWith(
        expect.any(String),
        ['profile', 'read_notes', 'write_notes'],
        undefined,
        expect.any(Function),
      );

      await userEvent.click(remount);
      await waitFor(() => expect(enabledRoot.host.isConnected).toBe(false));
      const disabledRoot = await waitForShadowRoot(canvasElement);
      const disabled = within(await waitForShadowContent(disabledRoot));
      await expect(disabled.queryByRole('button', { name: 'Sign in' })).toBeNull();
      releaseSignIn.resolve();
      await signInAttempt;
      const handoff = sessionStorage.getItem(pendingNoteKey);
      if (!handoff) throw new Error('The enabled Reader did not save its pending Note');
      await expect(JSON.parse(handoff)).toMatchObject({
        state: authorizationState,
        draft: { selection: { versionId: 111, book: 'JHN', chapter: '1', verses: [1] } },
      });
      await userEvent.click(toggle);
      await expect(disabled.queryByRole('button', { name: 'Sign in' })).toBeNull();

      await selectVerses(disabledRoot, [1]);
      const overlays = await readerOverlays(disabledRoot);
      let actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await expect(actions.queryByRole('button', { name: 'Save' })).toBeNull();
      await expect(actions.queryByRole('group', { name: 'Highlight colors' })).toBeNull();
      await userEvent.click(actions.getByRole('button', { name: 'Copy' }));
      await expect(host.getByLabelText('Copied reference')).toHaveTextContent('John 1:1');
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await selectVerses(disabledRoot, [1]);
      actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await userEvent.click(actions.getByRole('button', { name: 'Share' }));
      await expect(host.getByLabelText('Shared reference')).toHaveTextContent('John 1:1');
      await userEvent.click(disabled.getByRole('button', { name: 'Next chapter' }));
      await expect(await disabled.findByText('The wedding at Cana.')).toBeVisible();
      await expect(signIn).toHaveBeenCalledTimes(1);

      await userEvent.click(remount);
      await waitFor(() => expect(disabledRoot.host.isConnected).toBe(false));
      const enabledAgain = within(
        await waitForShadowContent(await waitForShadowRoot(canvasElement)),
      );
      await expect(await enabledAgain.findByRole('button', { name: 'Sign in' })).toBeVisible();
    } finally {
      releaseSignIn.resolve();
      await signInAttempt.catch(() => undefined);
      sessionStorage.removeItem(pendingNoteKey);
      signIn.mockRestore();
    }
  },
};

async function verifyRejectedSave(
  composer: ReturnType<typeof within>,
  overlays: Awaited<ReturnType<typeof readerOverlays>>,
  status: 401 | 403,
) {
  getWorker().use(http.post('*/v1/notes', () => HttpResponse.json({}, { status })));
  await userEvent.type(composer.getByRole('textbox'), 'Rejected note');
  const save = composer.getByRole('button', { name: english.notesSave });
  await userEvent.click(save);
  await waitFor(() => expect(composer.getByRole('alert')).toBeVisible());
  await userEvent.click(save);
  await expect(composer.getByRole('alert')).toBeVisible();
  await expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull();
}

export const DisabledAuthenticationUsesExistingGrants: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  render: function DisabledReaderWithHostAccount() {
    const { signOut } = useYVAuth();
    return (
      <>
        <button type="button" onClick={signOut}>
          Sign out of host
        </button>
        <StoryReader authenticationEnabled={false} />
      </>
    );
  },
  play: withWritableSession(async ({ canvasElement }) => {
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);
    const createNote = spyOn(NotesClient.prototype, 'createNote');
    try {
      const root = await waitForShadowRoot(canvasElement);
      const reader = within(await waitForShadowContent(root));
      const signOut = within(canvasElement).getByRole('button', { name: 'Sign out of host' });
      await selectVerses(root, [1]);
      const overlays = await readerOverlays(root);
      const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await expect(reader.queryByTestId('user-menu-trigger')).toBeNull();
      await expect(actions.queryByRole('group', { name: 'Highlight colors' })).toBeNull();
      const saved = deferred<NoteRequest>();
      getWorker().use(
        http.post<never, NoteRequest>('*/v1/notes', async ({ request }) => {
          const body = await request.json();
          saved.resolve(body);
          return noteResponse(body);
        }),
      );
      const { composer } = await openComposer(root, 'John 1:1');
      await userEvent.type(composer.getByRole('textbox'), 'Saved note');
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await expect(await saved.promise).toMatchObject({
        content: 'Saved note',
        passage: { bible_id: 111, passage_id: 'JHN.1.1' },
      });
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());

      await selectVerses(root, [2]);
      const { composer: rejected } = await openComposer(root, 'John 1:2');
      await verifyRejectedSave(rejected, overlays, 403);
      await expect(signIn).not.toHaveBeenCalled();
      await expect(createNote).toHaveBeenCalledTimes(2);

      // The host can change the account while the Reader composer has focus.
      signOut.click();
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await selectVerses(root, [3]);
      const signedOutActions = within(
        await overlays.findByRole('dialog', { name: 'Verse actions' }),
      );
      await expect(signedOutActions.queryByRole('button', { name: 'Save' })).toBeNull();
    } finally {
      createNote.mockRestore();
      signIn.mockRestore();
    }
  }),
};

export const DisabledAuthenticationRejectsExpiredNoteCreate: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  render: () => <StoryReader authenticationEnabled={false} />,
  play: withWritableSession(async ({ canvasElement }) => {
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);
    const create = spyOn(NotesClient.prototype, 'createNote');
    try {
      const root = await waitForShadowRoot(canvasElement);
      await selectVerses(root, [1]);
      const { composer, overlays } = await openComposer(root, 'John 1:1');
      await verifyRejectedSave(composer, overlays, 401);
      await expect(create).toHaveBeenCalledTimes(1);
      await expect(signIn).not.toHaveBeenCalled();
    } finally {
      create.mockRestore();
      signIn.mockRestore();
    }
  }),
};

export const DisabledAuthenticationKeepsDeniedEditsAndDeletesInPlace: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: sessionWithNotes(singleNote, rangeNote),
  render: () => <StoryReader authenticationEnabled={false} />,
  play: withWritableSession(async ({ canvasElement }) => {
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);
    const requests: string[] = [];
    try {
      getWorker().use(
        http.delete('*/v1/notes/single', () => {
          requests.push('delete');
          return new HttpResponse(null, { status: 403 });
        }),
        http.patch('*/v1/notes/range', () => {
          requests.push('edit');
          return new HttpResponse(null, { status: 401 });
        }),
      );
      const root = await waitForShadowRoot(canvasElement);
      const { list, overlays, prompt } = await openVerseTwoDeletePrompt(root);
      const confirmation = within(prompt);
      await userEvent.click(confirmation.getByRole('button', { name: english.notesDelete }));
      await expect(await confirmation.findByRole('alert')).toBeVisible();
      await userEvent.click(confirmation.getByRole('button', { name: english.cancel }));
      await expect(list.getByText(singleNote.content)).toBeVisible();
      await userEvent.click(list.getByRole('button', { name: editRangeNoteName }));
      const edit = within(await overlays.findByRole('dialog', { name: english.notesEdit }));
      const editor = edit.getByRole<HTMLTextAreaElement>('textbox');
      await fillEditor(editor, 'Keep this edit');
      const save = edit.getByRole('button', { name: english.notesSave });
      await userEvent.click(save);
      await expect(await edit.findByRole('alert')).toBeVisible();
      await userEvent.click(save);
      await expect(editor).toHaveValue('Keep this edit');
      await expect(requests).toEqual(['delete', 'edit']);
      await expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull();
      await expect(signIn).not.toHaveBeenCalled();
    } finally {
      signIn.mockRestore();
    }
  }),
};

type HighlightRequest = { highlight: { bible_id: number; passage_id: string; color: string } };

export const HighlightPermissionCannotReopenDisabledAuthentication: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [
    async () => {
      const signedOut = await prepareSignedOut();
      setNotesScope('profile');
      YouVersionPlatformConfiguration.saveUserInfo({ id: 'notes-story-user', name: 'Reader' });
      YouVersionPlatformConfiguration.saveDataExchangeInitiator();
      const url = new URL(location.href);
      url.searchParams.set('data_exchange_status', 'granted');
      url.searchParams.set('granted_permissions', 'highlights');
      url.searchParams.set('reader_state', 'retained');
      history.replaceState(history.state, '', url);
      stashPendingHighlight({
        userId: 'notes-story-user',
        versionId: 111,
        book: 'JHN',
        chapter: '1',
        verses: [4],
        color: 'ffec5b',
        timestamp: Date.now(),
      });
      const postedHighlights: HighlightRequest['highlight'][] = [];
      getWorker().use(
        http.post<never, HighlightRequest>('*/v1/highlights', async ({ request }) => {
          const { highlight } = await request.json();
          postedHighlights.push(highlight);
          if (highlight.passage_id === 'JHN.1.2') return HttpResponse.json({}, { status: 403 });
          return HttpResponse.json(highlight, { status: 201 });
        }),
      );
      return { ...signedOut, postedHighlights };
    },
  ],
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/highlights', () =>
          HttpResponse.json({
            data: [
              { ...yellow, passage_id: 'JHN.1.3' },
              { ...green, passage_id: 'JHN.1.4' },
            ],
            next_page_token: null,
          }),
        ),
        ...writableSession.msw.handlers,
      ],
    },
  },
  render: () => <StoryReader authenticationEnabled={false} />,
  play: withWritableSession(async ({ canvasElement, loaded }) => {
    try {
      const deleted = deferred<string | null>();
      getWorker().use(
        http.delete('*/v1/highlights/JHN.1.3', ({ request }) => {
          deleted.resolve(new URL(request.url).searchParams.get('bible_id'));
          return new HttpResponse(null, { status: 204 });
        }),
      );
      const root = await waitForShadowRoot(canvasElement);
      await waitFor(() =>
        expect(YouVersionPlatformConfiguration.hasPermission('highlights')).toBe(true),
      );
      await expect(YouVersionPlatformConfiguration.dataExchangeInitiator).toBeNull();
      const params = new URL(location.href).searchParams;
      await expect(params.has('data_exchange_status')).toBe(false);
      await expect(params.has('granted_permissions')).toBe(false);
      await expect(params.get('reader_state')).toBe('retained');
      await selectVerses(root, [3]);
      const overlays = await readerOverlays(root);
      await userEvent.click(await overlays.findByRole('button', { name: removeHighlightName }));
      await expect(await deleted.promise).toBe('111');
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await selectVerses(root, [1]);
      const swatches = await overlays.findAllByRole('button', { name: applyHighlightName });
      await expect(peekPendingHighlights()).toEqual([expect.objectContaining({ verses: [4] })]);
      await expect(loaded.postedHighlights).toEqual([]);
      await userEvent.click(swatches[0]!);
      await waitFor(() =>
        expect(loaded.postedHighlights).toEqual([
          expect.objectContaining({ bible_id: 111, passage_id: 'JHN.1.1' }),
        ]),
      );
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());

      const existing = await readerVerse(root, 4);
      await waitFor(() =>
        expect(getBackgroundColorChannels(existing)).toEqual([180, 255, 193, 255]),
      );
      await selectVerses(root, [2]);
      await userEvent.click(
        (await overlays.findAllByRole('button', { name: applyHighlightName }))[0]!,
      );
      await waitFor(() =>
        expect(YouVersionPlatformConfiguration.hasPermission('highlights')).toBe(false),
      );
      await waitFor(() => expect(getBackgroundColorChannels(existing)[3]).toBe(0));
      await selectVerses(root, [2]);
      const actions = await overlays.findByRole('dialog', { name: 'Verse actions' });
      await expect(within(actions).queryByRole('group', { name: 'Highlight colors' })).toBeNull();
      await expect(
        overlays.queryByRole('button', { name: english.dataExchangeContinue }),
      ).toBeNull();
      await expect(loaded.postedHighlights).toEqual([
        expect.objectContaining({ bible_id: 111, passage_id: 'JHN.1.1' }),
        expect.objectContaining({ bible_id: 111, passage_id: 'JHN.1.2' }),
      ]);
    } finally {
      clearPendingHighlight();
    }
  }),
};

export const DisabledAuthenticationKeepsHostHighlights: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  render: function HostHighlights() {
    const [highlights, setHighlights] = useState<Highlight[]>([]);
    return (
      <StoryReader
        authenticationEnabled={false}
        highlights={highlights}
        onHighlightApply={({ passageIds, color, versionId }) =>
          setHighlights(
            passageIds.map((passage_id) => ({ passage_id, color, version_id: versionId })),
          )
        }
        onHighlightRemove={() => setHighlights([])}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const reader = within(await waitForShadowContent(root));
    await expect(reader.queryByRole('button', { name: 'Sign in' })).toBeNull();
    const verse = await readerVerse(root, 1);
    const initialColor = getBackgroundColorChannels(verse);
    await selectVerses(root, [1]);
    const overlays = await readerOverlays(root);
    await userEvent.click(
      (await overlays.findAllByRole('button', { name: applyHighlightName }))[0]!,
    );
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(getBackgroundColorChannels(verse)).toEqual([255, 236, 91, 255]));
    await selectVerses(root, [1]);
    await userEvent.click(await overlays.findByRole('button', { name: removeHighlightName }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(getBackgroundColorChannels(verse)).toEqual(initialColor));
    await selectVerses(root, [1]);
    const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
    await waitFor(() =>
      expect(actions.getAllByRole('button', { name: applyHighlightName })[0]).toBeVisible(),
    );
    await expect(actions.queryByRole('button', { name: removeHighlightName })).toBeNull();
  },
};

export const HostControlledSignIn: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: { includeAuth: false },
  render: () => (
    <YouVersionProvider
      appKey={import.meta.env.STORYBOOK_YOUVERSION_APP_KEY || 'storybook-notes'}
      apiHost={import.meta.env.STORYBOOK_YOUVERSION_API_HOST}
      authRedirectUrl={location.origin}
      userInfo={null}
      locale="en"
      includeAuth
    >
      <div className="yv:h-screen">
        <BibleReader.Root defaultBook="JHN" defaultChapter="1" defaultVersionId={111}>
          <BibleReader.Content />
        </BibleReader.Root>
      </div>
    </YouVersionProvider>
  ),
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [1]);
    const overlays = await readerOverlays(root);
    const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
    await waitFor(() => expect(actions.getByRole('button', { name: 'Copy' })).toBeVisible());
    await expect(actions.queryByRole('button', { name: 'Save' })).toBeNull();
    await expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull();
  },
};

export const HostTakesOverSignIn: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [
    async () => {
      YouVersionPlatformConfiguration.clearAuthTokens();
      return {};
    },
  ],
  render: function HostSignInReader() {
    const [hostOwnsSignIn, setHostOwnsSignIn] = useState(false);
    const [hostSignInRequested, setHostSignInRequested] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setHostOwnsSignIn(true)}>
          Use host sign-in
        </button>
        {hostSignInRequested && <p role="status">Host sign-in requested</p>}
        <div className="yv:h-screen">
          <BibleReader.Root
            defaultBook="JHN"
            defaultChapter="1"
            defaultVersionId={111}
            onSignInPress={hostOwnsSignIn ? () => setHostSignInRequested(true) : undefined}
          >
            <BibleReader.Content />
            <BibleReader.Toolbar />
          </BibleReader.Root>
        </div>
      </>
    );
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);
    try {
      const root = await waitForShadowRoot(canvasElement);
      const toolbar = await waitFor(() => {
        const button = root.querySelector('button[aria-label="Sign In" i]');
        if (!button) throw new Error('Reader sign-in control is missing');
        return button;
      });
      await expect(toolbar.querySelector('img')).not.toBeInTheDocument();
      await userEvent.click(toolbar);
      const overlays = await readerOverlays(root);
      await userEvent.click(await overlays.findByRole('button', { name: /sign in/i }));
      await expect(signIn).toHaveBeenCalledTimes(1);
      await expect(signIn).toHaveBeenNthCalledWith(
        1,
        expect.any(String),
        ['profile', 'read_notes', 'write_notes'],
        undefined,
      );

      const takeOver = await page.findByRole('button', { name: 'Use host sign-in' });
      await selectVerses(root, [1, 4]);
      const initialActions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await userEvent.click(initialActions.getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(overlays.getByRole('button', { name: 'Yes Please' })).toBeVisible(),
      );

      // A host can take ownership regardless of the open Reader modal.
      takeOver.click();
      await waitFor(() =>
        expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull(),
      );
      const restoredActions = within(
        await overlays.findByRole('dialog', { name: 'Verse actions' }),
      );
      await waitFor(() =>
        expect(restoredActions.getByRole('button', { name: 'Copy' })).toBeVisible(),
      );
      await expect(restoredActions.queryByRole('button', { name: 'Save' })).toBeNull();
      await expect(await readerVerse(root, 1)).toHaveClass('yv-v-selected');
      await expect(await readerVerse(root, 4)).toHaveClass('yv-v-selected');
      await userEvent.click(toolbar);
      await userEvent.click(await overlays.findByRole('button', { name: /sign in/i }));
      await expect(page.getByRole('status')).toHaveTextContent('Host sign-in requested');
      await expect(signIn).toHaveBeenCalledTimes(1);
    } finally {
      signIn.mockRestore();
    }
  },
};

export const SharedCopyAndDiscard: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: { ...writableSession, locale: 'es' },
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await selectVerses(root, [1]);
    const overlays = await readerOverlays(root);
    const actions = within(await overlays.findByRole('dialog', { name: 'Acciones del versículo' }));
    await waitFor(() => expect(actions.getByRole('button', { name: 'Copiar' })).toBeVisible());
    await userEvent.click(actions.getByRole('button', { name: spanish.notesSave }));
    const composer = within(await overlays.findByRole('dialog', { name: 'John 1:1' }));
    await fillEditor(
      composer.getByRole<HTMLTextAreaElement>('textbox', { name: spanish.notesPlaceholder }),
      'A saved thought',
    );
    await userEvent.click(composer.getByRole('button', { name: spanish.cancel }));
    const confirmation = within(
      await overlays.findByRole('dialog', { name: spanish.notesDiscardTitle }),
    );
    await userEvent.click(confirmation.getByRole('button', { name: spanish.notesDiscard }));
    await waitFor(() => expect(overlays.queryByRole('dialog', { name: 'John 1:1' })).toBeNull());
    const reopened = within(
      await overlays.findByRole('dialog', { name: 'Acciones del versículo' }),
    );
    await userEvent.click(reopened.getByRole('button', { name: spanish.notesSave }));
    await expect(
      await overlays.findByRole('textbox', { name: spanish.notesPlaceholder }),
    ).toHaveValue('');
  }),
};
