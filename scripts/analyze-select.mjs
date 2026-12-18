import { analyze } from './analyze.mjs';
// ── Restore terminal on unexpected exit ──

process.on('SIGINT', () => {
  try {
    process.stdin.setRawMode(false);
  } catch {}
  process.stdin.pause();
  console.log('\nCancelled.');
  process.exit(0);
});

// ── Interactive multi-select using raw terminal input ──

function multiSelect(choices) {
  return new Promise((resolvePromise) => {
    const selected = new Set();
    let cursor = 0;

    const render = () => {
      if (render.drawn) {
        process.stdout.write(`\x1B[${choices.length}A`);
      }
      for (let i = 0; i < choices.length; i++) {
        const check = selected.has(i) ? '\x1B[36m◉\x1B[0m' : '○';
        const pointer = i === cursor ? '\x1B[36m❯\x1B[0m' : ' ';
        const label = i === cursor ? `\x1B[1m${choices[i]}\x1B[0m` : choices[i];
        process.stdout.write(`\x1B[2K${pointer} ${check} ${label}\n`);
      }
      render.drawn = true;
    };

    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');

    console.log(
      '\nAnalyze — select packages to check\n' +
        '(↑↓ Navigate,  ␣ Space to select item, ⏎ Enter to confirm)\n',
    );
    render();

    const onData = (key) => {
      // Ctrl-C
      if (key === '\x03') {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.removeListener('data', onData);
        console.log('\nCancelled.');
        process.exit(0);
      }

      // Enter
      if (key === '\r' || key === '\n') {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.removeListener('data', onData);
        console.log();
        resolvePromise([...selected]);
        return;
      }

      // Space — toggle
      if (key === ' ') {
        if (selected.has(cursor)) {
          selected.delete(cursor);
        } else {
          selected.add(cursor);
        }
        render();
        return;
      }

      // Arrow keys (escape sequences)
      if (key === '\x1B[A' || key === 'k') {
        cursor = (cursor - 1 + choices.length) % choices.length;
        render();
      } else if (key === '\x1B[B' || key === 'j') {
        cursor = (cursor + 1) % choices.length;
        render();
      }
    };

    process.stdin.on('data', onData);
  });
}

// ── Main ──

const CHOICES = [
  'packages/core',
  'packages/hooks',
  'packages/ui',
  'tools/oxlint',
  'examples/vite-react',
];
let indices = [];
while (indices.length === 0) {
  indices = await multiSelect(CHOICES);
  if (indices.length === 0) {
    console.log('No packages selected — press the space bar to select at least one item.\n');
  }
}

analyze(indices.map((i) => CHOICES[i]));
