import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const browserTest = mode === 'e2e';
  const rootEnvPath = path.resolve(__dirname, '../..', '.env');
  const rootEnv =
    !browserTest && existsSync(rootEnvPath) ? parseEnv(readFileSync(rootEnvPath, 'utf8')) : {};
  const packageEnv = browserTest ? {} : loadEnv(mode, __dirname, 'VITE_');
  const exposedEnv = browserTest
    ? {
        VITE_YVP_LOCALE: process.env.PLAYWRIGHT_IMAGE_LOCALE ?? 'en',
        VITE_YVP_APP_KEY: 'browser-test',
        VITE_YVP_API_HOST: 'api.youversion.test',
        VITE_YVP_API_TIMEOUT_MS: '60000',
        VITE_YVP_VIDEO_ORGANIZATION_ID: '11111111-2222-4333-8444-555555555555',
      }
    : {
        ...Object.fromEntries(Object.entries(rootEnv).filter(([name]) => name.startsWith('VITE_'))),
        ...packageEnv,
        // Explicit prefixed or generic process variables win, then legacy package-local
        // values, then the root .env fallback.
        VITE_YVP_APP_KEY: [
          process.env.VITE_YVP_APP_KEY,
          process.env.YVP_APP_KEY,
          packageEnv.VITE_YVP_APP_KEY,
          rootEnv.VITE_YVP_APP_KEY,
          rootEnv.YVP_APP_KEY,
        ].find((key) => key?.trim()),
        VITE_YVP_API_HOST:
          process.env.VITE_YVP_API_HOST ??
          process.env.YVP_API_HOST ??
          packageEnv.VITE_YVP_API_HOST ??
          rootEnv.VITE_YVP_API_HOST ??
          rootEnv.YVP_API_HOST,
        VITE_YVP_VIDEO_ORGANIZATION_ID:
          process.env.VITE_YVP_VIDEO_ORGANIZATION_ID ??
          process.env.YVP_VIDEO_ORGANIZATION_ID ??
          packageEnv.VITE_YVP_VIDEO_ORGANIZATION_ID ??
          rootEnv.VITE_YVP_VIDEO_ORGANIZATION_ID ??
          rootEnv.YVP_VIDEO_ORGANIZATION_ID,
      };
  const definedEnv = Object.fromEntries(
    Object.entries(exposedEnv)
      .filter((entry): entry is [string, string] => entry[1] !== undefined)
      .map(([name, value]) => [`import.meta.env.${name}`, JSON.stringify(value)]),
  );

  return {
    base: browserTest ? '/' : (process.env.VITE_BASE_PATH ?? '/'),
    envDir: browserTest ? false : undefined,
    envPrefix: browserTest ? [] : 'VITE_',
    define: definedEnv,
    plugins: [react(), tailwindcss()],
    server: { host: '127.0.0.1' },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
  };
});
