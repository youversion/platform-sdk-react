import { YouVersionPlatformConfiguration } from './YouVersionPlatformConfiguration';

/**
 * Resolves the auth token from an explicit `accessToken` or the ambient platform
 * configuration. Shared by the service clients (highlights, data exchange) so
 * they resolve the token identically.
 *
 * The implicit fallback reads from `YouVersionPlatformConfiguration`, which is
 * backed by browser `localStorage` and safely resolves to `null` in any
 * environment without a usable store (React Native, Node.js tests, SSR): those
 * callers must pass `accessToken` explicitly rather than relying on this fallback.
 *
 * @param accessToken - The signed-in user's OAuth access token. If omitted, the SDK uses
 *   the token it stored during browser sign-in.
 * @param action Human-readable action for the error message tail (e.g.
 *   `'accessing highlights'`), rendered as
 *   `...sign in before <action>.`
 * @throws Error if no token is available.
 */
export function resolveAuthToken(accessToken: string | undefined, action: string): string {
  if (accessToken) {
    return accessToken;
  }
  const token = YouVersionPlatformConfiguration.accessToken;
  if (!token) {
    throw new Error(`Authentication required. Please provide a token or sign in before ${action}.`);
  }
  return token;
}
