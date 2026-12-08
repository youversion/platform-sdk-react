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
import { queryClientDefaultOptions, TestQueryClientProvider } from './test-utils';
import { useChapterNotes } from './useChapterNotes';
import { useCreateNote } from './useCreateNote';
import { useUpdateNote } from './useUpdateNote';
import { useDeleteNote } from './internal/useDeleteNote';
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

// Browser journeys cover settled reads. These cases cover paging and writes
// that overlap a first read, which their mocked response timing cannot expose.
it.each(['', null])(
  'collects complete pages and stops at an empty final token (%s)',
  async (end) => {
    const { Wrapper } = notesSession();
    const read = vi
      .spyOn(NotesClient.prototype, 'getNotes')
      .mockResolvedValueOnce({ ...privatePage, next_page_token: 'empty' })
      .mockResolvedValueOnce({ data: [], next_page_token: 'last' })
      .mockResolvedValueOnce({
        data: [...privatePage.data, { ...privatePage.data[0]!, id: 'older' }],
        next_page_token: end,
      });
    const { result } = renderHook(() => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }), {
      wrapper: Wrapper,
    });
    await waitFor(() =>
      expect(result.current.notes?.map(({ id }) => id)).toEqual(['private-note', 'older']),
    );
    expect(read).toHaveBeenCalledTimes(3);
  },
);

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

it('discards a denied snapshot and recovers from a fresh authoritative read', async () => {
  const { client, Wrapper } = notesSession();
  const denied = Object.assign(new Error('Denied'), { status: 403 });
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
  expect(read.mock.calls.length).toBeGreaterThanOrEqual(3);
});

it('finishes an authorized read through token renewal without starting another read', async () => {
  const { Wrapper } = notesSession();
  const pending = Promise.withResolvers<Collection<Note>>();
  const read = vi.spyOn(NotesClient.prototype, 'getNotes').mockReturnValue(pending.promise);
  const { result } = renderHook(() => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }), {
    wrapper: Wrapper,
  });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  await act(async () => {
    config.saveAuthData('renewed-token', 'renewed-refresh', new Date('2100-01-01'), {
      userId: 'notes-reader',
      authorizationId: config.getOAuthAuthorizationId('notes-reader') ?? undefined,
      scope: 'profile read_notes write_notes',
    });
    pending.resolve(privatePage);
  });
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  expect(result.current.error).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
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

it('keeps Unified Search data when a Notes grant is revoked, including the literal chapterNotes', async () => {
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
  act(() => {
    config.saveAuthData('notes-token', 'notes-refresh', new Date('2100-01-01'), {
      userId: 'notes-reader',
      scope: 'profile',
    });
  });
  expect(client.getQueryCache().getAll()).toContain(query);
  expect(result.current.data?.topics[0]?.text).toBe('Search result');
});

it('discards pending and cached Notes when queued events reveal a removed and restored grant', async () => {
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
  const restored = JSON.stringify({ ...JSON.parse(before), authorizationId: 'regranted' });
  act(() => {
    localStorage.setItem(key, restored);
    for (const [oldValue, newValue] of [
      [before, removed],
      [removed, restored],
    ]) {
      window.dispatchEvent(
        new StorageEvent('storage', { key, oldValue, newValue, storageArea: localStorage }),
      );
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
        detail: { notesAccessLostFor: 'notes-reader', notesAccessDenied: true },
      }),
    );
  });
  await waitFor(() => expect(result.current.notes).toBeNull());
  expect(read).toHaveBeenCalledTimes(1);
});
