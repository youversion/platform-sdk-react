#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reportRevDep } from './rev-dep.mjs';

function reportKnip(workspaces) {
  const cwd = resolve(import.meta.dirname, '..');
  const args = ['--reporter', 'json', '--no-exit-code'];
  for (const workspace of workspaces ?? []) args.push('--workspace', workspace);
  const output = execFileSync(resolve(cwd, 'node_modules/.bin/knip'), args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  let count = 0;
  for (const { file, ...categories } of JSON.parse(output).issues) {
    for (const [category, findings] of Object.entries(categories)) {
      for (const finding of findings) {
        const entries = Array.isArray(finding) ? finding : [finding];
        const names = entries.map(({ name }) => name).join(' | ');
        const line = entries[0].line;
        console.log(`${category}: ${names}  ${file}${line ? `:${line}` : ''}`);
        count++;
      }
    }
  }
  console.log(`Knip (${workspaces?.join(', ') ?? 'whole repository'}): ${count} findings`);
  return count;
}

export function analyze(selection) {
  // The sample has no rev-dep rule. The lint plugin belongs to the root Knip workspace.
  const rules = selection?.filter((path) => path !== 'examples/vite-react');
  const workspaces = selection?.filter((path) => path !== 'tools/oxlint');
  const revDep = rules?.length === 0 ? 0 : reportRevDep(rules);
  const knip = workspaces?.length === 0 ? 0 : reportKnip(workspaces);
  console.log(`Total findings: ${revDep + knip}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) analyze();
