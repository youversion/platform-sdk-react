import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import {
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

function notesSession() {
  config.saveUserInfo({ id: 'notes-reader' });
  config.saveAuthData('notes-token', 'notes-refresh', new Date('2100-01-01'), {
    userId: 'notes-reader',
    scope: 'profile read_notes',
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
