import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { CancellationToken } from 'vscode';
import { IgnoreRules } from './ignore-rules';
import type { GitRules } from './ignore-rules';

export interface WalkOptions {
  maxDepth?: number;
  maxFiles?: number;
  respectGitignore?: boolean;
  exclude?: readonly string[];
}

export async function* walkDirectory(
  root: string,
  options: WalkOptions,
  token: CancellationToken,
): AsyncGenerator<string> {
  const rules = new IgnoreRules(options.exclude);
  let remaining = options.maxFiles ?? 100_000;
  async function* visit(base: string, depth: number, parent?: GitRules): AsyncGenerator<string> {
    if (token.isCancellationRequested || remaining <= 0) return;
    const dir = path.join(root, base);
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const layer =
      options.respectGitignore !== false &&
      entries.some((e) => e.name === '.gitignore' && e.isFile())
        ? await rules.withGitignore(dir, base, parent)
        : parent;
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (token.isCancellationRequested || remaining <= 0) return;
      if (entry.isSymbolicLink()) continue;
      const relative = base ? base + '/' + entry.name : entry.name;
      if (rules.ignores(relative, entry.isDirectory(), layer)) continue;
      if (entry.isDirectory()) {
        if (depth < (options.maxDepth ?? 6)) yield* visit(relative, depth + 1, layer);
      } else if (entry.isFile()) {
        remaining--;
        yield relative;
      }
    }
  }
  yield* visit('', 0);
}
