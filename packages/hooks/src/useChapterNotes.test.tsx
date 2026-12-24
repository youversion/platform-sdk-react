import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import {
  HighlightsClient,
  SearchClient,
  NotesClient,
  YouVersionPlatformConfiguration as config,
  YouVersionUserInfo,
  type Collection,
  type Note,
} from '@youversion/platform-core';
import type { ReactNode } from 'react';
import { expect, it, onTestFinished, vi } from 'vitest';
import { YouVersionAuthContext, YouVersionContext } from './context';
import type { YouVersionContextData } from './context/YouVersionContext';
import { chapterNotesKey } from './internal/chapterNotesCache';
import { queryClientDefaultOptions, TestQueryClientProvider } from './test-utils';
import { useChapterNotes } from './useChapterNotes';
import { useCreateNote } from './useCreateNote';
import { useUpdateNote } from './useUpdateNote';
import { useDeleteNote } from './useDeleteNote';
import { useHighlights } from './useHighlights';
import { useUnifiedSearch } from './useUnifiedSearch';

function notesSession() {
  config.saveUserInfo({ id: 'notes-reader' });
  config.saveAuthData('notes-token', 'notes-refresh', new Date('2100-01-01'), {
    userId: 'notes-reader',
    scope: 'profile read_notes write_notes',
  });
  const client = new QueryClient({ defaultOptions: queryClientDefaultOptions });
  const context: Pick<YouVersionContextData, 'additionalHeaders' | 'apiHost'> = {
    additionalHeaders: { 'Accept-Language': 'en' },
  };
  const auth = {
    userInfo: new YouVersionUserInfo({ id: 'notes-reader' }),
    setUserInfo: vi.fn(),
    isLoading: false,
    error: null,
    accountRevision: 0,
  };
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <YouVersionContext.Provider value={{ appKey: 'provider-app', ...context }}>
        <YouVersionAuthContext.Provider value={auth}>
          <TestQueryClientProvider client={client}>{children}</TestQueryClientProvider>
        </YouVersionAuthContext.Provider>
      </YouVersionContext.Provider>
    );
  }
  onTestFinished(() => {
    client.clear();
    vi.restoreAllMocks();
    config.clearAuthTokens();
  });
  return { client, context, Wrapper };
}

const privatePage: Collection<Note> = {
  data: [{ id: 'private-note', content: 'Private note text', status: 'private' }],
  next_page_token: null,
};

// Browser journeys cover complete pagination; retain the empty-string terminator edge here.
it('stops after an empty-string page token', async () => {
  const { Wrapper } = notesSession();
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockResolvedValue({ ...privatePage, next_page_token: '' });
  const { result } = renderHook(() => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }), {
    wrapper: Wrapper,
  });
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  expect(read).toHaveBeenCalledTimes(1);
});

it('rejects repeated page tokens without publishing a partial snapshot', async () => {
  const { Wrapper } = notesSession();
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockResolvedValue({ ...privatePage, next_page_token: 'repeat' });
  const { result } = renderHook(() => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }), {
    wrapper: Wrapper,
  });
  await waitFor(() => expect(result.current.error?.message).toBe('Repeated Notes page token'));
  expect(result.current.notes).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
});

it('reports background loading only to callers that request it and keeps their cached notes', async () => {
  const { Wrapper } = notesSession();
  const refresh = Promise.withResolvers<Collection<Note>>();
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockResolvedValueOnce(privatePage)
    .mockReturnValueOnce(refresh.promise);
  const chapter = { version_id: 111, passage_id: 'JHN.1' };
  const { result } = renderHook(
    () => ({
      standard: useChapterNotes(chapter),
      reader: useChapterNotes(chapter, { loadingDuringRefresh: true }),
    }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(result.current.reader.notes).toEqual(privatePage.data));
  act(() => result.current.reader.refetch());
  await waitFor(() => expect(result.current.reader.loading).toBe(true));
  expect(result.current.standard.loading).toBe(false);
  expect(result.current.reader.notes).toEqual(privatePage.data);
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => refresh.resolve({ data: [], next_page_token: null }));
  await waitFor(() => expect(result.current.reader.loading).toBe(false));
  expect(result.current.reader.notes).toEqual([]);
  expect(result.current.standard.notes).toEqual([]);
});

it.each(['create', 'update', 'delete'] as const)(
  're-reads Notes and highlights after %s without publishing write responses',
  async (operation) => {
    const { client, Wrapper } = notesSession();
    const initial = Promise.withResolvers<Collection<Note>>();
    const refreshed = Promise.withResolvers<Collection<Note>>();
    const postResult = { ...privatePage.data[0]!, id: 'post-only' };
    const read = vi
      .spyOn(NotesClient.prototype, 'getNotes')
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(refreshed.promise);
    const highlights = vi
      .spyOn(HighlightsClient.prototype, 'getHighlights')
      .mockResolvedValue({ data: [], next_page_token: null });
    vi.spyOn(NotesClient.prototype, 'createNote').mockResolvedValue(postResult);
    vi.spyOn(NotesClient.prototype, 'updateNote').mockResolvedValue(postResult);
    vi.spyOn(NotesClient.prototype, 'deleteNote').mockResolvedValue(undefined);
    const { result } = renderHook(
      () => ({
        chapter: useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
        highlights: useHighlights({ version_id: 111, passage_id: 'JHN.1' }),
        create: useCreateNote(),
        update: useUpdateNote(),
        delete: useDeleteNote(),
      }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(result.current.highlights.highlights).toEqual({ data: [], next_page_token: null }),
    );
    await act(async () => {
      if (operation === 'create')
        await result.current.create(
          { request_id: 'save', content: 'Saved', status: 'private' },
          'notes-token',
        );
      else if (operation === 'update')
        await result.current.update('private-note', { content: 'Saved' }, 'notes-token');
      else await result.current.delete('private-note', 'notes-token');
    });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(highlights).toHaveBeenCalledTimes(2));
    expect(result.current.chapter.notes).toBeNull();
    await act(async () =>
      initial.resolve({
        data: [{ ...postResult, id: 'stale-get-only' }],
        next_page_token: null,
      }),
    );
    expect(result.current.chapter.notes).toBeNull();
    await act(async () => refreshed.resolve(privatePage));
    await waitFor(() => expect(result.current.chapter.notes).toEqual(privatePage.data));
    expect(client.isFetching()).toBe(0);
  },
);

it('refreshes Notes after a PATCH 404 but leaves the cache alone after a version lookup 404', async () => {
  const { Wrapper } = notesSession();
  const read = vi.spyOn(NotesClient.prototype, 'getNotes').mockResolvedValue(privatePage);
  const missingVersion = Object.assign(new Error('Bible version missing'), {
    status: 404,
    method: 'GET',
  });
  const missingNote = Object.assign(new Error('Note missing'), { status: 404, method: 'PATCH' });
  vi.spyOn(NotesClient.prototype, 'updateNote')
    .mockRejectedValueOnce(missingVersion)
    .mockRejectedValueOnce(missingNote);
  const { result } = renderHook(
    () => ({
      chapter: useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
      update: useUpdateNote(),
    }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(result.current.chapter.notes).toEqual(privatePage.data));

  await act(async () => {
    await expect(
      result.current.update(
        'private-note',
        { passage: { version_id: 112, passage_id: 'JHN.1.1' } },
        'notes-token',
      ),
    ).rejects.toBe(missingVersion);
  });
  expect(read).toHaveBeenCalledTimes(1);

  await act(async () => {
    await expect(
      result.current.update('private-note', { content: 'Edited' }, 'notes-token'),
    ).rejects.toBe(missingNote);
  });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
});

it('accepts an initial DELETE 404 only with the matching write token', async () => {
  const { Wrapper } = notesSession();
  const missing = Object.assign(new Error('Note missing'), { status: 404 });
  const deletion = vi.spyOn(NotesClient.prototype, 'deleteNote').mockRejectedValue(missing);
  const { result } = renderHook(() => useDeleteNote(), { wrapper: Wrapper });

  await expect(result.current('private-note', 'notes-token')).resolves.toBeUndefined();
  expect(deletion).toHaveBeenCalledExactlyOnceWith('private-note', 'notes-token');

  await expect(result.current('private-note', 'other-token')).rejects.toBe(missing);
  expect(deletion).toHaveBeenLastCalledWith('private-note', 'other-token');
});

it('refreshes notes and highlights when a DELETE retry returns 404 after a lost response', async () => {
  const { Wrapper } = notesSession();
  let exists = true;
  const lostResponse = new Error('DELETE response lost');
  const missing = Object.assign(new Error('Note missing'), { status: 404 });
  const deletion = vi.spyOn(NotesClient.prototype, 'deleteNote').mockImplementation(async () => {
    if (!exists) throw missing;
    exists = false;
    throw lostResponse;
  });
  const readNotes = vi.spyOn(NotesClient.prototype, 'getNotes').mockImplementation(async () => ({
    data: exists ? privatePage.data : [],
    next_page_token: null,
  }));
  const readHighlights = vi.spyOn(HighlightsClient.prototype, 'getHighlights').mockResolvedValue({
    data: [],
    next_page_token: null,
  });
  const { result } = renderHook(
    () => ({
      notes: useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
      highlights: useHighlights({ version_id: 111, passage_id: 'JHN.1' }),
      delete: useDeleteNote(),
    }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(result.current.notes.notes).toEqual(privatePage.data));
  await waitFor(() => expect(result.current.highlights.highlights).not.toBeNull());

  await act(async () => {
    await expect(result.current.delete('private-note', 'notes-token')).rejects.toBe(lostResponse);
  });
  expect(result.current.notes.notes).toEqual(privatePage.data);
  expect(readNotes).toHaveBeenCalledTimes(1);
  expect(readHighlights).toHaveBeenCalledTimes(1);

  await act(async () => {
    await expect(result.current.delete('private-note', 'notes-token')).resolves.toBeUndefined();
  });
  await waitFor(() => expect(result.current.notes.notes).toEqual([]));
  await waitFor(() => expect(readHighlights).toHaveBeenCalledTimes(2));
  expect(readNotes).toHaveBeenCalledTimes(2);
  expect(deletion).toHaveBeenCalledTimes(2);

  const forbidden = Object.assign(new Error('Notes access denied'), { status: 403 });
  deletion.mockRejectedValueOnce(forbidden);
  await act(async () => {
    await expect(result.current.delete('private-note', 'notes-token')).rejects.toBe(forbidden);
  });
  expect(readNotes).toHaveBeenCalledTimes(2);
  expect(readHighlights).toHaveBeenCalledTimes(2);
});

it.each([401, 403])('discards a %s snapshot until an explicit fresh read', async (status) => {
  const { client, Wrapper } = notesSession();
  const denied = Object.assign(new Error('Denied'), { status });
  const pending = Promise.withResolvers<Collection<Note>>();
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockResolvedValueOnce(privatePage)
    .mockRejectedValueOnce(denied)
    .mockReturnValue(pending.promise);
  const { result, rerender } = renderHook(
    () => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.notes).toBeNull());
  expect(
    client
      .getQueryCache()
      .getAll()
      .every(({ state }) => state.data === undefined),
  ).toBe(true);
  expect(result.current.error).toBe(denied);
  rerender();
  expect(read).toHaveBeenCalledTimes(2);
  act(() => result.current.refetch());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  await act(async () => pending.resolve({ data: [], next_page_token: null }));
  await waitFor(() => expect(result.current.notes).toEqual([]));
});

it('finishes an authorized read through token renewal without starting another read', async () => {
  const { Wrapper } = notesSession();
  const pending = Promise.withResolvers<Collection<Note>>();
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(privatePage);
  const { result } = renderHook(() => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }), {
    wrapper: Wrapper,
  });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  await act(async () => {
    config.saveAuthData('renewed-token', 'renewed-refresh', new Date('2100-01-01'), {
      userId: 'notes-reader',
      scope: 'profile read_notes write_notes',
    });
    pending.resolve({ data: [], next_page_token: 'second' });
  });
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  expect(result.current.error).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenLastCalledWith(
    { version_id: 111, passage_id: 'JHN.1', page_token: 'second' },
    'renewed-token',
  );
});

it('refreshes the captured provider prefix and re-reads other locales on their next mount', async () => {
  const { client, context, Wrapper } = notesSession();
  const write = Promise.withResolvers<Note>();
  let saved = false;
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockImplementation(async () => (saved ? privatePage : { data: [], next_page_token: null }));
  vi.spyOn(NotesClient.prototype, 'createNote').mockReturnValue(write.promise);
  const { result, rerender } = renderHook(
    () => ({
      chapter: useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
      create: useCreateNote(),
    }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(result.current.chapter.notes).toEqual([]));
  const english = client.getQueryCache().getAll()[0]!;
  expect(english.state.isInvalidated).toBe(false);
  let pending: Promise<Note>;
  act(() => {
    pending = result.current.create(
      { request_id: 'locale', status: 'private', content: 'Saved' },
      'notes-token',
    );
  });
  context.additionalHeaders = { 'Accept-Language': 'es' };
  rerender();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current.chapter.notes).toEqual([]));
  await act(async () => {
    saved = true;
    write.resolve(privatePage.data[0]!);
    await pending;
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(english.state.isInvalidated).toBe(true);
  context.additionalHeaders = { 'Accept-Language': 'en' };
  rerender();
  await waitFor(() => expect(result.current.chapter.notes).toEqual(privatePage.data));
  expect(read).toHaveBeenCalledTimes(3);
});

it('revokes Notes with different key-base lengths while keeping Unified Search data', async () => {
  const { client, Wrapper } = notesSession();
  vi.spyOn(SearchClient.prototype, 'searchUnified').mockResolvedValue({
    topics: [{ id: null, text: 'Search result', subtopics: [] }],
    verses: [],
    images: [],
    didYouMean: [],
    searchInsteadFor: null,
  });
  const { result } = renderHook(
    () => useUnifiedSearch({ query: 'chapterNotes', versionId: 111, languageRanges: ['en'] }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(result.current.data?.topics[0]?.text).toBe('Search result'));
  const query = client.getQueryCache().getAll()[0]!;
  const notesKeys = [[], ['app', 'host', 'installation', 'headers', 'filters', 'extra']].map(
    (base) => [...chapterNotesKey(base, 'notes-reader'), 0, 111, 'JHN.1'],
  );
  for (const key of notesKeys) client.setQueryData(key, privatePage.data);
  act(() => {
    config.saveAuthData('notes-token', 'notes-refresh', new Date('2100-01-01'), {
      userId: 'notes-reader',
      scope: 'profile',
    });
  });
  for (const key of notesKeys) expect(client.getQueryData(key)).toBeUndefined();
  expect(client.getQueryCache().getAll()).toContain(query);
  expect(result.current.data?.topics[0]?.text).toBe('Search result');
});

it.each(['scope loss', 'storage clear'])('clears Notes after queued %s', async (change) => {
  const { client, Wrapper } = notesSession();
  const old = Promise.withResolvers<Collection<Note>>();
  const fresh = Promise.withResolvers<Collection<Note>>();
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockResolvedValueOnce(privatePage)
    .mockReturnValueOnce(old.promise)
    .mockReturnValue(fresh.promise);
  const { result } = renderHook(() => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }), {
    wrapper: Wrapper,
  });
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  act(() => result.current.refetch());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  const key = 'youversion-auth-scope';
  const before = localStorage.getItem(key)!;
  const removed = JSON.stringify({ ...JSON.parse(before), scope: 'profile' });
  const restored = before;
  act(() => {
    const events =
      change === 'storage clear'
        ? [{ key: null }]
        : [
            { key, oldValue: before, newValue: removed },
            { key, oldValue: removed, newValue: restored },
          ];
    for (const event of events) {
      window.dispatchEvent(new StorageEvent('storage', { ...event, storageArea: localStorage }));
    }
  });
  await waitFor(() => expect(result.current.notes).toBeNull());
  await act(async () => old.resolve(privatePage));
  expect(result.current.notes).toBeNull();
  expect(
    client
      .getQueryCache()
      .getAll()
      .every(({ state }) => state.data === undefined),
  ).toBe(true);
  const current = [{ ...privatePage.data[0]!, id: 'fresh-only' }];
  await act(async () => fresh.resolve({ data: current, next_page_token: null }));
  await waitFor(() => expect(result.current.notes).toEqual(current));
});

it('discards private Notes without refetching when a denial cannot be persisted', async () => {
  const { Wrapper } = notesSession();
  const read = vi.spyOn(NotesClient.prototype, 'getNotes').mockResolvedValue(privatePage);
  const { result } = renderHook(() => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }), {
    wrapper: Wrapper,
  });
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  act(() => {
    window.dispatchEvent(
      new CustomEvent('youversion:auth-session-changed', {
        detail: { notesAccessLostFor: 'notes-reader', notesRevocationFailed: true },
      }),
    );
  });
  await waitFor(() => expect(result.current.notes).toBeNull());
  expect(read).toHaveBeenCalledTimes(1);
});
