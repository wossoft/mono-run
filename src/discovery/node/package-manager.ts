import path from 'node:path';
import type { NodePackageManager } from '../../core';
import { ancestors, isFile } from '../manifest-index';

const locks: [string, NodePackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lockb', 'bun'],
  ['bun.lock', 'bun'],
  ['package-lock.json', 'npm'],
];

export async function resolvePackageManager(
  dir: string,
  root: string,
  field?: unknown,
  lockCache = new Map<string, NodePackageManager | undefined>(),
): Promise<NodePackageManager> {
  const manager = typeof field === 'string' ? field.split('@')[0] : undefined;
  if (manager === 'npm' || manager === 'pnpm' || manager === 'bun' || manager === 'yarn')
    return manager;
  for (const base of ancestors(dir, root)) {
    if (!lockCache.has(base)) {
      const present = await Promise.all(locks.map(([file]) => isFile(path.join(base, file))));
      lockCache.set(base, locks.find((_, i) => present[i])?.[1]);
    }
    const match = lockCache.get(base);
    if (match) return match;
  }
  return 'npm';
}
