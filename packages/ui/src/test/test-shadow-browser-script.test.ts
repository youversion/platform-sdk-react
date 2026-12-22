import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';

function runShadowBrowser(browser: string, args: string[], failTag = '') {
  const directory = mkdtempSync(join(tmpdir(), 'shadow-browser-script-'));
  onTestFinished(() => rmSync(directory, { force: true, recursive: true }));
  const logPath = join(directory, 'vitest.log');
  const fakeVitestPath = join(directory, 'vitest');
  const scriptPath = join(
    dirname(fileURLToPath(import.meta.url)),
    '../../scripts/test-shadow-browser.mjs',
  );

  const storiesDirectory = join(directory, 'src/components');
  mkdirSync(storiesDirectory, { recursive: true });
  writeFileSync(
    join(storiesDirectory, 'reader.stories.tsx'),
    "tags: ['shadow-recovery', 'shadow-fresh-process']\n",
  );
  writeFileSync(join(storiesDirectory, 'card.stories.tsx'), "tags: ['shadow-recovery']\n");
  writeFileSync(join(storiesDirectory, 'future.stories.tsx'), "tags: ['shadow-recovery']\n");
  writeFileSync(
    fakeVitestPath,
    `#!/bin/sh
printf '%s\\t%s\\t%s\\t%s\\n' "$VITEST_SHADOW_SLOT" "$VITEST_STORY_TAG" "$VITEST_STORY_EXCLUDE_TAG" "$*" >> "$VITEST_LOG"
if [ -n "$VITEST_SHADOW_SLOT" ]; then
  # Hold the first batch until three children have started, even on a busy runner.
  echo start >> "$VITEST_LOG.events"
  attempts=0
  while [ "$(grep -c '^start$' "$VITEST_LOG.events")" -lt 3 ] && [ "$attempts" -lt 100 ]; do
    sleep 0.01
    attempts=$((attempts + 1))
  done
  echo finish >> "$VITEST_LOG.events"
fi
test "$VITEST_STORY_TAG" != "$FAIL_TAG"
`,
  );
  chmodSync(fakeVitestPath, 0o755);

  const { status } = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: directory,
    env: {
      ...process.env,
      PATH: `${directory}:${dirname(process.execPath)}:/usr/bin:/bin`,
      VITEST_BROWSER: browser,
      VITEST_LOG: logPath,
      FAIL_TAG: failTag,
    },
  });

  const lines = readFileSync(logPath, 'utf8').trimEnd().split('\n');
  return {
    status,
    logPath,
    slots: new Set(lines.map((line) => line.split('\t')[0])),
    invocations: lines.map((line) => line.slice(line.indexOf('\t') + 1)),
  };
}

it('keeps Firefox story isolation when forwarding option-only Vitest arguments', () => {
  const { status, slots, invocations, logPath } = runShadowBrowser('firefox', [
    '--',
    '--reporter=dot',
  ]);
  expect(status).toBe(0);
  expect(slots).toEqual(new Set(['1', '2', '3']));
  let active = 0;
  let peak = 0;
  for (const event of readFileSync(`${logPath}.events`, 'utf8').trim().split('\n')) {
    active += event === 'start' ? 1 : -1;
    peak = Math.max(peak, active);
  }
  expect(peak).toBe(3);
  expect(active).toBe(0);
  expect(invocations.sort()).toEqual(
    [
      'shadow-dom,cross-browser\tshadow-fresh-process,shadow-recovery\trun --project storybook --reporter=dot',
      'shadow-fresh-process\tshadow-recovery\trun src/components/reader.stories.tsx --project storybook --reporter=dot',
      'shadow-recovery\t\trun src/components/card.stories.tsx --project storybook --reporter=dot',
      'shadow-recovery\t\trun src/components/future.stories.tsx --project storybook --reporter=dot',
      'shadow-recovery\t\trun src/components/reader.stories.tsx --project storybook --reporter=dot',
    ].sort(),
  );
});

it('fails the Firefox run if an isolated process fails while others succeed', () => {
  const { status, invocations } = runShadowBrowser('firefox', [], 'shadow-fresh-process');
  expect(status).toBe(1);
  expect(invocations).toHaveLength(5);
});

it('limits the WebKit recovery pass to discovered files', () => {
  const { status, invocations } = runShadowBrowser('webkit', []);
  expect(status).toBe(0);
  expect(invocations).toEqual([
    'shadow-dom,cross-browser\tshadow-recovery\trun --project storybook',
    'shadow-recovery\t\trun src/components/card.stories.tsx src/components/future.stories.tsx src/components/reader.stories.tsx --project storybook',
  ]);
});

it('runs an explicit story filter once without partitioning', () => {
  const { status, invocations } = runShadowBrowser('firefox', [
    'src/components/reader.stories.tsx',
  ]);
  expect(status).toBe(0);
  expect(invocations).toEqual([
    'shadow-dom,cross-browser\t\trun --project storybook src/components/reader.stories.tsx',
  ]);
});
