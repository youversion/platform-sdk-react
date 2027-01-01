/**
 * @vitest-environment jsdom
 *
 * Integration coverage for the highlight auth flow state machine (YPE-1034 PR2)
 * through the REAL `useHighlights` + `useHighlightAuthActions` hooks. Nothing
 * from the hooks package is module-mocked; only the core clients' network
 * methods (`HighlightsClient` / `DataExchangeClient` prototypes) and the sign-in
 * redirect are stubbed at the boundary — the same discipline that caught PR 1's
 * worst bug.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  DataExchangeClient,
  HighlightsClient,
  YouVersionAPIUsers,
  YouVersionUserInfo,
  YouVersionPlatformConfiguration,
} from '@youversion/platform-core';
import { YouVersionAuthContext, YouVersionContext } from '@youversion/platform-react-hooks';
import { useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIGHLIGHTS_LIVE, setHighlightsLive } from '@/lib/feature-flags';
import { readPendingHighlights, stashPendingHighlight } from '@/lib/pending-highlight';
import { TestQueryClientProvider } from '@/test/hook-overrides';
import { mockUserInfo } from '@/test/highlights-test-utils';
import { useBibleReaderHighlights } from './use-bible-reader-highlights';

let signedIn = false;

function createProviders(isSignedIn: () => boolean, user = mockUserInfo) {
  return function Providers({ children }: { children: ReactNode }) {
    return (
      <YouVersionContext.Provider value={{ appKey: 'test-app-key', apiHost: 'api.example.com' }}>
        <YouVersionAuthContext.Provider
          value={{
            userInfo: isSignedIn() ? user : null,
            setUserInfo: vi.fn(),
            isLoading: false,
            error: null,
            redirectUri: 'https://host.example/callback',
          }}
        >
          <TestQueryClientProvider>{children}</TestQueryClientProvider>
        </YouVersionAuthContext.Provider>
      </YouVersionContext.Provider>
    );
  };
}

const Providers = createProviders(() => signedIn);

const options = { versionId: 111, book: 'JHN', chapter: '3' };

function setLocation(href: string) {
  const url = new URL(href);
  Object.defineProperty(window, 'location', {
    value: { href: url.href, search: url.search, origin: url.origin, pathname: url.pathname },
    writable: true,
    configurable: true,
  });
}

function httpError(status: number): Error {
  return Object.assign(new Error(`HTTP ${status}`), { status, method: 'POST' });
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  signedIn = false;
  setHighlightsLive(true);
  // The permission cache is user-scoped: persist a matching userInfo (as the
  // auth provider does at sign-in) so granted permissions are readable. This
  // alone grants nothing — the cache stays empty until a grant lands.
  YouVersionPlatformConfiguration.saveUserInfo({ id: 'user-1', name: 'Test User' });
  setLocation('https://host.example/read');
  vi.spyOn(window.history, 'replaceState').mockImplementation(vi.fn());
  vi.spyOn(HighlightsClient.prototype, 'getHighlights').mockResolvedValue({
    data: [],
    next_page_token: null,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  setHighlightsLive(HIGHLIGHTS_LIVE);
  localStorage.clear();
  sessionStorage.clear();
});

describe('highlight auth flow — sign-in dialog (signed out)', () => {
  it('a color tap opens the sign-in dialog and stashes pending without launching OAuth', () => {
    const signIn = vi.spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);

    const { result } = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });

    act(() => {
      expect(result.current.apply('ffec5b', [16])).toBe('flow');
    });

    expect(result.current.signInDialogOpen).toBe(true);
    expect(readPendingHighlights()[0]).toMatchObject({ verses: [16], color: 'ffec5b' });
    expect(signIn).not.toHaveBeenCalled();
  });

  it('does not replay an unconfirmed tap after the host signs in with the dialog open', () => {
    const write = vi
      .spyOn(HighlightsClient.prototype, 'createHighlight')
      .mockImplementation(async (data) => data);
    const reader = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });
    act(() => {
      reader.result.current.apply('ffec5b', [16]);
    });
    expect(reader.result.current.signInDialogOpen).toBe(true);

    signedIn = true;
    act(() => YouVersionPlatformConfiguration.saveGrantedPermissions(['highlights']));
    reader.rerender();
    expect(reader.result.current.signInDialogOpen).toBe(false);
    expect(readPendingHighlights()).toEqual([]);
    reader.unmount();

    renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });
    expect(write).not.toHaveBeenCalled();
    expect(readPendingHighlights()).toEqual([]);
  });

  it('preserves a replacement tap from a second Reader when the first declines sign-in', () => {
    const first = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });
    const second = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });
    act(() => {
      first.result.current.apply('ffec5b', [16]);
      second.result.current.apply('b4ffc1', [16]);
    });
    act(() => first.result.current.cancelSignInDialog());
    expect(readPendingHighlights()).toMatchObject([{ color: 'b4ffc1', verses: [16] }]);
    act(() => second.result.current.cancelSignInDialog());
    expect(readPendingHighlights()).toEqual([]);
  });

  it('declining the sign-in dialog discards the pending highlight and does not sign in', () => {
    const signIn = vi.spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);

    const { result } = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });

    act(() => {
      result.current.apply('ffec5b', [16]);
    });
    expect(result.current.signInDialogOpen).toBe(true);
    expect(readPendingHighlights()).not.toHaveLength(0);

    act(() => {
      result.current.cancelSignInDialog();
    });
    expect(result.current.signInDialogOpen).toBe(false);
    expect(readPendingHighlights()).toEqual([]);
    expect(signIn).not.toHaveBeenCalled();
  });
});

describe('highlight auth flow — just-in-time (signed in, no permission)', () => {
  beforeEach(() => {
    signedIn = true;
  });

  it('opens the confirm dialog and stashes pending; confirm starts data exchange', async () => {
    const updateToken = vi
      .spyOn(DataExchangeClient.prototype, 'updateToken')
      .mockResolvedValue('dx-token');
    const createHighlight = vi.spyOn(HighlightsClient.prototype, 'createHighlight');

    const { result } = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });

    act(() => {
      expect(result.current.apply('ffec5b', [16])).toBe('flow');
    });

    expect(result.current.permissionDialogOpen).toBe(true);
    expect(readPendingHighlights()[0]).toMatchObject({
      userId: 'user-1',
      verses: [16],
      color: 'ffec5b',
    });
    expect(createHighlight).not.toHaveBeenCalled();

    await act(async () => {
      result.current.confirmPermissionDialog();
      await Promise.resolve();
    });

    expect(updateToken).toHaveBeenCalledWith(['highlights']);
    await waitFor(() => {
      expect(window.location.href).toContain('https://api.example.com/data-exchange');
    });
    // Pending survives the redirect so the resume effect can apply it on return.
    expect(readPendingHighlights()).not.toHaveLength(0);
  });

  it('declining the dialog discards only the pending highlight', () => {
    const { result } = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });

    act(() => {
      result.current.apply('ffec5b', [16]);
    });
    expect(readPendingHighlights()).not.toHaveLength(0);

    act(() => {
      result.current.cancelPermissionDialog();
    });
    expect(result.current.permissionDialogOpen).toBe(false);
    expect(readPendingHighlights()).toEqual([]);
  });

  it('closes the dialog and clears pending when the host signs the user out mid-flow', () => {
    const updateToken = vi
      .spyOn(DataExchangeClient.prototype, 'updateToken')
      .mockResolvedValue('dx-token');

    const { result, rerender } = renderHook(() => useBibleReaderHighlights(options), {
      wrapper: Providers,
    });

    act(() => {
      result.current.apply('ffec5b', [16]);
    });
    expect(result.current.permissionDialogOpen).toBe(true);
    expect(readPendingHighlights()).toHaveLength(1);

    // The host signs the user out while the confirm dialog is still open. A
    // confirm now would start a data exchange that rejects unauthenticated, so
    // the flow must route back out of the dialog and drop the pending intent.
    signedIn = false;
    rerender();

    expect(result.current.permissionDialogOpen).toBe(false);
    expect(readPendingHighlights()).toEqual([]);

    // A confirm after the auto-close is a no-op: no data exchange is started.
    act(() => {
      result.current.confirmPermissionDialog();
    });
    expect(updateToken).not.toHaveBeenCalled();
  });
});

describe('highlight auth flow — data-exchange return', () => {
  it('applies the pending highlight on a granted return (async session hydration)', async () => {
    signedIn = false;
    setLocation(
      'https://host.example/read?data_exchange_status=granted&granted_permissions=highlights',
    );
    // Record the initiator as the redirect leg would have — the callback only
    // saves a grant for the user who started the exchange.
    YouVersionPlatformConfiguration.saveDataExchangeInitiator();
    // Pre-stash a pending highlight as the confirm path would have.
    stashPendingHighlight({
      userId: 'user-1',
      verses: [16],
      color: 'ffec5b',
      versionId: 111,
      book: 'JHN',
      chapter: '3',
      timestamp: Date.now(),
    });
    const createHighlight = vi
      .spyOn(HighlightsClient.prototype, 'createHighlight')
      .mockResolvedValue({ version_id: 111, passage_id: 'JHN.3.16', color: 'ffec5b' });

    const { rerender } = renderHook(() => useBibleReaderHighlights(options), {
      wrapper: Providers,
    });

    // The session resolves after mount, as the shipped provider does.
    signedIn = true;
    rerender();

    await waitFor(() => {
      expect(createHighlight).toHaveBeenCalledWith({
        version_id: 111,
        passage_id: 'JHN.3.16',
        color: 'ffec5b',
      });
    });
    expect(YouVersionPlatformConfiguration.hasPermission('highlights')).toBe(true);
    expect(readPendingHighlights()).toEqual([]);
  });

  it('re-stashes pending and re-prompts when the resumed write fails 401 (async session hydration)', async () => {
    // Same granted-return path as above, but the resumed POST comes back 401.
    // The user's original color tap must NOT be silently lost: the pending is
    // re-stashed (from the op's own scope), the permission cache is invalidated,
    // and the permission dialog re-opens — the same handling as a user apply.
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    signedIn = false;
    setLocation(
      'https://host.example/read?data_exchange_status=granted&granted_permissions=highlights',
    );
    // Record the initiator as the redirect leg would have (see test above).
    YouVersionPlatformConfiguration.saveDataExchangeInitiator();
    stashPendingHighlight({
      userId: 'user-1',
      verses: [16],
      color: 'ffec5b',
      versionId: 111,
      book: 'JHN',
      chapter: '3',
      timestamp: Date.now(),
    });
    const createHighlight = vi
      .spyOn(HighlightsClient.prototype, 'createHighlight')
      .mockRejectedValue(httpError(401));

    const { result, rerender } = renderHook(() => useBibleReaderHighlights(options), {
      wrapper: Providers,
    });

    signedIn = true;
    rerender();

    await waitFor(() => {
      expect(result.current.permissionDialogOpen).toBe(true);
    });
    // The resumed write was attempted, then failed.
    expect(createHighlight).toHaveBeenCalledWith({
      version_id: 111,
      passage_id: 'JHN.3.16',
      color: 'ffec5b',
    });
    // Server truth wins: cache invalidated, and the pending is re-stashed from the
    // op's own scope so a post-grant confirm can resume it.
    expect(YouVersionPlatformConfiguration.hasPermission('highlights')).toBe(false);
    expect(readPendingHighlights()[0]).toMatchObject({
      verses: [16],
      color: 'ffec5b',
      versionId: 111,
      chapter: '3',
    });
  });

  it('discards pending on a cancelled return and does not re-open the dialog (async session hydration)', async () => {
    // Mount signed OUT: the shipped YouVersionAuthProvider hydrates userInfo
    // asynchronously, so the first effect run after a redirect return is always
    // unauthenticated. The cancel discard must survive that flip — consuming
    // the status on run 1 and acting on it on run 2 is the bug this pins.
    signedIn = false;
    setLocation('https://host.example/read?data_exchange_status=cancel');
    stashPendingHighlight({
      userId: 'user-1',
      verses: [16],
      color: 'ffec5b',
      versionId: 111,
      book: 'JHN',
      chapter: '3',
      timestamp: Date.now(),
    });
    const createHighlight = vi.spyOn(HighlightsClient.prototype, 'createHighlight');

    const { result, rerender } = renderHook(() => useBibleReaderHighlights(options), {
      wrapper: Providers,
    });

    // The session resolves after mount.
    signedIn = true;
    rerender();

    await waitFor(() => {
      expect(readPendingHighlights()).toEqual([]);
    });
    expect(result.current.permissionDialogOpen).toBe(false);
    expect(createHighlight).not.toHaveBeenCalled();
  });

  it('discards pending on a failure return and does not re-open the dialog (async session hydration)', async () => {
    signedIn = false;
    setLocation('https://host.example/read?data_exchange_status=something-unexpected');
    stashPendingHighlight({
      userId: 'user-1',
      verses: [16],
      color: 'ffec5b',
      versionId: 111,
      book: 'JHN',
      chapter: '3',
      timestamp: Date.now(),
    });
    const createHighlight = vi.spyOn(HighlightsClient.prototype, 'createHighlight');

    const { result, rerender } = renderHook(() => useBibleReaderHighlights(options), {
      wrapper: Providers,
    });

    signedIn = true;
    rerender();

    await waitFor(() => {
      expect(readPendingHighlights()).toEqual([]);
    });
    expect(result.current.permissionDialogOpen).toBe(false);
    expect(createHighlight).not.toHaveBeenCalled();
  });
});

describe('highlight auth flow — write failure routing', () => {
  beforeEach(() => {
    signedIn = true;
    YouVersionPlatformConfiguration.saveGrantedPermissions(['highlights']);
  });

  it('401 invalidates the permission cache, keeps pending, and re-prompts', async () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    vi.spyOn(HighlightsClient.prototype, 'createHighlight').mockRejectedValue(httpError(401));

    const { result } = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });

    act(() => {
      expect(result.current.apply('ffec5b', [16])).toBe('applied');
    });

    await waitFor(() => {
      expect(result.current.permissionDialogOpen).toBe(true);
    });
    // Cache invalidated (server truth wins), overlay reverted, pending KEPT.
    expect(YouVersionPlatformConfiguration.hasPermission('highlights')).toBe(false);
    expect(result.current.highlightedVerses).toEqual({});
    expect(readPendingHighlights()[0]).toMatchObject({ verses: [16], color: 'ffec5b' });
  });

  it('5xx reverts the overlay, logs, and discards pending without re-prompting', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(vi.fn());
    vi.spyOn(HighlightsClient.prototype, 'createHighlight').mockRejectedValue(httpError(500));

    const { result } = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });

    act(() => {
      result.current.apply('ffec5b', [16]);
    });

    await waitFor(() => {
      expect(result.current.highlightedVerses).toEqual({});
    });
    expect(result.current.permissionDialogOpen).toBe(false);
    expect(readPendingHighlights()).toEqual([]);
    expect(YouVersionPlatformConfiguration.hasPermission('highlights')).toBe(true);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('Failed to apply highlight'),
      expect.anything(),
    );
  });
});

describe('highlight auth flow — operation queue', () => {
  beforeEach(() => {
    signedIn = true;
    YouVersionPlatformConfiguration.saveGrantedPermissions(['highlights']);
  });

  it('serializes overlapping apply→remove so DELETE never overtakes the in-flight POST', async () => {
    const order: string[] = [];
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });

    vi.spyOn(HighlightsClient.prototype, 'createHighlight').mockImplementation(async () => {
      order.push('create:start');
      await createGate;
      order.push('create:end');
      return { version_id: 111, passage_id: 'JHN.3.16', color: 'ffec5b' };
    });
    vi.spyOn(HighlightsClient.prototype, 'deleteHighlight').mockImplementation(async () => {
      order.push('delete:start');
      await Promise.resolve();
    });

    const { result } = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });

    // Apply then immediately remove the same verse.
    act(() => {
      result.current.apply('ffec5b', [16]);
    });
    act(() => {
      result.current.remove('ffec5b', [16]);
    });

    // Optimistic: last-issued (remove) wins the visual state.
    expect(result.current.highlightedVerses).toEqual({});

    // The DELETE must not start until the POST has fully settled.
    await waitFor(() => expect(order).toContain('create:start'));
    expect(order).not.toContain('delete:start');

    releaseCreate();

    await waitFor(() => expect(order).toContain('delete:start'));
    expect(order).toEqual(['create:start', 'create:end', 'delete:start']);
    // Settles to the last-issued operation's state.
    expect(result.current.highlightedVerses).toEqual({});
  });
});

it.each([
  { status: 401, keepsGrant: true },
  { status: 403, keepsGrant: false },
])(
  'with authentication disabled, a $status stops queued writes without prompting',
  async ({ status, keepsGrant }) => {
    YouVersionPlatformConfiguration.saveGrantedPermissions(['highlights']);
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    const getHighlights = vi
      .spyOn(HighlightsClient.prototype, 'getHighlights')
      .mockResolvedValue({ data: [], next_page_token: null });
    let deny!: (error: Error) => void;
    const createHighlight = vi
      .spyOn(HighlightsClient.prototype, 'createHighlight')
      .mockImplementation(() => new Promise((_, reject) => (deny = reject)));
    const { result: sibling } = renderHook(
      () => useBibleReaderHighlights({ ...options, authenticationEnabled: false }),
      { wrapper: createProviders(() => true) },
    );
    await waitFor(() => expect(sibling.current.highlightsInteractive).toBe(true));
    const { result } = renderHook(
      () => useBibleReaderHighlights({ ...options, authenticationEnabled: false }),
      { wrapper: createProviders(() => true) },
    );

    act(() => {
      expect(result.current.apply('ffec5b', [16])).toBe('applied');
      expect(result.current.apply('ffec5b', [17])).toBe('applied');
    });
    expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b', 17: 'ffec5b' });
    await waitFor(() => expect(createHighlight).toHaveBeenCalledTimes(1));
    const reads = getHighlights.mock.calls.length;

    await act(async () => {
      deny(httpError(status));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(result.current.highlightedVerses).toEqual({});
    expect(createHighlight).toHaveBeenCalledTimes(1);
    expect(getHighlights).toHaveBeenCalledTimes(reads);
    expect(result.current.permissionDialogOpen).toBe(false);
    expect(readPendingHighlights()).toEqual([]);

    // An expired token must not cost the Reader a grant it cannot ask for again.
    expect(result.current.highlightsInteractive).toBe(keepsGrant);
    act(() => {
      expect(result.current.apply('ffec5b', [16])).toBe(keepsGrant ? 'applied' : 'noop');
    });
    expect(sibling.current.highlightsInteractive).toBe(keepsGrant);
    act(() => YouVersionPlatformConfiguration.saveGrantedPermissions(['highlights']));
    expect(sibling.current.highlightsInteractive).toBe(true);
  },
);

it('keeps a newer save when an enabled Reader mounts after ordinary sign-in', async () => {
  const signIn = vi.spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);
  const create = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementation(async (data) => data);
  let authenticated = false;
  const wrapper = createProviders(() => authenticated);
  const initial = renderHook(() => useBibleReaderHighlights(options), { wrapper });
  act(() => {
    initial.result.current.apply('ffec5b', [16]);
  });
  act(() => initial.result.current.confirmSignInDialog());
  await waitFor(() => expect(signIn).toHaveBeenCalledOnce());
  initial.unmount();

  // Ordinary sign-in grants highlights without a data-exchange callback.
  const returned = renderHook(
    () => useBibleReaderHighlights({ ...options, authenticationEnabled: false }),
    { wrapper },
  );
  YouVersionPlatformConfiguration.saveGrantedPermissions(['highlights']);
  authenticated = true;
  returned.rerender();
  expect(create).not.toHaveBeenCalled();
  act(() => {
    returned.result.current.apply('b4ffc1', [16]);
  });
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith({
      version_id: 111,
      passage_id: 'JHN.3.16',
      color: 'b4ffc1',
    }),
  );
  returned.unmount();

  renderHook(() => useBibleReaderHighlights({ ...options, chapter: '4' }), { wrapper });
  expect(create).toHaveBeenCalledOnce();
  expect(readPendingHighlights()).toEqual([]);
});

it('with authentication disabled, records a consent return without replaying the pending highlight', async () => {
  setLocation(
    'https://host.example/read?data_exchange_status=granted&granted_permissions=highlights',
  );
  YouVersionPlatformConfiguration.saveDataExchangeInitiator();
  stashPendingHighlight({
    userId: 'user-1',
    verses: [16],
    color: 'ffec5b',
    versionId: 111,
    book: 'JHN',
    chapter: '3',
    timestamp: Date.now(),
  });
  const signIn = vi.spyOn(YouVersionAPIUsers, 'signIn').mockResolvedValue(undefined);
  const updateToken = vi
    .spyOn(DataExchangeClient.prototype, 'updateToken')
    .mockResolvedValue('dx-token');
  const createHighlight = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockResolvedValue({ version_id: 111, passage_id: 'JHN.3.16', color: 'ffec5b' });
  let accountSignedIn = false;
  const wrapper = createProviders(() => accountSignedIn);
  const mountDisabled = () =>
    renderHook(() => useBibleReaderHighlights({ ...options, authenticationEnabled: false }), {
      wrapper,
    });
  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

  const first = mountDisabled();
  act(() => {
    expect(first.result.current.apply('ffec5b', [17])).toBe('noop');
  });
  accountSignedIn = true;
  first.rerender();
  await settle();
  expect(YouVersionPlatformConfiguration.hasPermission('highlights')).toBe(true);
  expect(readPendingHighlights()).toEqual([]);
  first.unmount();

  // The callback cleaned the URL. A later mount cannot rely on consuming it again.
  setLocation('https://host.example/read');
  const remounted = mountDisabled();
  await settle();
  expect(remounted.result.current.highlightsInteractive).toBe(true);
  expect(remounted.result.current.permissionDialogOpen).toBe(false);
  for (const call of [signIn, updateToken, createHighlight]) expect(call).not.toHaveBeenCalled();

  act(() => {
    expect(remounted.result.current.apply('b4ffc1', [16])).toBe('applied');
  });
  await waitFor(() => expect(createHighlight).toHaveBeenCalledTimes(1));
  remounted.unmount();
  renderHook(() => useBibleReaderHighlights(options), { wrapper });
  await settle();
  expect(createHighlight).toHaveBeenCalledTimes(1);
  expect(createHighlight).toHaveBeenCalledWith({
    version_id: 111,
    passage_id: 'JHN.3.16',
    color: 'b4ffc1',
  });
});

it.each([
  { outcome: 'success', profileChanged: true },
  { outcome: 'denial', profileChanged: true },
  { outcome: 'success', profileChanged: false },
])(
  'drops queued edits after an account switch before React updates ($outcome, profileChanged=$profileChanged)',
  async ({ outcome, profileChanged }) => {
    const config = YouVersionPlatformConfiguration;
    config.saveGrantedPermissions(['highlights']);
    let finish!: () => void;
    const write = vi
      .spyOn(HighlightsClient.prototype, 'createHighlight')
      .mockImplementationOnce(
        (data) =>
          new Promise((resolve, reject) => {
            finish = () => (outcome === 'success' ? resolve(data) : reject(httpError(403)));
          }),
      )
      .mockResolvedValue({ version_id: 111, passage_id: 'JHN.3.17', color: 'ffec5b' });
    const { result } = renderHook(
      () => useBibleReaderHighlights({ ...options, authenticationEnabled: false }),
      { wrapper: createProviders(() => true) },
    );
    act(() => {
      result.current.apply('ffec5b', [16]);
      result.current.apply('ffec5b', [17]);
    });
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));

    // Another tab writes the new session before replacing the profile.
    config.saveAuthData('new-session', 'refresh', null, { userId: 'user-2', scope: 'profile' });
    if (profileChanged) {
      config.saveUserInfo({ id: 'user-2' });
      config.saveGrantedPermissions(['highlights']);
    }
    await act(async () => finish());
    await waitFor(() => expect(result.current.highlightedVerses).toEqual({}));
    expect(config.hasPermission('highlights')).toBe(true);
    expect(result.current.highlightsInteractive).toBe(false);
    act(() => {
      expect(result.current.apply('ffec5b', [18])).toBe('noop');
    });
    expect(write).toHaveBeenCalledTimes(1);
  },
);

it('refreshes a save that finishes after the same account returns', async () => {
  const config = YouVersionPlatformConfiguration;
  config.saveGrantedPermissions(['highlights']);
  const read = vi.spyOn(HighlightsClient.prototype, 'getHighlights');
  let finish!: () => void;
  const write = vi.spyOn(HighlightsClient.prototype, 'createHighlight').mockImplementation(
    (data) =>
      new Promise((resolve) => {
        finish = () => resolve(data);
      }),
  );
  let active = true;
  const { result, rerender } = renderHook(() => useBibleReaderHighlights(options), {
    wrapper: createProviders(() => active),
  });
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  act(() => {
    result.current.apply('ffec5b', [16]);
  });
  await waitFor(() => expect(write).toHaveBeenCalledOnce());
  active = false;
  rerender();
  active = true;
  rerender();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(result.current.highlightedVerses).toEqual({});
  read.mockResolvedValue({
    data: [{ version_id: 111, passage_id: 'JHN.3.16', color: 'ffec5b' }],
    next_page_token: null,
  });
  await act(async () => finish());
  await waitFor(() => expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' }));
  expect(write).toHaveBeenCalledOnce();
});

it.each([true, false])(
  'discards a denied edit after navigation when another account mounts (granted: %s)',
  async (granted) => {
    const config = YouVersionPlatformConfiguration;
    config.saveGrantedPermissions(['highlights']);
    let deny!: () => void;
    const write = vi
      .spyOn(HighlightsClient.prototype, 'createHighlight')
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            deny = () => reject(httpError(403));
          }),
      )
      .mockImplementation(async (data) => data);
    const first = renderHook(({ chapter }) => useBibleReaderHighlights({ ...options, chapter }), {
      wrapper: createProviders(() => true),
      initialProps: { chapter: '3' },
    });
    act(() => {
      first.result.current.apply('ffec5b', [16]);
    });
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    first.rerender({ chapter: '4' });
    await act(async () => deny());
    expect(first.result.current.permissionDialogOpen).toBe(true);
    expect(readPendingHighlights()).toMatchObject([{ chapter: '3', verses: [16] }]);
    first.unmount();

    config.clearGrantedPermissions();
    config.saveUserInfo({ id: 'user-2' });
    if (granted) config.saveGrantedPermissions(['highlights']);
    const second = renderHook(() => useBibleReaderHighlights(options), {
      wrapper: createProviders(() => true, new YouVersionUserInfo({ id: 'user-2' })),
    });
    expect(second.result.current.permissionDialogOpen).toBe(false);
    expect(write).toHaveBeenCalledOnce();
    expect(readPendingHighlights()).toEqual([]);
  },
);

it.each([true, false])(
  'leaves another Reader’s signed-out tap intact on sign-out (controlled: %s)',
  (controlled) => {
    let active = true;
    const first = renderHook(
      () =>
        useBibleReaderHighlights({
          ...options,
          controlled: controlled ? { highlights: [] } : undefined,
        }),
      {
        wrapper: createProviders(() => active),
      },
    );
    const other = renderHook(() => useBibleReaderHighlights(options), {
      wrapper: createProviders(() => false),
    });
    act(() => {
      other.result.current.apply('ffec5b', [16]);
    });
    expect(other.result.current.signInDialogOpen).toBe(true);
    active = false;
    first.rerender();
    expect(readPendingHighlights()).toMatchObject([{ verses: [16], color: 'ffec5b' }]);
  },
);

it('keeps a signed-out tap with the first account that reaches the permission prompt', () => {
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementation(async (data) => data);
  const initial = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });
  act(() => {
    initial.result.current.apply('ffec5b', [16]);
  });
  initial.unmount();

  const returned = renderHook(() => useBibleReaderHighlights(options), { wrapper: Providers });
  signedIn = true;
  returned.rerender();
  expect(returned.result.current.permissionDialogOpen).toBe(true);
  returned.unmount();

  YouVersionPlatformConfiguration.saveUserInfo({ id: 'user-2' });
  YouVersionPlatformConfiguration.saveGrantedPermissions(['highlights']);
  const next = renderHook(() => useBibleReaderHighlights(options), {
    wrapper: createProviders(() => true, new YouVersionUserInfo({ id: 'user-2' })),
  });
  expect(next.result.current.permissionDialogOpen).toBe(false);
  expect(write).not.toHaveBeenCalled();
  expect(readPendingHighlights()).toEqual([]);
});

it('checks the account again when a resumed write starts after a host layout effect', () => {
  const config = YouVersionPlatformConfiguration;
  config.saveGrantedPermissions(['highlights']);
  stashPendingHighlight({
    ...options,
    userId: 'user-1',
    verses: [16],
    color: 'ffec5b',
    timestamp: Date.now(),
  });
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementation(async (data) => data);
  renderHook(
    () => {
      const reader = useBibleReaderHighlights(options);
      useLayoutEffect(() => {
        config.saveUserInfo({ id: 'user-2' });
        config.saveGrantedPermissions(['highlights']);
      }, []);
      return reader;
    },
    { wrapper: createProviders(() => true) },
  );
  expect(write).not.toHaveBeenCalled();
});

it.each([
  { original: [16], returning: 'user-1', retry: false },
  { original: [16, 17], returning: 'user-1', retry: true },
  { original: [16, 17], returning: 'user-2', retry: false },
  { original: [16, 17], returning: 'user-1', retry: false, cancel: true },
  { original: [16, 17], returning: 'user-1', retry: true, prompt: true },
])(
  'preserves a newer signed-out tap after a denied write (%o)',
  async ({ original, returning, retry, cancel, prompt }) => {
    const config = YouVersionPlatformConfiguration;
    config.saveGrantedPermissions(['highlights']);
    let deny!: () => void;
    const write = vi
      .spyOn(HighlightsClient.prototype, 'createHighlight')
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            deny = () => reject(httpError(403));
          }),
      )
      .mockImplementation(async (data) => data);
    const first = renderHook(() => useBibleReaderHighlights(options), {
      wrapper: createProviders(() => true),
    });
    const other = renderHook(() => useBibleReaderHighlights(options), {
      wrapper: createProviders(() => false),
    });
    act(() => {
      first.result.current.apply('ffec5b', original);
    });
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    act(() => {
      other.result.current.apply('b4ffc1', [16]);
    });
    expect(other.result.current.signInDialogOpen).toBe(true);
    await act(async () => deny());
    expect(first.result.current.permissionDialogOpen).toBe(original.length > 1);
    expect(readPendingHighlights()).toContainEqual(
      expect.objectContaining({ userId: null, color: 'b4ffc1', verses: [16] }),
    );
    if (cancel) act(() => first.result.current.cancelPermissionDialog());
    first.unmount();
    other.unmount();

    config.saveUserInfo({ id: returning });
    const wrapper = createProviders(() => true, new YouVersionUserInfo({ id: returning }));
    if (prompt) {
      const consent = renderHook(() => useBibleReaderHighlights(options), { wrapper });
      expect(consent.result.current.permissionDialogOpen).toBe(true);
      expect(write).toHaveBeenCalledOnce();
      consent.unmount();
    }
    config.saveGrantedPermissions(['highlights']);
    renderHook(() => useBibleReaderHighlights(options), { wrapper });
    const expected = [{ version_id: 111, passage_id: 'JHN.3.16', color: 'b4ffc1' }];
    if (retry) expected.push({ version_id: 111, passage_id: 'JHN.3.17', color: 'ffec5b' });
    await waitFor(() => expect(write.mock.calls.slice(1).map(([data]) => data)).toEqual(expected));
    expect(readPendingHighlights()).toEqual([]);
  },
);
