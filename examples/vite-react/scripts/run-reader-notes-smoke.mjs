import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';

const example = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(new URL('../package.json', import.meta.url));
const vite = resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js');
const port = process.env.NOTES_SMOKE_PORT ?? '5176';
const app = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [vite, '--port', port, '--strictPort'], {
  cwd: example,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_YVP_APP_KEY: 'notes-smoke',
    VITE_YVP_API_HOST: 'notes-smoke.example.test',
    VITE_YVP_AUTH_REDIRECT_URL: `${app}/callback/`,
    VITE_YVP_LOCALE: 'en',
  },
});

try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    assert.equal(server.exitCode, null, 'Vite exited before the smoke test started');
    try {
      const response = await fetch(app);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // Vite has not bound its port yet.
    }
    await setTimeout(100);
  }
  assert.ok(ready, 'Vite did not become ready');
  const smoke = spawn(
    process.execPath,
    [fileURLToPath(new URL('./smoke-reader-notes.mjs', import.meta.url)), app],
    { stdio: 'inherit' },
  );
  const code = await new Promise((resolve, reject) => {
    smoke.once('error', reject);
    smoke.once('exit', (code) => resolve(code ?? 1));
  });
  process.exitCode = code;
} finally {
  server.kill();
}
