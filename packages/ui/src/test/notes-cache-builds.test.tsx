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
  YouVersionProvider,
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

// The real client is needed here: hook-only stubs cannot distinguish a Notes
// collection 401 from preflight failure or exercise the refresh single-flight.
it.each([
  'success',
  'legacy-success',
  'unmounted-success',
  'retry-denied',
  'refresh-failed',
] as const)(
  'recovers managed Notes reads once, preserving scopes and hiding failed snapshots (%s)',
  async (outcome) => {
    config.saveUserInfo({ id: 'managed-reader' });
    config.saveAuthData('old-lat', 'old-refresh', new Date('2100-01-01'), {
      userId: 'managed-reader',
      scope: 'profile read_notes write_notes',
    });
    if (outcome === 'legacy-success') {
      localStorage.setItem(
        'youversion-auth-scope',
        JSON.stringify({
          userId: 'managed-reader',
          accessToken: 'old-lat',
          refreshToken: 'old-refresh',
          scope: 'profile read_notes write_notes',
          expiresAt: new Date('2100-01-01').getTime(),
        }),
      );
    }
    const refresh = deferred<Response>();
    let denied = false;
    let rotations = 0;
    let retries = 0;
    vi.stubGlobal('fetch', async (input: string | Request, options?: RequestInit) => {
      const request = new Request(input, options);
      const url = new URL(request.url);
      if (url.pathname === '/auth/token') {
        rotations += 1;
        return refresh.promise;
      }
      if (url.pathname !== '/v1/notes') throw new Error(`Unexpected fixture path ${url.pathname}`);
      const token = request.headers.get('authorization');
      if (denied && token === 'Bearer old-lat') return new Response(null, { status: 401 });
      if (token === 'Bearer renewed-lat') {
        retries += 1;
        if (outcome === 'retry-denied') return new Response(null, { status: 401 });
      }
      return Response.json({ data: [{ id: 'saved', status: 'private', content: token }] });
    });
    onTestFinished(() => {
      refresh.resolve(new Response(null, { status: 500 }));
      config.clearAuthTokens();
      vi.unstubAllGlobals();
    });
    let shown = true;
    const { result, rerender } = renderHook(
      () => ({
        first: useChapterNotes({ version_id: 111, passage_id: 'JHN.1' }),
        second: useChapterNotes({ version_id: 111, passage_id: 'JHN.3' }),
      }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <YouVersionProvider
            appKey="managed-app"
            apiHost="notes.test"
            includeAuth
            authRedirectUrl="https://notes.test"
          >
            {shown ? children : null}
          </YouVersionProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current.first.notes?.[0]?.content).toBe('Bearer old-lat'));
    await waitFor(() => expect(result.current.second.notes?.[0]?.content).toBe('Bearer old-lat'));
    denied = true;
    act(() => {
      result.current.first.refetch();
      result.current.second.refetch();
    });
    await waitFor(() => expect(rotations).toBe(1));
    await waitFor(() => expect(result.current.first.notes).toBeNull());
    expect(result.current.second.notes).toBeNull();
    if (outcome === 'unmounted-success') {
      shown = false;
      rerender();
      shown = true;
      rerender();
      expect(result.current.first.notes).toBeNull();
      expect(result.current.second.notes).toBeNull();
    }
    await act(async () =>
      refresh.resolve(
        outcome === 'refresh-failed'
          ? new Response(null, { status: 500 })
          : Response.json({
              access_token: 'renewed-lat',
              refresh_token: 'renewed-refresh',
              expires_in: 3600,
              token_type: 'Bearer',
            }),
      ),
    );
    if (outcome.endsWith('success')) {
      await waitFor(() =>
        expect(result.current.first.notes?.[0]?.content).toBe('Bearer renewed-lat'),
      );
      await waitFor(() =>
        expect(result.current.second.notes?.[0]?.content).toBe('Bearer renewed-lat'),
      );
    } else {
      await waitFor(() => expect(result.current.first.error).toHaveProperty('status', 401));
      expect(result.current.first.notes).toBeNull();
      expect(result.current.second.notes).toBeNull();
    }
    expect(rotations).toBe(1);
    expect(retries).toBe(outcome === 'refresh-failed' ? 0 : 2);
    expect(config.getOAuthAccessToken('managed-reader', 'read_notes')).not.toBeNull();
  },
);

it('shares provider contexts with the published CommonJS delete test hook', async () => {
  const cjs: typeof HooksIndex = require('@youversion/platform-react-hooks');
  const utilities: typeof HooksTestUtils = require('@youversion/platform-react-hooks/test-utils');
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
      remove: utilities.useDeleteNote(),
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
