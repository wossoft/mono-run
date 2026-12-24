import path from 'node:path';
import ignore from 'ignore';
import picomatch from 'picomatch';
import { readText } from './manifest-index';

const excluded = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.output',
  'out',
  'target',
  'bin',
  'obj',
  '.gradle',
  '.idea',
  '.vscode',
  '.nx',
  '.angular',
  '.turbo',
  '.pnpm-store',
  '.omx',
  'coverage',
  'vendor',
  '__pycache__',
  '.venv',
  'templates',
  'template',
  'scaffolds',
  'boilerplate',
  'fixtures',
  '__fixtures__',
]);

export class IgnoreRules {
  private readonly matches: ((input: string) => boolean)[] = [];
  constructor(patterns: readonly string[] = []) {
    for (const pattern of patterns) {
      if (typeof pattern !== 'string' || !pattern) continue;
      try {
        this.matches.push(picomatch(pattern.replace(/^\.\//, ''), { dot: true, nonegate: true }));
      } catch {
        /* Ignore a malformed glob without dropping other exclusions. */
      }
    }
  }

  async withGitignore(dir: string, base: string, parent?: GitRules): Promise<GitRules | undefined> {
    const contents = await readText(path.join(dir, '.gitignore'));
    return contents
      ? { base: base ? base + '/' : '', rules: ignore().add(contents), parent }
      : parent;
  }

  ignores(relative: string, directory: boolean, layer?: GitRules): boolean {
    if (directory && excluded.has(path.posix.basename(relative))) return true;
    const target = directory ? relative + '/' : relative;
    if (this.matches.some((match) => match(relative) || (directory && match(target)))) return true;
    // A nested rule may negate an ancestor rule for a file in a visible directory.
    for (let current = layer; current; current = current.parent) {
      const result = current.rules.test(target.slice(current.base.length));
      if (result.ignored || result.unignored) return result.ignored;
    }
    return false;
  }
}

export interface GitRules {
  base: string;
  rules: ReturnType<typeof ignore>;
  parent?: GitRules;
}
