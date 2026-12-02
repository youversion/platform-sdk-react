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
  const context: Pick<YouVersionContextData, 'additionalHeaders'> = {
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
    await waitFor(() => expect(result.current.error).toBe(unavailable));
    expect(read).toHaveBeenCalledTimes(3);
    expect(result.current.notes).toEqual([]);
  },
);
