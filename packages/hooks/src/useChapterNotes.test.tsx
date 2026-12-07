import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import {
  HighlightsClient,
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
import { useDeleteNote } from './useDeleteNote';
import { useHighlights } from './useHighlights';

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

it('clears a sibling response that has resolved just before the Notes denial', async () => {
  const { client, Wrapper } = notesSession();
  const sibling = Promise.withResolvers<Collection<Note>>();
  const denied = Promise.withResolvers<Collection<Note>>();
  const denial = Object.assign(new Error('Notes access denied'), { status: 403 });
  vi.spyOn(NotesClient, 'isListAccessDenied').mockImplementation((error) => error === denial);
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockImplementation((options) =>
      options?.passage_id === 'JHN.1' ? sibling.promise : denied.promise,
    );
  const { result } = renderHook(
    () => ({
      sibling: useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
      denied: useChapterNotes({ version_id: 111, passage_id: 'JHN.2' }),
    }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  const outcomes = client
    .getQueryCache()
    .getAll()
    .flatMap((entry) => (entry.promise ? [entry.promise] : []));
  await act(async () => {
    sibling.resolve(privatePage);
    await Promise.resolve();
    await Promise.resolve();
    denied.reject(denial);
    await Promise.allSettled(outcomes);
  });
  await waitFor(() => expect(result.current.denied.error).toBe(denial));
  expect(result.current.sibling.notes).toEqual([]);
  expect(result.current.denied.notes).toBeNull();
});

it('keeps cached Notes isolated by effective app and installation header overrides', async () => {
  const { context, Wrapper } = notesSession();
  const firstReturn = Promise.withResolvers<Collection<Note>>();
  const secondReturn = Promise.withResolvers<Collection<Note>>();
  const appDenied = Object.assign(new Error('Other app denied'), { status: 401 });
  const installationDenied = Object.assign(new Error('Other installation denied'), { status: 403 });
  vi.spyOn(NotesClient, 'isListAccessDenied').mockImplementation(
    (error) => error === appDenied || error === installationDenied,
  );
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockResolvedValueOnce(privatePage)
    .mockRejectedValueOnce(appDenied)
    .mockReturnValueOnce(firstReturn.promise)
    .mockRejectedValueOnce(installationDenied)
    .mockReturnValueOnce(secondReturn.promise);
  context.additionalHeaders = {
    'Accept-Language': 'en',
    'X-YVP-App-Key': 'app-a',
    'X-YVP-Installation-Id': 'installation-a',
  };
  const original = context.additionalHeaders;
  const { result, rerender } = renderHook(
    () => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  context.additionalHeaders = { ...original, 'X-YVP-App-Key': 'app-b' };
  rerender();
  await waitFor(() => expect(result.current.error).toBe(appDenied));
  context.additionalHeaders = original;
  rerender();
  expect(result.current.notes).toEqual(privatePage.data);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  context.additionalHeaders = { ...original, 'X-YVP-Installation-Id': 'installation-b' };
  rerender();
  await waitFor(() => expect(result.current.error).toBe(installationDenied));
  context.additionalHeaders = original;
  rerender();
  expect(result.current.notes).toEqual(privatePage.data);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(5));
});

it.each(['before', 'after'] as const)(
  'clears cached Notes when a same-session refresh replaces the request %s its denial',
  async (replacementTiming) => {
    const { Wrapper } = notesSession();
    const denied = Promise.withResolvers<Collection<Note>>();
    const restarted = Promise.withResolvers<Collection<Note>>();
    const denial = Object.assign(new Error('Notes access denied'), { status: 403 });
    const unavailable = Object.assign(new Error('Notes unavailable'), { status: 503 });
    vi.spyOn(NotesClient, 'isListAccessDenied').mockImplementation((error) => error === denial);
    const read = vi
      .spyOn(NotesClient.prototype, 'getNotes')
      .mockResolvedValueOnce(privatePage)
      .mockReturnValueOnce(denied.promise)
      .mockReturnValueOnce(restarted.promise);
    const { result } = renderHook(() => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
    act(() => result.current.refetch());
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    if (replacementTiming === 'before') {
      act(() => result.current.refetch());
      await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    }
    await act(async () => {
      denied.reject(denial);
      await Promise.resolve();
      if (replacementTiming === 'after') result.current.refetch();
      restarted.reject(unavailable);
    });
    // Pre-denial replacements are canceled; a later refetch is a new recovery read.
    await waitFor(() =>
      expect(result.current.error).toBe(replacementTiming === 'before' ? null : unavailable),
    );
    expect(read).toHaveBeenCalledTimes(3);
    expect(result.current.notes).toEqual([]);
  },
);

it('discards a pre-denial replacement response and recovers with a new read', async () => {
  const { client, Wrapper } = notesSession();
  const denied = Promise.withResolvers<Collection<Note>>();
  const replacement = Promise.withResolvers<Collection<Note>>();
  const recovery = Promise.withResolvers<Collection<Note>>();
  const denial = Object.assign(new Error('Notes access denied'), { status: 403 });
  vi.spyOn(NotesClient, 'isListAccessDenied').mockImplementation((error) => error === denial);
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockResolvedValueOnce(privatePage)
    .mockReturnValueOnce(denied.promise)
    .mockReturnValueOnce(replacement.promise)
    .mockReturnValueOnce(recovery.promise);
  const { result, rerender } = renderHook(
    () => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  act(() => result.current.refetch());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  act(() => result.current.refetch());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  const replacementSettled = Promise.allSettled(
    client
      .getQueryCache()
      .getAll()
      .flatMap((entry) => (entry.promise ? [entry.promise] : [])),
  );
  await act(async () => denied.reject(denial));
  await waitFor(() => expect(result.current.notes).toEqual([]));
  await act(async () => {
    replacement.resolve(privatePage);
    await replacementSettled;
  });
  rerender();
  expect(result.current.notes).toEqual([]);

  act(() => result.current.refetch());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(4));
  expect(result.current.notes).toEqual([]);
  await act(async () => recovery.resolve(privatePage));
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
});

it.each(['cached', 'evicted'] as const)(
  'keeps restored Notes when an earlier revoked read denies the reused token (%s query)',
  async (originState) => {
    const { client, Wrapper } = notesSession();
    if (originState === 'evicted') client.setQueryDefaults([], { gcTime: 0 });
    let passage = 'JHN.1';
    const oldRead = Promise.withResolvers<Collection<Note>>();
    const denial = Object.assign(new Error('Old Notes access denied'), { status: 403 });
    const restoredPage: Collection<Note> = {
      data: [{ id: 'restored-note', content: 'Newly restored Notes', status: 'private' }],
      next_page_token: null,
    };
    vi.spyOn(NotesClient, 'isListAccessDenied').mockImplementation((error) => error === denial);
    const read = vi
      .spyOn(NotesClient.prototype, 'getNotes')
      .mockResolvedValue(privatePage)
      .mockResolvedValueOnce(privatePage)
      .mockReturnValueOnce(oldRead.promise);
    const { result, rerender } = renderHook(
      () => useChapterNotes({ version_id: 111, passage_id: passage }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
    act(() => result.current.refetch());
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    if (originState === 'evicted') {
      passage = 'JHN.2';
      rerender();
      await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(1));
    }
    act(() => {
      config.saveAuthData('notes-token', 'notes-refresh', new Date('2100-01-01'), {
        userId: 'notes-reader',
        scope: 'profile',
      });
    });
    await waitFor(() => expect(result.current.notes).toBeNull());
    read.mockResolvedValueOnce(restoredPage);
    act(() => {
      config.saveAuthData('notes-token', 'notes-refresh', new Date('2100-01-01'), {
        userId: 'notes-reader',
        scope: 'profile read_notes',
      });
    });
    await waitFor(() => expect(result.current.notes).toEqual(restoredPage.data));
    await act(async () => oldRead.reject(denial));
    rerender();
    expect(read).toHaveBeenCalledTimes(originState === 'evicted' ? 4 : 3);
    expect(result.current.notes).toEqual(restoredPage.data);
    expect(result.current.error).toBeNull();
  },
);

it('clears equivalent server partitions after denial while preserving a distinct server', async () => {
  const { context, Wrapper } = notesSession();
  const homeReturn = Promise.withResolvers<Collection<Note>>();
  const otherReturn = Promise.withResolvers<Collection<Note>>();
  const otherPage: Collection<Note> = {
    data: [{ id: 'other-server-note', content: 'Another server', status: 'private' }],
    next_page_token: null,
  };
  const denial = Object.assign(new Error('Notes access denied'), { status: 403 });
  const unavailable = Object.assign(new Error('Notes unavailable'), { status: 503 });
  vi.spyOn(NotesClient, 'isListAccessDenied').mockImplementation((error) => error === denial);
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockResolvedValueOnce(otherPage)
    .mockResolvedValueOnce(privatePage)
    .mockRejectedValueOnce(denial)
    .mockReturnValueOnce(homeReturn.promise)
    .mockReturnValueOnce(otherReturn.promise);
  context.apiHost = 'other-api.example.test';
  const { result, rerender } = renderHook(
    () => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
    { wrapper: Wrapper },
  );
  await waitFor(() => expect(result.current.notes).toEqual(otherPage.data));
  context.apiHost = 'api.example.test';
  rerender();
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  context.apiHost = 'API.EXAMPLE.TEST:443';
  rerender();
  await waitFor(() => expect(result.current.error).toBe(denial));
  context.apiHost = 'api.example.test';
  rerender();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(4));
  expect(result.current.notes).toEqual([]);
  await act(async () => homeReturn.reject(unavailable));
  await waitFor(() => expect(result.current.error).toBe(unavailable));
  expect(result.current.notes).toEqual([]);

  context.apiHost = 'other-api.example.test';
  rerender();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(5));
  expect(result.current.notes).toEqual(otherPage.data);
  await act(async () => otherReturn.resolve(otherPage));
});

// Existing Reader journeys keep language/filter settings fixed during writes.
// Exercise the hooks' shared invalidation when those cache partitions change.
it.each(['create', 'update', 'delete'] as const)(
  'refreshes current Notes and highlights when %s finishes after language and filter changes',
  async (operation) => {
    const { client, context, Wrapper } = notesSession();
    const pending = Promise.withResolvers<void>();
    let saved = false;
    const write = async () => {
      await pending.promise;
      saved = true;
      return privatePage.data[0]!;
    };
    vi.spyOn(NotesClient.prototype, 'createNote').mockImplementation(write);
    vi.spyOn(NotesClient.prototype, 'updateNote').mockImplementation(write);
    vi.spyOn(NotesClient.prototype, 'deleteNote').mockImplementation(async () => {
      await write();
    });
    const readNotes = vi
      .spyOn(NotesClient.prototype, 'getNotes')
      .mockImplementation(async () => (saved ? privatePage : { data: [], next_page_token: null }));
    const readHighlights = vi.spyOn(HighlightsClient.prototype, 'getHighlights').mockResolvedValue({
      data: [],
      next_page_token: null,
    });
    onTestFinished(() => {
      config.permittedVersionIds = undefined;
    });
    let displayed = { version_id: 111, passage_id: 'JHN.1' };
    const { result, rerender } = renderHook(
      () => ({
        notes: useChapterNotes(displayed),
        highlights: useHighlights(displayed),
        create: useCreateNote(),
        update: useUpdateNote(),
        delete: useDeleteNote(),
      }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.notes.notes).toEqual([]));
    await waitFor(() => expect(result.current.highlights.highlights).not.toBeNull());
    let mutation: Promise<unknown>;
    act(() => {
      mutation =
        operation === 'create'
          ? result.current.create(
              { request_id: 'refresh-test', status: 'private', content: 'Test' },
              'notes-token',
            )
          : operation === 'update'
            ? result.current.update('private-note', { content: 'Test' }, 'notes-token')
            : result.current.delete('private-note', 'notes-token');
    });
    context.additionalHeaders = { 'Accept-Language': 'es' };
    rerender();
    await waitFor(() => expect(readNotes).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.notes.notes).toEqual([]));
    config.permittedVersionIds = [1];
    displayed = { version_id: 1, passage_id: 'JHN.3' };
    rerender();
    await waitFor(() => expect(readNotes).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(result.current.notes.notes).toEqual([]));
    await waitFor(() => expect(readHighlights).toHaveBeenCalledTimes(3));

    // Inactive caches for another identity must not be invalidated by this write.
    const currentKey = client
      .getQueryCache()
      .getAll()
      .find(
        (query) => query.queryKey[3] === '[["Accept-Language","es"]]' && query.queryKey[4] !== null,
      )!.queryKey;
    const isolatedKeys = [
      currentKey.map((value, index) => (index === 0 ? 'other-app' : value)),
      currentKey.map((value, index) => (index === 1 ? 'other.example.com' : value)),
      currentKey.map((value, index) => (index === 2 ? 'other-installation' : value)),
      currentKey.map((value, index) => (index === 3 ? '[["X-YVP-App-Key","other-app"]]' : value)),
      currentKey.map((value, index) =>
        index === 3 ? '[["X-YVP-Installation-Id","other-installation"]]' : value,
      ),
      currentKey.map((value, index) => (index === 6 ? 'other-account' : value)),
    ];
    for (const key of isolatedKeys) client.setQueryData(key, []);
    await act(async () => {
      pending.resolve();
      await mutation;
    });
    await waitFor(() =>
      expect(result.current.notes.notes).toEqual(operation === 'create' ? [] : privatePage.data),
    );
    await waitFor(() => expect(readHighlights).toHaveBeenCalledTimes(4));
    expect(readHighlights).toHaveBeenLastCalledWith(displayed);
    for (const key of isolatedKeys) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    // Previously visited language/filter partitions are stale for the next visit.
    expect(
      client
        .getQueryCache()
        .getAll()
        .filter((query) => query.queryKey[3] === '[["Accept-Language","en"]]')
        .every((query) => query.state.isInvalidated),
    ).toBe(true);
  },
);

// Browser journeys start with settled reads; cover a save during the initial request here.
it.each(['success', 'failure'] as const)(
  'keeps two saves through initial paged read %s and accepts the next complete snapshot',
  async (outcome) => {
    const { client, Wrapper } = notesSession();
    const pending = Promise.withResolvers<Collection<Note>>();
    const created: Note = {
      id: 'new-note',
      content: 'Just saved',
      status: 'private',
      passage: { version_id: 111, passage_id: 'JHN.1.1+JHN.1.4' },
    };
    const second = { ...created, id: 'second-note', content: 'Saved again' };
    const olderPage: Collection<Note> = {
      data: [{ ...privatePage.data[0]!, id: 'older-note' }],
      next_page_token: null,
    };
    const empty = { data: [], next_page_token: null };
    let initialPageSent = false;
    const read = vi
      .spyOn(NotesClient.prototype, 'getNotes')
      .mockImplementation(async ({ passage_id, page_token } = {}) => {
        if (page_token === 'older-page') return pending.promise;
        if (passage_id === 'JHN.1' && !initialPageSent) {
          initialPageSent = true;
          return { ...privatePage, next_page_token: 'older-page' };
        }
        return empty;
      });
    vi.spyOn(NotesClient.prototype, 'createNote')
      .mockResolvedValueOnce(created)
      .mockResolvedValueOnce(second);
    const { result } = renderHook(
      () => ({
        chapter: useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
        sibling: useChapterNotes({ version_id: 111, passage_id: 'JHN.2' }),
        create: useCreateNote(),
      }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    await act(async () => {
      await result.current.create(
        {
          request_id: 'cache-create',
          content: created.content,
          status: 'private',
          passage: created.passage,
        },
        'notes-token',
      );
    });
    await waitFor(() => expect(result.current.chapter.notes).toEqual([created]));
    await act(async () => {
      await result.current.create(
        {
          request_id: 'second-create',
          content: second.content,
          status: 'private',
          passage: second.passage,
        },
        'notes-token',
      );
    });
    await waitFor(() => expect(result.current.chapter.notes).toEqual([second, created]));
    expect(result.current.sibling.notes).toEqual([]);
    expect(read).toHaveBeenCalledTimes(3);
    // An older in-flight response must not undo the confirmed save.
    await act(async () => {
      if (outcome === 'failure') pending.reject(new Error('initial read failed'));
      else pending.resolve(olderPage);
    });
    const expected =
      outcome === 'failure'
        ? [second, created]
        : [...privatePage.data, ...olderPage.data, second, created];
    await waitFor(() => expect(result.current.chapter.notes).toEqual(expected));
    read.mockRejectedValueOnce(Object.assign(new Error('offline'), { status: 503 }));
    act(() => result.current.chapter.refetch());
    await waitFor(() => expect(result.current.chapter.error?.message).toBe('offline'));
    expect(result.current.chapter.notes).toEqual(expected);
    // A later successful read is authoritative, including deletion elsewhere.
    act(() => result.current.chapter.refetch());
    await waitFor(() => expect(result.current.chapter.notes).toEqual([]));
    expect(client.isFetching()).toBe(0);
  },
);

// Browser delete journeys do not simulate a committed DELETE whose response and confirmation GET are both lost.
it('confirms a missing note on retry after losing the DELETE response and its confirmation read', async () => {
  const { Wrapper } = notesSession();
  let exists = true;
  const lostResponse = new Error('DELETE response lost');
  const lostRead = new Error('Confirmation read lost');
  const missing = Object.assign(new Error('Note missing'), { status: 404 });
  const deletion = vi.spyOn(NotesClient.prototype, 'deleteNote').mockImplementation(async () => {
    if (!exists) throw missing;
    exists = false;
    throw lostResponse;
  });
  const confirmation = vi
    .spyOn(NotesClient.prototype, 'getNote')
    .mockRejectedValueOnce(lostRead)
    .mockRejectedValue(missing);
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
  expect(confirmation).toHaveBeenCalledExactlyOnceWith('private-note', 'notes-token');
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
  expect(confirmation).toHaveBeenCalledTimes(2);
  expect(confirmation).toHaveBeenLastCalledWith('private-note', 'notes-token');

  // A DELETE 404 alone is not confirmation if the exact-note read still finds it.
  confirmation.mockResolvedValueOnce(privatePage.data[0]!);
  await act(async () => {
    await expect(result.current.delete('private-note', 'notes-token')).rejects.toBe(missing);
  });
  expect(readNotes).toHaveBeenCalledTimes(2);
  expect(readHighlights).toHaveBeenCalledTimes(2);

  const forbidden = Object.assign(new Error('Notes access denied'), { status: 403 });
  deletion.mockRejectedValueOnce(forbidden);
  await act(async () => {
    await expect(result.current.delete('private-note', 'notes-token')).rejects.toBe(forbidden);
  });
  expect(confirmation).toHaveBeenCalledTimes(3);
});

// These overlapping mutations and denial recovery are not covered by the settled-read browser journeys.
it.each(['delete', 'update', 'denial'] as const)(
  'recovers a %s refresh when a create finishes during it',
  async (operation) => {
    const { client, Wrapper } = notesSession();
    const pending = Promise.withResolvers<Collection<Note>>();
    const original: Note = {
      id: 'A',
      content: 'old A',
      status: 'private',
      passage: { version_id: 111, passage_id: 'JHN.1.1' },
    };
    const created: Note = { ...original, id: 'B', content: 'B' };
    const edited = { ...original, content: 'edited A' };
    const expected = operation === 'update' ? [created, edited] : [created];
    const denial = Object.assign(new Error('Notes access denied'), { status: 403 });
    vi.spyOn(NotesClient, 'isListAccessDenied').mockImplementation((error) => error === denial);
    const read = vi.spyOn(NotesClient.prototype, 'getNotes');
    if (operation === 'denial') read.mockRejectedValueOnce(denial);
    else read.mockResolvedValueOnce({ data: [original], next_page_token: null });
    read
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ data: expected, next_page_token: null });
    vi.spyOn(NotesClient.prototype, 'deleteNote').mockResolvedValue(undefined);
    vi.spyOn(NotesClient.prototype, 'updateNote').mockResolvedValue(edited);
    vi.spyOn(NotesClient.prototype, 'createNote').mockResolvedValue(created);
    const { result } = renderHook(
      () => ({
        chapter: useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
        create: useCreateNote(),
        update: useUpdateNote(),
        delete: useDeleteNote(),
      }),
      { wrapper: Wrapper },
    );
    if (operation === 'denial')
      await waitFor(() => expect(result.current.chapter.error).toBe(denial));
    else await waitFor(() => expect(result.current.chapter.notes).toEqual([original]));
    await act(async () => {
      if (operation === 'delete') await result.current.delete('A', 'notes-token');
      else if (operation === 'update')
        await result.current.update('A', { content: 'edited A' }, 'notes-token');
      else result.current.chapter.refetch();
    });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await act(async () => {
      await result.current.create(
        { request_id: 'B', content: 'B', status: 'private', passage: created.passage },
        'notes-token',
      );
    });
    await act(async () => pending.resolve({ data: expected, next_page_token: null }));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(result.current.chapter.notes).toEqual(expected);
    expect(result.current.chapter.error).toBeNull();
    expect(read).toHaveBeenCalledTimes(3);
  },
);

it('treats an empty Notes page token as the end of the chapter', async () => {
  const { Wrapper } = notesSession();
  const read = vi.spyOn(NotesClient.prototype, 'getNotes').mockResolvedValue({
    ...privatePage,
    next_page_token: '',
  });
  const { result } = renderHook(() => useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }), {
    wrapper: Wrapper,
  });
  await waitFor(() => expect(result.current.notes).toEqual(privatePage.data));
  expect(result.current.error).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});
