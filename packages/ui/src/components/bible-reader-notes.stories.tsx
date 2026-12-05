import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  DataExchangeClient,
  YouVersionAPIUsers,
  YouVersionPlatformConfiguration,
  type CreateNote,
  type Highlight,
} from '@youversion/platform-core';
import { useYVAuth } from '@youversion/platform-react-hooks';
import { http, HttpResponse } from 'msw';
import { getWorker } from 'msw-storybook-addon';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { expect, spyOn, userEvent, waitFor, within } from 'storybook/test';
import * as z from 'zod/mini';
import spanish from '@/i18n/locales/es.json';
import { globalHandlers } from '@/test/mocks/handlers';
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
  waitForShadowContent,
  waitForShadowRoot,
} from '@/test/storybook-dom';
import { BibleReader, type BibleReaderRootProps } from './bible-reader';
import { BibleReaderNavigation } from './bible-reader-navigation';
import { YouVersionProvider } from './YouVersionProvider';

const meta: Meta = {
  title: 'Components/BibleReader/Notes',
  // In the shared Firefox process, the Reader's network calls can bypass MSW
  // after switching preview files. The existing runner isolates tagged files.
  tags: ['shadow-fresh-process'],
  parameters: { layout: 'fullscreen' },
  render: () => (
    <div className="yv:h-screen">
      <BibleReader.Root defaultBook="JHN" defaultChapter="1" defaultVersionId={111}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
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
  return {};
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
      ...globalHandlers,
    ],
  },
};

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
  await userEvent.click(actions.getByRole('button', { name: 'Save' }));
  const composer = await overlays.findByRole('dialog', { name: reference });
  await waitFor(() => expect(composer).toBeVisible());
  await waitFor(() => expect(overlays.queryByRole('dialog', { name: 'Verse actions' })).toBeNull());
  return { overlays, composer: within(composer) };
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
      actions.getAllByRole('button', { name: /^(Add \w+|Apply) highlight$/ })[0],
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
    await expect(composer.getByRole('textbox', { name: 'Add Note…' })).toHaveValue('');
    await expect(composer.getByRole('switch', { name: 'Visibility' })).not.toBeChecked();
    await expect(composer.getByRole('switch')).toHaveAccessibleDescription('Private');
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await expect(await saved.promise).toEqual({
      authorization: 'Bearer notes-story-token',
      body: {
        request_id: expect.stringMatching(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i),
        content: '',
        status: 'private',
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
      actions.getAllByRole('button', { name: /^(Add \w+|Apply) highlight$/ })[0],
      'rgba(255, 255, 255, 0.2)',
    );
    const { overlays, composer } = await openComposer(root, 'John 1:2');
    const editor = composer.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add Note…' });
    await waitFor(() => expect(root.activeElement).toBe(editor));
    const colors = within(composer.getByRole('group', { name: 'Highlight colors' }));
    const palette = ['yellow', 'green', 'blue', 'orange', 'pink', 'purple'];
    await expect(
      colors.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual(palette.map((color) => `Add ${color} highlight`));
    const selected = colors.getByRole('button', { name: 'Add orange highlight' });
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
      await expect(root.activeElement).toBe(composer.getByRole('switch'));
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
    privacy.focus();
    const toggledWithEnter = await verifyNativeBrowserKey('{Enter}', async () => {
      await expect(privacy).toBeChecked();
    });
    if (!toggledWithEnter) await userEvent.click(privacy);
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
    ).toEqual(
      palette.map((color) => `${color === 'orange' ? 'Remove' : 'Add'} ${color} highlight`),
    );

    await userEvent.click(composer.getByRole('switch'));
    for (const status of [400, 422, 413]) {
      const rejectedText = `Rejected thought ${status}`;
      await fillEditor(editor, rejectedText);
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await expect(await composer.findByRole('alert')).toBeVisible();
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

const yellow = { bible_id: 111, passage_id: 'JHN.1.1', color: 'ffec5b' };
const green = { ...yellow, color: 'b4ffc1' };
const highlightPage = (highlight: typeof yellow) =>
  HttpResponse.json({ data: [highlight], next_page_token: null });

export const RefreshHighlights: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/highlights', () => highlightPage(yellow)),
        ...writableSession.msw.handlers,
      ],
    },
  },
  play: withWritableSession(async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const verse = await readerVerse(root, 1);
    const paint = () => getBackgroundColorChannels(verse);
    const oldColor = [255, 236, 91, 255];
    await waitFor(() => expect(paint()).toEqual(oldColor));

    const reads = [
      new HttpResponse(null, { status: 503 }),
      highlightPage(yellow),
      highlightPage(green),
    ].map((response) => ({
      response,
      release: deferred<void>(),
      request: deferred<URL>(),
      finished: deferred<void>(),
    }));
    const queued = reads.slice();
    const awaitingFetch = reads.slice();
    const browserFetch = globalThis.fetch.bind(globalThis);
    const observedFetch = spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      const read = url.pathname === '/v1/highlights' ? awaitingFetch.shift() : undefined;
      const response = await browserFetch(input, init);
      if (read) {
        await response.clone().arrayBuffer();
        read.finished.resolve();
      }
      return response;
    });
    getWorker().use(
      http.post<never, NoteRequest>('*/v1/notes', async ({ request }) =>
        noteResponse(await request.json()),
      ),
      http.get('*/v1/highlights', async ({ request }) => {
        const read = queued.shift();
        if (!read) return highlightPage(green);
        read.request.resolve(new URL(request.url));
        await read.release.promise;
        return read.response;
      }),
    );

    try {
      for (const [index, read] of reads.entries()) {
        await selectVerses(root, [2]);
        const { overlays, composer } = await openComposer(root, 'John 1:2');
        await userEvent.click(composer.getByRole('button', { name: 'Save' }));
        const scope = (await read.request.promise).searchParams;
        await expect(scope.get('bible_id')).toBe('111');
        await expect(scope.get('passage_id')).toBe('JHN.1');
        await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
        await expect(paint()).toEqual(oldColor);
        read.release.resolve();
        await read.finished.promise;
        if (index < reads.length - 1) {
          // The response body has reached fetch. Let the Reader publish the
          // resulting query state before reading the painted verse.
          await new Promise<void>((resolve) => setTimeout(() => setTimeout(resolve, 0), 0));
          await expect(paint()).toEqual(oldColor);
        }
      }
      await waitFor(() => expect(paint()).toEqual([180, 255, 193, 255]));
    } finally {
      observedFetch.mockRestore();
    }
  }),
};

const storyNavigation = z.instanceof(BibleReaderNavigation);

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
      const [color] = actions.getAllByRole('button', { name: /^(Add \w+|Apply) highlight$/ });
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

export const CancelRetainsDraftAcrossNavigation: Story = {
  ...RefreshDisplayedChapterAfterNavigation,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  play: withWritableSession(async ({ canvasElement, loaded }) => {
    const attempts: NoteRequest[] = [];
    type Update = Pick<NoteRequest, 'status' | 'color'> & { content?: string };
    const updates: Update[] = [];
    let stored: NoteRequest | undefined;
    getWorker().use(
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
    await userEvent.click(composer.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(composer.getByRole('alert')).toBeVisible());

    navigation.request({ versionId: 111, passageId: 'JHN.3' });
    await waitFor(() => expect(renderedPassage()).toHaveTextContent('Nicodemus'));
    await userEvent.click(composer.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await expect(renderedPassage()).toHaveTextContent('Nicodemus');

    navigation.request({ versionId: 111, passageId: 'JHN.1' });
    await waitFor(() => expect(renderedPassage()).toHaveTextContent('The Word Became Flesh'));
    await selectVerses(root, [1, 4]);
    const { composer: reopened } = await openComposer(root, 'John 1:1, John 1:4');
    const editor = reopened.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add Note…' });
    await expect(editor).toHaveValue('');
    await userEvent.click(reopened.getByRole('switch'));
    await fillEditor(editor, 'Rejected text update');
    await userEvent.click(reopened.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(reopened.getByRole('alert')).toBeVisible());
    const rejected = { content: 'Rejected text update', status: 'public', color: null };
    await expect(updates).toEqual([rejected]);

    await fillEditor(editor, '');
    await userEvent.click(reopened.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updates).toEqual([rejected, { status: 'public', color: null }]));
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    const request = {
      request_id: expect.stringMatching(/^[\da-f-]{36}$/i),
      passage: { bible_id: 111, passage_id: 'JHN.1.1+JHN.1.4' },
      content: '',
      status: 'private',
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
          if (destinationReads > 1) await releaseDestinationRevalidation.promise;
          return highlightPage({ ...green, passage_id: 'JHN.3.16' });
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
      await expect(postSaveReads).toEqual(['JHN.1']);
      await userEvent.click(retained);
      const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await waitFor(() => expect(actions.getByRole('button', { name: 'Copy' })).toBeVisible());
      await expect(actions.getByRole('button', { name: 'Share' })).toBeVisible();
      await expect(actions.queryByRole('button', { name: 'Save' })).toBeNull();
      await expect(
        actions.queryByRole('button', { name: /^(Remove \w+|Clear) highlight$/ }),
      ).toBeNull();
      await expect(
        actions.queryAllByRole('button', { name: /^(Add \w+|Apply) highlight$/ }),
      ).toHaveLength(0);
      await expect(getBackgroundColorChannels(retained)).toEqual([180, 255, 193, 255]);
      releaseChapter.resolve();
      await waitFor(() =>
        expect(root.querySelector('[data-slot="yv-bible-renderer"]')).toHaveTextContent(
          'Nicodemus',
        ),
      );
      const destination = await readerVerse(root, 16);
      await expect(destination).toBeVisible();
      await waitFor(() =>
        expect(getBackgroundColorChannels(destination)).toEqual([180, 255, 193, 255]),
      );
      await waitFor(() => expect(postSaveReads).toEqual(['JHN.1', 'JHN.3']));
      await selectVerses(root, [16]);
      const currentActions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await waitFor(() =>
        expect(
          currentActions.getAllByRole('button', { name: /^(Add \w+|Apply) highlight$/ }),
        ).toHaveLength(6),
      );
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
  return <output aria-label="Reader page">{mountedVersion}</output>;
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
    await userEvent.click(signOut);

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
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await expect(await saved.promise).toEqual({
        request_id: expect.stringMatching(/^[\da-f-]{36}$/i),
        content: '',
        status: 'private',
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

async function returnFromNoteAuthorization(canvasElement: HTMLElement) {
  const signIn = stayOnAuthorizationHandoff();
  try {
    const page = within(canvasElement);
    const second = page.getByRole('region', { name: 'Second Reader' });
    const secondRoot = await waitForShadowRoot(second);
    await selectVerses(secondRoot, [1, 4]);
    const overlays = await readerOverlays(secondRoot);
    const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
    await userEvent.click(actions.getByRole('button', { name: 'Save' }));
    await userEvent.click(await overlays.findByRole('button', { name: 'Yes Please' }));
    await waitFor(() => expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull());
    await userEvent.click(page.getByRole('button', { name: 'Return from sign-in' }));

    await waitForReaderPage(canvasElement, 1);
    return await waitForShadowRoot(page.getByRole('region', { name: 'Second Reader' }));
  } finally {
    signIn.mockRestore();
  }
}

export const OAuthReturnsToTheInitiatingReader: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  parameters: { ...writableSession, includeAuth: false },
  loaders: [
    async () => {
      YouVersionPlatformConfiguration.clearAuthTokens();
      return { originalNotesCallbackUrl: location.href };
    },
  ],
  render: () => <ParallelReaders />,
  play: withWritableSession(async ({ canvasElement }) => {
    const returned = await returnFromNoteAuthorization(canvasElement);
    const returnedOverlays = await readerOverlays(returned);
    const note = await returnedOverlays.findByRole('dialog', { name: 'John 1:1, John 1:4' });
    await waitFor(() => expect(note).toBeVisible());
    const first = canvasElement.querySelector('section[aria-label="First Reader"]');
    if (!first) throw new Error('The first Reader did not remount');
    const firstRoot = await waitForShadowRoot(first);
    await expect(firstRoot.querySelector('[role="dialog"]')).toBeNull();
  }),
};

export const OAuthDoesNotResumeNotesInDisabledReader: Story = {
  ...OAuthReturnsToTheInitiatingReader,
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  render: () => <ParallelReaders disableAuthenticationOnReturn />,
  play: withWritableSession(async ({ canvasElement }) => {
    try {
      const root = await returnFromNoteAuthorization(canvasElement);
      // The restored account can open a new note with its existing grant.
      await selectVerses(root, [2]);
      const overlays = await readerOverlays(root);
      const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await userEvent.click(await actions.findByRole('button', { name: 'Save' }));
      const note = await overlays.findByRole('dialog', { name: 'John 1:2' });
      await waitFor(() => expect(note).toBeVisible());
      await expect(overlays.queryByRole('dialog', { name: 'John 1:1, John 1:4' })).toBeNull();
    } finally {
      sessionStorage.removeItem('youversion-platform:pending-note');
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

function AuthOptionReader(props: BibleReaderRootProps) {
  return (
    <div className="yv:h-screen">
      <BibleReader.Root defaultBook="JHN" defaultChapter="1" defaultVersionId={111} {...props}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  );
}

function ToggleReaderAuthentication({ initiallyEnabled }: { initiallyEnabled?: boolean }) {
  const [authenticationEnabled, setAuthenticationEnabled] = useState(initiallyEnabled);
  const [copied, setCopied] = useState('');
  const [shared, setShared] = useState('');
  return (
    <>
      <button
        type="button"
        onClick={() => setAuthenticationEnabled((enabled) => enabled === false)}
      >
        Toggle Reader authentication
      </button>
      <output aria-label="Copied reference">{copied}</output>
      <output aria-label="Shared reference">{shared}</output>
      <AuthOptionReader
        authenticationEnabled={authenticationEnabled}
        onCopy={({ reference }) => setCopied(reference)}
        onShare={({ reference }) => setShared(reference)}
      />
    </>
  );
}

export const ReaderAuthenticationCanBeDisabled: Story = {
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
  render: () => <ToggleReaderAuthentication />,
  play: async ({ canvasElement }) => {
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);
    try {
      const root = await waitForShadowRoot(canvasElement);
      const reader = within(await waitForShadowContent(root));
      const toggle = within(canvasElement).getByRole('button', {
        name: 'Toggle Reader authentication',
      });
      await userEvent.click(await reader.findByRole('button', { name: 'Sign in' }));
      const overlays = await readerOverlays(root);
      const menu = await overlays.findByRole('dialog', { name: 'Sign in' });
      await expect(within(menu).getByRole('button', { name: 'Sign in' })).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(overlays.queryByRole('dialog', { name: 'Sign in' })).toBeNull());

      await selectVerses(root, [1]);
      let actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await userEvent.click(actions.getByRole('button', { name: 'Save' }));
      const confirm = await overlays.findByRole('button', { name: 'Yes Please' });
      await waitFor(() => expect(confirm).toBeVisible());

      // A host state transition can occur while the Reader's modal traps focus.
      flushSync(() => toggle.click());
      await expect(confirm.isConnected).toBe(false);
      await expect(reader.queryByRole('button', { name: 'Sign in' })).toBeNull();
      // Re-select when the dismissed modal closes the verse-actions popover.
      const verse = await readerVerse(root, 1);
      if (!verse.classList.contains('yv-v-selected')) await userEvent.click(verse);
      actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await expect(actions.queryByRole('button', { name: 'Save' })).toBeNull();
      await expect(actions.queryByRole('group', { name: 'Highlight colors' })).toBeNull();
      const host = within(canvasElement);
      await userEvent.click(actions.getByRole('button', { name: 'Copy' }));
      await expect(host.getByLabelText('Copied reference')).toHaveTextContent('John 1:1');
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
      await selectVerses(root, [1]);
      actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
      await userEvent.click(actions.getByRole('button', { name: 'Share' }));
      await expect(host.getByLabelText('Shared reference')).toHaveTextContent('John 1:1');
      await userEvent.click(reader.getByRole('button', { name: 'Next chapter' }));
      await expect(await reader.findByText('The wedding at Cana.')).toBeVisible();

      await userEvent.click(toggle);
      await expect(await reader.findByRole('button', { name: 'Sign in' })).toBeVisible();
      await expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull();
      await expect(signIn).not.toHaveBeenCalled();

      const signInStarted = deferred<void>();
      const releaseSignIn = deferred<void>();
      const redirectAllowed = deferred<boolean>();
      signIn.mockImplementationOnce(async (_url, _scopes, _permissions, beforeRedirect) => {
        signInStarted.resolve();
        await releaseSignIn.promise;
        try {
          beforeRedirect?.('mock-authorization-state');
          redirectAllowed.resolve(true);
        } catch (error) {
          redirectAllowed.resolve(false);
          throw error;
        }
      });
      try {
        await userEvent.click(reader.getByRole('button', { name: 'Sign in' }));
        const reopenedMenu = await overlays.findByRole('dialog', { name: 'Sign in' });
        await userEvent.click(within(reopenedMenu).getByRole('button', { name: 'Sign in' }));
        await signInStarted.promise;
        toggle.click();
        await waitFor(() => expect(reader.queryByRole('button', { name: 'Sign in' })).toBeNull());
        releaseSignIn.resolve();
        await expect(await redirectAllowed.promise).toBe(false);
      } finally {
        releaseSignIn.resolve();
      }
    } finally {
      signIn.mockRestore();
    }
  },
};

export const DisabledAuthenticationUsesExistingGrants: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareCallback],
  parameters: writableSession,
  render: () => <AuthOptionReader authenticationEnabled={false} />,
  play: withWritableSession(async ({ canvasElement }) => {
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);
    try {
      const root = await waitForShadowRoot(canvasElement);
      const reader = within(await waitForShadowContent(root));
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
      await userEvent.click(composer.getByRole('button', { name: 'Save' }));
      await expect(await saved.promise).toMatchObject({
        passage: { bible_id: 111, passage_id: 'JHN.1.1' },
      });
      await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());

      await selectVerses(root, [2]);
      const { composer: rejected } = await openComposer(root, 'John 1:2');
      let deniedWrites = 0;
      getWorker().use(
        http.post('*/v1/notes', () => {
          deniedWrites += 1;
          return HttpResponse.json({}, { status: 403 });
        }),
      );
      await userEvent.click(rejected.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(rejected.getByRole('alert')).toBeVisible());
      await userEvent.click(rejected.getByRole('button', { name: 'Save' }));
      await expect(rejected.getByRole('alert')).toBeVisible();
      await expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull();
      await expect(signIn).not.toHaveBeenCalled();
      await expect(deniedWrites).toBe(1);
    } finally {
      signIn.mockRestore();
    }
  }),
};

export const DefaultReaderSignInSurvivesUnmount: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [prepareSignedOut],
  render: function RemovableReader() {
    const [showReader, setShowReader] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setShowReader(false)}>
          Hide Reader
        </button>
        {showReader && <AuthOptionReader />}
      </>
    );
  },
  play: async ({ canvasElement }) => {
    const release = deferred<void>();
    const redirect = deferred<boolean>();
    const signIn = spyOn(YouVersionAPIUsers, 'signIn').mockImplementation(
      async (_url, _scopes, _permissions, beforeRedirect) => {
        await release.promise;
        try {
          beforeRedirect?.('mock-authorization-state');
          redirect.resolve(true);
        } catch (error) {
          redirect.resolve(false);
          throw error;
        }
      },
    );
    try {
      const hideReader = within(canvasElement).getByRole('button', { name: 'Hide Reader' });
      const root = await waitForShadowRoot(canvasElement);
      const reader = within(await waitForShadowContent(root));
      await userEvent.click(await reader.findByRole('button', { name: 'Sign in' }));
      const overlays = await readerOverlays(root);
      await userEvent.click(await overlays.findByRole('button', { name: 'Sign in' }));
      await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
      hideReader.click();
      await waitFor(() => expect(root.host.isConnected).toBe(false));
      release.resolve();
      await expect(await redirect.promise).toBe(true);
    } finally {
      release.resolve();
      signIn.mockRestore();
    }
  },
};

export const HighlightPermissionCannotReopenDisabledAuthentication: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  loaders: [
    async () => {
      YouVersionPlatformConfiguration.clearAuthTokens();
      const originalNotesCallbackUrl = location.href;
      YouVersionPlatformConfiguration.saveAuthData(
        'notes-story-token',
        'notes-story-refresh',
        new Date(Date.now() + 3_600_000),
        { userId: 'notes-story-user', scope: 'profile' },
      );
      YouVersionPlatformConfiguration.saveUserInfo({ id: 'notes-story-user', name: 'Reader' });
      YouVersionPlatformConfiguration.saveDataExchangeInitiator();
      const url = new URL(location.href);
      url.searchParams.set('data_exchange_status', 'granted');
      url.searchParams.set('granted_permissions', 'highlights');
      url.searchParams.set('reader_state', 'retained');
      history.replaceState(history.state, '', url);
      stashPendingHighlight({
        versionId: 111,
        book: 'JHN',
        chapter: '1',
        verses: [4],
        color: 'ffec5b',
        timestamp: Date.now(),
      });
      return { originalNotesCallbackUrl };
    },
  ],
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/highlights', () => highlightPage({ ...yellow, passage_id: 'JHN.1.3' })),
        ...writableSession.msw.handlers,
      ],
    },
  },
  render: () => <ToggleReaderAuthentication initiallyEnabled={false} />,
  play: withWritableSession(async ({ canvasElement }) => {
    type HighlightRequest = { highlight: { bible_id: number; passage_id: string; color: string } };
    const created = deferred<HighlightRequest['highlight']>();
    const deleted = deferred<string | null>();
    getWorker().use(
      http.delete('*/v1/highlights/JHN.1.3', ({ request }) => {
        deleted.resolve(new URL(request.url).searchParams.get('bible_id'));
        return new HttpResponse(null, { status: 204 });
      }),
      http.post<never, HighlightRequest>('*/v1/highlights', async ({ request }) => {
        const { highlight } = await request.json();
        created.resolve(highlight);
        return HttpResponse.json(highlight, { status: 201 });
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
    await userEvent.click(
      await overlays.findByRole('button', { name: /^(Remove \w+|Clear) highlight$/ }),
    );
    await expect(await deleted.promise).toBe('111');
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await selectVerses(root, [1]);
    const applyColor = /^(Add \w+|Apply) highlight$/;
    const swatches = await overlays.findAllByRole('button', { name: applyColor });
    await expect(peekPendingHighlights()).toEqual([expect.objectContaining({ verses: [4] })]);
    clearPendingHighlight();
    await userEvent.click(swatches[0]!);
    const result = await created.promise;
    await expect(result).toMatchObject({ bible_id: 111, passage_id: 'JHN.1.1' });
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());

    getWorker().use(http.post('*/v1/highlights', () => HttpResponse.json({}, { status: 403 })));
    await selectVerses(root, [2]);
    await userEvent.click((await overlays.findAllByRole('button', { name: applyColor }))[0]!);
    await waitFor(() =>
      expect(YouVersionPlatformConfiguration.hasPermission('highlights')).toBe(false),
    );
    await selectVerses(root, [2]);
    const actions = await overlays.findByRole('dialog', { name: 'Verse actions' });
    await expect(within(actions).queryByRole('group', { name: 'Highlight colors' })).toBeNull();
    await expect(overlays.queryByRole('button', { name: 'Continue' })).toBeNull();

    const token = deferred<string>();
    const updateToken = spyOn(DataExchangeClient.prototype, 'updateToken').mockReturnValue(
      token.promise,
    );
    const toggle = within(canvasElement).getByRole('button', {
      name: 'Toggle Reader authentication',
    });
    try {
      // Host state changes independently of where the Reader has moved focus.
      toggle.click();
      await userEvent.click((await overlays.findAllByRole('button', { name: applyColor }))[0]!);
      await userEvent.click(await overlays.findByRole('button', { name: 'Continue' }));
      await waitFor(() => expect(updateToken).toHaveBeenCalledWith(['highlights']));
      const originalLocation = location.href;
      toggle.click();
      await waitFor(() => expect(peekPendingHighlights()).toEqual([]));
      token.resolve('mock-consent-token');
      // The hook registered its await before the test joined the mint promise.
      await token.promise;
      await expect(YouVersionPlatformConfiguration.dataExchangeInitiator).toBeNull();
      await expect(location.href).toBe(originalLocation);
      await waitFor(() => expect(overlays.queryByRole('button', { name: 'Continue' })).toBeNull());
    } finally {
      token.resolve('mock-consent-token');
      updateToken.mockRestore();
    }
  }),
};

export const DisabledAuthenticationKeepsHostHighlights: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  render: function HostHighlights() {
    const [signInRequested, setSignInRequested] = useState(false);
    const [highlights, setHighlights] = useState<Highlight[]>([]);
    return (
      <>
        {signInRequested && <output>Host sign-in requested</output>}
        <AuthOptionReader
          authenticationEnabled={false}
          highlights={highlights}
          onSignInPress={() => setSignInRequested(true)}
          onHighlightApply={({ passageIds, color, versionId }) =>
            setHighlights(
              passageIds.map((passage_id) => ({ passage_id, color, version_id: versionId })),
            )
          }
          onHighlightRemove={() => setHighlights([])}
        />
      </>
    );
  },
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const reader = within(await waitForShadowContent(root));
    await expect(reader.queryByRole('button', { name: 'Sign in' })).toBeNull();
    await selectVerses(root, [1]);
    const overlays = await readerOverlays(root);
    await userEvent.click(
      (await overlays.findAllByRole('button', { name: /^(Add \w+|Apply) highlight$/ }))[0]!,
    );
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await selectVerses(root, [1]);
    await userEvent.click(
      await overlays.findByRole('button', { name: /^(Remove \w+|Clear) highlight$/ }),
    );
    await waitFor(() => expect(overlays.queryByRole('dialog')).toBeNull());
    await selectVerses(root, [1]);
    const actions = within(await overlays.findByRole('dialog', { name: 'Verse actions' }));
    await expect(
      actions.getAllByRole('button', { name: /^(Add \w+|Apply) highlight$/ }),
    ).toHaveLength(6);
    await expect(
      actions.queryByRole('button', { name: /^(Remove \w+|Clear) highlight$/ }),
    ).toBeNull();
    await expect(within(canvasElement).queryByRole('status')).toBeNull();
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
        expect.any(Function),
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
    await userEvent.click(composer.getByRole('button', { name: 'Cancelar' }));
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
