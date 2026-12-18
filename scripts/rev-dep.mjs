import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

export function reportRevDep(rules) {
  const cwd = resolve(import.meta.dirname, '..');
  const args = ['config', 'run', '--list-all-issues'];
  if (rules) args.push('--rules', rules.join(','));
  const { stdout, status, error } = spawnSync(resolve(cwd, 'node_modules/.bin/rev-dep'), args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 10 * 1024 * 1024,
  });
  if (error) throw error;

  const scanned = [...stdout.matchAll(/Rule: (.+?) \((\d+) files?\)/g)];
  const counts = new Map(scanned.map(([, rule, files]) => [rule, Number(files)]));
  if (!counts.size) throw new Error('rev-dep returned no rule reports');
  for (const rule of rules ?? counts.keys()) {
    if (!counts.get(rule)) throw new Error(`rev-dep scanned no files for ${rule}`);
  }
  process.stdout.write(stdout);

  // Keep rev-dep's full report. Only its section totals are needed for the combined count.
  let count = 0;
  for (const match of stdout.matchAll(/^ *❌ .+ \((\d+)\):/gm)) {
    count += Number(match[1]);
  }
  if (status !== 0 && (status !== 1 || count === 0)) {
    throw new Error(`rev-dep failed without a complete report (exit ${status})`);
  }
  return count;
}
