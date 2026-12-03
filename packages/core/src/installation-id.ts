import { getLocalStorage, setStorageItem } from './web-storage';

// Separate from YouVersionPlatformConfiguration so ApiClient bundles stay small.
let installationId = '';

function getOrSetInstallationId(): string {
  const storage = getLocalStorage();
  // An unpersisted ID would be per process, shared by every SSR user.
  if (!storage) {
    return '';
  }

  const existingId = storage.getItem('x-yvp-installation-id');
  if (existingId) {
    return existingId;
  }

  const newId = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `yvp-${new Date().toISOString()}-${Math.random().toString(36).slice(2, 10)}`;
  // Writes can fail even when storage exists (Safari private mode).
  return setStorageItem(storage, 'x-yvp-installation-id', newId) ? newId : '';
}

export function getInstallationId(): string {
  if (!installationId) {
    installationId = getOrSetInstallationId();
  }
  return installationId;
}

export function setInstallationId(value: string | null): void {
  installationId = value || getOrSetInstallationId();
}
