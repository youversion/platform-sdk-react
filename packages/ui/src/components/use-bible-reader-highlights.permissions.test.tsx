import { act, renderHook, waitFor } from '@testing-library/react';
import {
  HighlightsClient,
  YouVersionPlatformConfiguration as config,
} from '@youversion/platform-core';
import { expect, it, onTestFinished, vi } from 'vitest';
import { collection, deferred, mockUserInfo, Providers } from '@/test/highlights-test-utils';
import { readPendingHighlights } from '@/lib/pending-highlight';
import { useBibleReaderHighlights } from './use-bible-reader-highlights';

function httpError(status: number) {
  return Object.assign(new Error('Highlight write rejected'), { status });
}

function setup({ authenticationEnabled = true, granted = true } = {}) {
  onTestFinished(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });
  config.saveUserInfo({ id: mockUserInfo.userId, name: 'Test User' });
  if (granted) config.saveGrantedPermissions(['highlights']);
  vi.spyOn(console, 'error').mockImplementation(vi.fn());
  const read = vi
    .spyOn(HighlightsClient.prototype, 'getHighlights')
    .mockResolvedValue(collection([{ version_id: 111, passage_id: 'JHN.3.16', color: 'ffec5b' }]));
  const { result } = renderHook(
    () =>
      useBibleReaderHighlights({
        authenticationEnabled,
        versionId: 111,
        book: 'JHN',
        chapter: '3',
      }),
    { wrapper: Providers },
  );
  return { result, read };
}

it('ignores a color tap without a grant when Reader authentication is disabled', () => {
  const { result, read } = setup({ authenticationEnabled: false, granted: false });
  const write = vi.spyOn(HighlightsClient.prototype, 'createHighlight');
  act(() => {
    expect(result.current.apply('ffec5b', [16])).toBe('noop');
  });
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(result.current.permissionDialogOpen).toBe(false);
  expect(result.current.signInDialogOpen).toBe(false);
  expect(readPendingHighlights()).toEqual([]);
});

it('keeps existing highlights and the grant after a 401 without Reader authentication', async () => {
  const { result, read } = setup({ authenticationEnabled: false });
  const pending = deferred<void>();
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementation(async () => {
      await pending.promise;
      throw httpError(401);
    });
  await waitFor(() => expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' }));
  act(() => {
    expect(result.current.apply('b4ffc1', [17])).toBe('applied');
  });
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(result.current.highlightedVerses[17]).toBe('b4ffc1');
  await act(async () => pending.resolve());
  await waitFor(() => expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' }));
  expect(config.hasPermission('highlights')).toBe(true);
  expect(result.current.highlightsInteractive).toBe(true);
  expect(result.current.permissionDialogOpen).toBe(false);
  expect(result.current.signInDialogOpen).toBe(false);
  expect(readPendingHighlights()).toEqual([]);
  expect(read).toHaveBeenCalledTimes(1);
});

it.each(['apply', 'remove'] as const)(
  'handles a 403 on %s with default Reader authentication',
  async (action) => {
    const { result } = setup();
    config.saveAuthData('token', null, null, { userId: 'user-1', scope: 'profile' });
    expect(config.oauthGrantId).toBeTruthy();
    const method = action === 'apply' ? 'createHighlight' : 'deleteHighlight';
    const write = vi.spyOn(HighlightsClient.prototype, method).mockRejectedValue(httpError(403));
    await waitFor(() => expect(result.current.highlightedVerses[16]).toBe('ffec5b'));
    act(() => {
      if (action === 'apply') result.current.apply('b4ffc1', [17]);
      else result.current.remove('ffec5b', [16]);
    });
    await waitFor(() => expect(config.hasPermission('highlights')).toBe(false));
    expect(write).toHaveBeenCalledTimes(1);
    expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' });
    expect(result.current.permissionDialogOpen).toBe(action === 'apply');
    expect(readPendingHighlights().map((entry) => entry.verses)).toEqual(
      action === 'apply' ? [[17]] : [],
    );
  },
);

it.each([
  { change: 'an account switch', sameAccount: false },
  { change: 'a new OAuth grant for the same account', sameAccount: true },
])('ignores a delayed 403 after $change before React updates', async ({ sameAccount }) => {
  const { result } = setup();
  const session = { userId: 'user-1', scope: 'profile' };
  if (sameAccount) config.saveAuthData('token', null, null, session);
  const pending = deferred<void>();
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementation(async () => {
      await pending.promise;
      throw httpError(403);
    });

  act(() => {
    result.current.apply('ffec5b', [18]);
  });
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(result.current.highlightedVerses[18]).toBe('ffec5b');
  if (!sameAccount) {
    act(() => {
      result.current.apply('b4ffc1', [17]);
    });
    expect(result.current.highlightedVerses[17]).toBe('b4ffc1');
    config.saveUserInfo({ id: 'user-2', name: 'Second User' });
  } else {
    config.saveAuthData('token', null, null, session);
  }
  config.saveGrantedPermissions(['highlights']);
  await act(async () => pending.resolve());
  await waitFor(() => expect(result.current.highlightedVerses[18]).toBeUndefined());
  await waitFor(() => expect(result.current.highlightedVerses[17]).toBeUndefined());
  expect(write).toHaveBeenCalledTimes(1);
  expect(config.hasPermission('highlights')).toBe(true);
  expect(result.current.permissionDialogOpen).toBe(false);
  expect(readPendingHighlights()).toEqual([]);
});
