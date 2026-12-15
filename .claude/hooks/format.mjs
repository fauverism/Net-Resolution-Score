#!/usr/bin/env node
// PostToolUse hook: formats the file Claude just wrote or edited with the project's Prettier,
// so formatting never has to be fixed by hand or in a follow-up commit.
// Reads the hook payload on stdin; silent and non-blocking on anything it can't format.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', () => {
  let file;
  try {
    file = JSON.parse(input)?.tool_input?.file_path;
  } catch {
    return;
  }
  const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  if (!file || !existsSync(file)) return;
  const rel = path.relative(root, path.resolve(file));
  if (rel.startsWith('..') || rel.includes('node_modules')) return; // only this repo's files
  if (!/\.(ts|tsx|js|mjs|cjs|json|css|md|ya?ml|html)$/.test(rel)) return;
  spawnSync('npx', ['--no-install', 'prettier', '--write', '--ignore-unknown', rel], {
    cwd: root,
    stdio: 'ignore',
    timeout: 20_000,
  });
});
