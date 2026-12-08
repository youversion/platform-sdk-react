import { expect, it, onTestFinished, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { ApiClient, getHttpStatus } from '../client';
import { YouVersionAPIUsers } from '../Users';
import { NotesClient } from '../notes';
import { YouVersionPlatformConfiguration } from '../YouVersionPlatformConfiguration';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

it('keeps auth writes and notifications working in a grafted DOM window', () => {
  const embedded = new JSDOM('', { url: 'https://sdk.example' });
  expect(embedded.window.Event).not.toBe(Event);
  vi.stubGlobal('window', embedded.window);
  const observed: (string | null)[] = [];
  const unsubscribe = YouVersionPlatformConfiguration.subscribeToAuthSessionChanges(() => {
    observed.push(YouVersionPlatformConfiguration.getOAuthAccessToken('realm-user', 'read_notes'));
  });

  try {
    expect(
      YouVersionPlatformConfiguration.saveAuthData('realm-access', 'realm-refresh', null, {
        scope: 'read_notes',
        userId: 'realm-user',
      }),
    ).toBe(true);
    expect(YouVersionPlatformConfiguration.saveUserInfo({ id: 'realm-user' })).toBe(true);
    expect(observed).toEqual([null, 'realm-access']);
    expect(YouVersionPlatformConfiguration.getOAuthAccessToken('realm-user', 'read_notes')).toBe(
      'realm-access',
    );

    unsubscribe();
    YouVersionPlatformConfiguration.clearAuthTokens();
    expect(observed).toEqual([null, 'realm-access']);
    expect(
      YouVersionPlatformConfiguration.getOAuthAccessToken('realm-user', 'read_notes'),
    ).toBeNull();
  } finally {
    unsubscribe();
    vi.unstubAllGlobals();
    embedded.window.close();
  }
});

it('keeps newer credentials and grants safe from earlier collection denials', async () => {
  const dom = new JSDOM('', { url: 'https://sdk.example' });
  vi.stubGlobal('window', dom.window);
  const config = YouVersionPlatformConfiguration;
  onTestFinished(() => {
    config.permittedLanguageTags = undefined;
    config.clearAuthTokens();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    dom.window.close();
  });
  const authorize = (id: string, token = id) => {
    config.saveUserInfo({ id });
    config.saveAuthData(token, `refresh-${token}`, new Date('2100-01-01'), {
      userId: id,
      scope: 'profile read_notes write_notes',
    });
  };
  config.appKey = 'fixture';
  authorize('first');
  const api = new ApiClient({ appKey: 'fixture' });
  const pending = deferred<never>();
  const read = vi.spyOn(api, 'getWithStatus').mockReturnValueOnce(pending.promise);
  const notes = new NotesClient(api);
  const oldRead = notes.getNotes().catch(getHttpStatus);
  // Another document's storage is current before its notification is delivered.
  const storage = dom.window.localStorage;
  storage.setItem('userInfo', JSON.stringify({ id: 'second' }));
  storage.setItem('accessToken', 'second');
  storage.setItem('refreshToken', 'refresh-second');
  storage.setItem(
    'youversion-auth-scope',
    JSON.stringify({
      userId: 'second',
      accessToken: 'second',
      refreshToken: 'refresh-second',
      scope: 'profile read_notes write_notes',
      authorizationId: 'second-grant',
    }),
  );
  pending.reject(Object.assign(new Error('Denied'), { status: 403 }));
  expect(await oldRead).toBe(403);
  expect(config.getOAuthAccessToken('second', 'read_notes')).toBe('second');
  expect(config.refreshToken).toBe('refresh-second');

  authorize('second');
  config.permittedLanguageTags = ['en'];
  const metadata = deferred<{ id: number; language_tag: string }>();
  vi.spyOn(api, 'get').mockReturnValueOnce(metadata.promise);
  read.mockRejectedValue(Object.assign(new Error('Denied'), { status: 403 }));
  const preflight = notes.getNotes({ version_id: 111 }).catch(getHttpStatus);
  const previous = config.getOAuthAuthorizationId('second');
  authorize('second');
  expect(config.getOAuthAuthorizationId('second')).not.toBe(previous);
  metadata.resolve({ id: 111, language_tag: 'en' });
  expect(await preflight).toBe(403);
  expect(config.getOAuthAccessToken('second', 'read_notes')).toBe('second');

  config.permittedLanguageTags = undefined;
  const before401 = config.readOAuthSession();
  read.mockRejectedValueOnce(Object.assign(new Error('Expired token'), { status: 401 }));
  expect(await notes.getNotes().catch(getHttpStatus)).toBe(401);
  expect(config.readOAuthSession()).toEqual(before401);
  const denied = vi.fn();
  const unsubscribe = config.subscribeToAuthSessionChanges(denied);
  const blockedWrite = vi.spyOn(dom.window.Storage.prototype, 'setItem').mockImplementation(() => {
    throw new dom.window.DOMException('Storage full', 'QuotaExceededError');
  });
  expect(await notes.getNotes().catch(getHttpStatus)).toBe(403);
  expect(denied).toHaveBeenCalledWith({ notesAccessLostFor: 'second', notesAccessDenied: true });
  expect(config.getOAuthAccessToken('second', 'read_notes')).toBe('second');
  blockedWrite.mockRestore();
  unsubscribe();
  const current = config.readOAuthSession();
  const finalDenial = deferred<never>();
  read.mockReturnValueOnce(finalDenial.promise);
  const unchanged = notes.getNotes().catch(getHttpStatus);
  config.saveUserInfo({ id: 'second', name: 'Updated profile' });
  finalDenial.reject(Object.assign(new Error('Denied'), { status: 403 }));
  expect(await unchanged).toBe(403);
  expect(config.getOAuthAccessToken('second', 'read_notes')).toBeNull();
  expect(config.getOAuthAccessToken('second', 'write_notes')).toBe('second');
  expect(config.accessToken).toBe(current?.accessToken);
  expect(config.refreshToken).toBe(current?.refreshToken);
  expect(config.tokenExpiryDate?.getTime()).toBe(current?.expiresAt);
});

it('does not revoke the stored grant for another API client configuration', async () => {
  const dom = new JSDOM('', { url: 'https://sdk.example' });
  vi.stubGlobal('window', dom.window);
  const config = YouVersionPlatformConfiguration;
  config.appKey = 'session-app';
  config.apiHost = 'api.youversion.com';
  config.saveUserInfo({ id: 'reader' });
  config.saveAuthData('lat', 'refresh', null, { userId: 'reader', scope: 'read_notes' });
  onTestFinished(() => {
    config.clearAuthTokens();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    dom.window.close();
  });
  for (const settings of [
    { appKey: 'other-app' },
    { appKey: 'session-app', apiHost: 'other.test' },
  ]) {
    const api = new ApiClient(settings);
    vi.spyOn(api, 'getWithStatus').mockRejectedValue(
      Object.assign(new Error('Denied'), { status: 403 }),
    );
    expect(await new NotesClient(api).getNotes().catch(getHttpStatus)).toBe(403);
    expect(config.getOAuthAccessToken('reader', 'read_notes')).toBe('lat');
  }
});

it('preserves a new same-token grant when an earlier initialization refresh fails', async () => {
  const dom = new JSDOM('', { url: 'https://sdk.example' });
  vi.stubGlobal('window', dom.window);
  const config = YouVersionPlatformConfiguration;
  config.appKey = 'session-app';
  config.saveUserInfo({ id: 'reader' });
  const authorize = () =>
    config.saveAuthData('lat', 'refresh', new Date(0), { userId: 'reader', scope: 'read_notes' });
  authorize();
  const pending = deferred<Response>();
  vi.stubGlobal('fetch', () => pending.promise);
  onTestFinished(() => {
    pending.resolve(new Response(null, { status: 500 }));
    config.clearAuthTokens();
    vi.unstubAllGlobals();
    dom.window.close();
  });
  const refresh = YouVersionAPIUsers.refreshTokenIfNeeded();
  authorize();
  pending.resolve(new Response(null, { status: 500 }));
  expect(await refresh).toBe(false);
  expect(config.getOAuthAccessToken('reader', 'read_notes')).toBe('lat');
});
