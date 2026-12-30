import { setProjectAnnotations } from '@storybook/react-vite';
import { afterAll, beforeEach } from 'vitest';
import { server } from 'vitest/browser';
import { isExpectedFontStylesheetEvent } from '../src/test/storybook-font-stylesheet';
import * as previewAnnotations from './preview';

const _annotations = setProjectAnnotations([previewAnnotations]);

// Play functions assert English copy, and YouVersionProvider syncs the UI to
// navigator.languages on mount. Without this pin, a machine whose browser prefers
// a locale we ship (ko/tr/zh/fr/es) renders that bundle and every text assertion fails.
Object.defineProperty(navigator, 'languages', {
  value: ['en-US', 'en'],
  configurable: true,
});
Object.defineProperty(navigator, 'language', {
  value: 'en-US',
  configurable: true,
});

// React's precedence stylesheet resource rejects with the browser's generic
// load Event when the optional Fonts API sheet is unavailable. Firefox exposes
// that expected asset failure as an unhandled rejection; keep only that known
// request from masking the story assertions.
globalThis.addEventListener('unhandledrejection', (event) => {
  if (event.reason instanceof Event && isExpectedFontStylesheetEvent(event.reason)) {
    event.preventDefault();
  }
});

// Firefox can keep the previous preview's MSW registration across files.
// Retire it before the next preview starts so native image and CSS loads stay mocked.
if (server.browser === 'firefox') {
  afterAll(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return;
    const worker = registration.active ?? registration.waiting ?? registration.installing;
    if (worker?.scriptURL === new URL('/mockServiceWorker.js', location.href).href) {
      await registration.unregister();
    }
  });
}

beforeEach(() => {
  localStorage?.clear?.();
  sessionStorage?.clear?.();
});
