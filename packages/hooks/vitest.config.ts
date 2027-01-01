import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const packageVersion = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8'),
).version as string;

export default defineConfig({
  plugins: [react()],
  define: {
    __SDK_PACKAGE_VERSION__: JSON.stringify(packageVersion),
  },
  test: {
    env: { TZ: 'UTC' }, // Pin to UTC so date-arithmetic tests are timezone-independent
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
    mockReset: true,
    unstubGlobals: true,
    exclude: ['**/dist/**', '**/node_modules/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      reportsDirectory: './coverage',
      all: true,
      include: ['src/**/*.{ts,tsx}'],
    },
  },
});
