import { ApiClient, getHttpStatus } from '@youversion/platform-react-ui';
import { API_TIMEOUT_MS } from './api-timeout';

export function createApiClient(): ApiClient {
  const appKey = import.meta.env.VITE_YVP_APP_KEY?.trim();
  if (!appKey) {
    throw new Error('Missing VITE_YVP_APP_KEY (set YVP_APP_KEY in the monorepo root .env)');
  }
  const apiHost = import.meta.env.VITE_YVP_API_HOST ?? 'api.youversion.com';
  return new ApiClient({ appKey, apiHost, timeout: API_TIMEOUT_MS });
}

export function formatCaughtError(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  const status = getHttpStatus(cause);
  return status != null ? `HTTP ${status}: ${message}` : message;
}
