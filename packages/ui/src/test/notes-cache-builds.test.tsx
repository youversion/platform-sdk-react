import { createRequire } from 'node:module';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  NotesClient,
  YouVersionPlatformConfiguration as config,
  YouVersionUserInfo,
  type Collection,
  type Note,
} from '@youversion/platform-core';
import {
  useChapterNotes,
  YouVersionAuthContext,
  YouVersionContext,
} from '@youversion/platform-react-hooks';
import type { ReactNode } from 'react';
import type * as HooksIndex from '@youversion/platform-react-hooks';
import type * as HooksTestUtils from '@youversion/platform-react-hooks/test-utils';
import { deferred } from './highlights-test-utils';

// Exercise the published CommonJS provider with ESM hooks; source-only hook tests
// cannot detect separate copies of the Notes authorization tracking state.
const require = createRequire(import.meta.url);
const {
  TestQueryClientProvider,
}: typeof HooksTestUtils = require('@youversion/platform-react-hooks/test-utils');

it('clears private Notes across builds while no reader is mounted', async () => {
  const pending = deferred<Collection<Note>>();
  const auth = {
    userInfo: new YouVersionUserInfo({ id: 'bundle-reader' }),
    setUserInfo: vi.fn(),
    isLoading: false,
    error: null,
    accountRevision: 0,
  };
  const authorize = (scope: string) =>
    config.saveAuthData('bundle-token', 'refresh', new Date('2100-01-01'), {
      userId: 'bundle-reader',
      scope,
    });
  config.saveUserInfo({ id: 'bundle-reader' });
  authorize('profile read_notes');
  const read = vi
    .spyOn(NotesClient.prototype, 'getNotes')
    .mockResolvedValueOnce({
      data: [{ id: 'old', content: 'Private before revocation', status: 'private' }],
      next_page_token: null,
    })
    .mockReturnValue(pending.promise);
  onTestFinished(() => {
    pending.resolve({ data: [], next_page_token: null });
    config.clearAuthTokens();
    vi.restoreAllMocks();
  });
  function Wrapper({ children }: { children?: ReactNode }) {
    return (
      <YouVersionContext.Provider value={{ appKey: 'bundle-test' }}>
        <YouVersionAuthContext.Provider value={auth}>
          <TestQueryClientProvider>{children}</TestQueryClientProvider>
        </YouVersionAuthContext.Provider>
      </YouVersionContext.Provider>
    );
  }
  function Reader() {
    const { notes } = useChapterNotes({ version_id: 111, passage_id: 'JHN.1' });
    return <output>{notes?.map((note) => note.content).join(', ')}</output>;
  }
  const view = render(
    <Wrapper>
      <Reader />
    </Wrapper>,
  );
  await view.findByText('Private before revocation');
  view.rerender(<Wrapper />);
  act(() => {
    authorize('profile');
    authorize('profile read_notes');
  });
  view.rerender(
    <Wrapper>
      <Reader />
    </Wrapper>,
  );
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(view.queryByText('Private before revocation')).toBeNull();
  await act(async () => {
    pending.resolve({
      data: [{ id: 'fresh', content: 'Newly authorized Notes', status: 'private' }],
      next_page_token: null,
    });
  });
  await view.findByText('Newly authorized Notes');
});

it('shares provider contexts with the published CommonJS delete hook', async () => {
  const cjs: typeof HooksIndex = require('@youversion/platform-react-hooks');
  const utilities: typeof HooksTestUtils = require('@youversion/platform-react-hooks/test-utils');
  expect(utilities.useDeleteNote).toBe(cjs.useDeleteNote);
  config.saveUserInfo({ id: 'cjs-reader' });
  config.saveAuthData('cjs-lat', 'cjs-refresh', new Date('2100-01-01'), {
    userId: 'cjs-reader',
    scope: 'profile read_notes write_notes',
  });
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (_input: string, options: RequestInit) => {
    requests.push(options.method ?? 'GET');
    return options.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : Response.json({ data: [] });
  });
  onTestFinished(() => {
    config.clearAuthTokens();
    vi.unstubAllGlobals();
  });
  const { result } = renderHook(
    () => ({
      notes: cjs.useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
      remove: cjs.useDeleteNote(),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <cjs.YouVersionProvider
          appKey="cjs-app"
          includeAuth
          authRedirectUrl="https://notes.test"
          userInfo={{ id: 'cjs-reader' }}
        >
          {children}
        </cjs.YouVersionProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current.notes.notes).toEqual([]));
  await act(async () => result.current.remove('saved', 'cjs-lat'));
  await waitFor(() => expect(requests).toEqual(['GET', 'DELETE', 'GET']));
});
