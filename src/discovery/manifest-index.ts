import path from 'node:path';
import { lstat, readFile } from 'node:fs/promises';
// The UMD entry leaves relative require() calls unresolved in the extension bundle.
import { parse } from 'jsonc-parser/lib/esm/main';
import { normalizePosixPath } from '../core';
import type { DiscoveryContext, ServiceLanguage } from '../core';

const manifests = new Map<string, ServiceLanguage>([
  ['package.json', 'node'],
  ['pom.xml', 'java'],
  ['build.gradle', 'java'],
  ['build.gradle.kts', 'java'],
  ['settings.gradle', 'java'],
  ['settings.gradle.kts', 'java'],
]);

export function manifestLanguage(file: string): ServiceLanguage | undefined {
  const name = path.basename(file);
  return /\.csproj$/i.test(name) ? 'dotnet' : manifests.get(name);
}

export class ManifestIndex {
  readonly paths: string[] = [];
  add(file: string) {
    if (manifestLanguage(file)) this.paths.push(normalizePosixPath(file));
  }
}

export function projectFiles(context: DiscoveryContext, language: ServiceLanguage) {
  const root = context.workspaceFolder.uri.fsPath;
  return context.manifestPaths
    .filter((file) => manifestLanguage(file) === language)
    .map((file) => path.resolve(root, file));
}

export function* ancestors(dir: string, root: string) {
  while (true) {
    const relative = path.relative(root, dir);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
      return;
    yield dir;
    if (!relative) return;
    dir = path.dirname(dir);
  }
}

export async function isFile(file: string) {
  return (await lstat(file).catch(() => undefined))?.isFile() ?? false;
}

// Optional metadata can disappear during a refresh. Avoid reading devices or oversized files.
export async function readText(file: string, limit = 2 * 1024 * 1024): Promise<string | undefined> {
  const stat = await lstat(file).catch(() => undefined);
  if (!stat?.isFile() || stat.size > limit) return;
  return readFile(file, 'utf8').catch(() => undefined);
}

export async function readJsonc(file: string): Promise<Record<string, unknown> | undefined> {
  const text = await readText(file);
  if (!text) return;
  try {
    const value = parse(text.replace(/^\uFEFF/, ''), undefined, { allowTrailingComma: true });
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // A deeply nested or malformed manifest must not abort the workspace scan.
  }
}
