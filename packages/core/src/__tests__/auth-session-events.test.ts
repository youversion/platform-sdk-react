import { expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { YouVersionPlatformConfiguration } from '../YouVersionPlatformConfiguration';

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
