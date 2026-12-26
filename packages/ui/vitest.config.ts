import { defineConfig, defineProject } from 'vitest/config';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dirname = path.dirname(fileURLToPath(import.meta.url));

const browserName = process.env.VITEST_BROWSER ?? 'chromium';
if (!['chromium', 'firefox', 'webkit', 'safari'].includes(browserName)) {
  throw new Error(`Unsupported VITEST_BROWSER: ${browserName}`);
}
const isSafari = browserName === 'safari';
const browserProvider = isSafari
  ? (await import('@vitest/browser-webdriverio')).webdriverio()
  : playwright({
      // Firefox can keep a stale MSW service worker across Vitest preview frames.
      // Fresh processes have one file each. Keep MSW's worker there so it can
      // intercept stylesheet links, which bypass the fetch/XHR fallback.
      launchOptions:
        browserName === 'firefox' && process.env.VITEST_STORY_TAG !== 'shadow-fresh-process'
          ? { firefoxUserPrefs: { 'dom.serviceWorkers.enabled': false } }
          : undefined,
    });
const storyTags = (process.env.VITEST_STORY_TAG ?? 'integration').split(',');
const excludedStoryTags = (process.env.VITEST_STORY_EXCLUDE_TAG ?? '').split(',').filter(Boolean);
const discoveryOnly = process.env.VITEST_STORY_DISCOVERY === '1';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    maxWorkers: 4,
    setupFiles: './src/test/setup.ts',
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      reportsDirectory: './coverage',
    },
    projects: [
      // Unit tests project
      defineProject({
        // __YV_STYLES__ is normally injected by tsup at build time (see tsup.config.ts).
        // Tests run against source files directly, so we define it as empty here
        // to prevent ReferenceError when <YvStyles /> renders during tests.
        define: {
          __YV_STORYBOOK_VITEST__: 'false',
          __YV_STYLES__: '""',
          __YV_COMPONENT_STYLES__: '""',
          __YV_READER_STYLES__: '""',
        },
        resolve: {
          alias: {
            '@': path.join(dirname, 'src'),
          },
        },
        test: {
          name: 'unit',
          // Avoid browser-project contention exhausting the unit-test budget.
          sequence: { groupOrder: 0 },
          environment: 'jsdom',
          setupFiles: './src/test/setup.ts',
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: ['**/*.stories.{ts,tsx}', 'node_modules/**'],
        },
      }),
      // Storybook integration tests project
      defineProject({
        define: {
          __YV_STORYBOOK_VITEST__: 'true',
        },
        plugins: [
          storybookTest({
            // The location of your Storybook config, main.js|ts
            configDir: path.join(dirname, '.storybook'),
            // This should match your package.json script to run Storybook
            // The --ci flag will skip prompts and not open a browser
            storybookScript: 'pnpm storybook --no-open',
            tags: {
              include: storyTags,
              ...(excludedStoryTags.length > 0 ? { exclude: excludedStoryTags } : {}),
            },
          }),
        ],
        test: {
          name: 'storybook',
          maxWorkers: browserName === 'firefox' ? 1 : undefined,
          sequence: { groupOrder: 1 },
          // Increase timeouts for CI stability
          testTimeout: 60000, // 60 seconds for test execution
          hookTimeout: 30000, // 30 seconds for setup/teardown hooks
          // Enable browser mode
          browser: {
            enabled: !discoveryOnly,
            provider: browserProvider,
            commands: {
              setReducedMotion: ({ page }, reducedMotion: 'reduce' | 'no-preference' | null) =>
                page.emulateMedia({ reducedMotion }),
            },
            // SafariDriver controls the installed Safari application and does not
            // provide a headless mode. CI browsers remain headless Playwright.
            headless: !isSafari,
            instances: [
              isSafari
                ? { browser: 'safari' }
                : { browser: browserName as 'chromium' | 'firefox' | 'webkit' },
            ],
          },
          setupFiles: discoveryOnly ? [] : ['./.storybook/vitest.setup.ts'],
        },
      }),
    ],
  },
});
