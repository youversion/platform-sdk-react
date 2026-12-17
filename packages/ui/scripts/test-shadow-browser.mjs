import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--') args.shift();
const shadow = 'shadow-dom,cross-browser';
const fresh = 'shadow-fresh-process';
const recovery = 'shadow-recovery';

function findTaggedStories(tag, directory = 'src') {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return findTaggedStories(tag, path);
    if (!/\.stories\.tsx?$/.test(entry.name)) return [];

    const source = readFileSync(path, 'utf8');
    return source.includes(`'${tag}'`) || source.includes(`"${tag}"`) ? [path] : [];
  });
}

async function run({ tag, exclude = '', files = [] }, slot) {
  const child = spawn('vitest', ['run', ...files, '--project', 'storybook', ...args], {
    stdio: 'inherit',
    env: {
      ...process.env,
      VITEST_STORY_TAG: tag,
      VITEST_STORY_EXCLUDE_TAG: exclude,
      VITEST_SHADOW_SLOT: slot?.toString(),
    },
  });
  const [code, signal] = await once(child, 'close');
  if (code !== 0) {
    console.error(`Failed ${tag} ${files.join(' ')} (${signal ?? code})`);
    process.exitCode = 1;
  }
}

if (args.some((arg) => /\.stories\.tsx?$/.test(arg))) {
  await run({ tag: shadow });
} else {
  const recoveryFiles = findTaggedStories(recovery).sort();
  if (!recoveryFiles.length) throw new Error('No shadow recovery stories found');

  if (process.env.VITEST_BROWSER === 'firefox') {
    // Firefox replaces preview clients between files, resetting runtime MSW handlers.
    // Keep a fresh Vitest process per tagged file, but overlap browser shutdown.
    const freshFiles = findTaggedStories(fresh).sort();
    if (!freshFiles.length) throw new Error('No fresh-process stories found');
    const queue = [
      { tag: shadow, exclude: `${fresh},${recovery}` },
      ...freshFiles.map((file) => ({ tag: fresh, exclude: recovery, files: [file] })),
      ...recoveryFiles.map((file) => ({ tag: recovery, files: [file] })),
    ];

    async function worker(slot) {
      while (queue.length) await run(queue.shift(), slot);
    }
    await Promise.all([worker(1), worker(2), worker(3)]);
  } else {
    await run({ tag: shadow, exclude: recovery });
    await run({ tag: recovery, files: recoveryFiles });
  }
}
