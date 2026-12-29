import path from 'node:path';
import type { CancellationToken } from 'vscode';
import { normalizePosixPath, buildRelativeServiceId } from '../../core';
import type {
  DiscoveryContext,
  ServiceDetector,
  ServiceCandidate,
  NodePackageManager,
} from '../../core';
import { projectFiles, readJsonc } from '../manifest-index';
import { resolvePackageManager } from './package-manager';
import { selectScript } from './script-classifier';

const SERVICE_FRAMEWORK_DEPS = new Set([
  'express',
  'fastify',
  'koa',
  'hono',
  'elysia',
  '@nestjs/core',
  'next',
  'nuxt',
  'vite',
  'astro',
  '@angular/cli',
  'wrangler',
  'socket.io',
  '@remix-run/dev',
  '@sveltejs/kit',
  'strapi',
  '@strapi/strapi',
]);

function hasServiceDependencies(pkg: Record<string, unknown>): boolean {
  for (const field of ['dependencies', 'devDependencies'] as const) {
    const map = pkg[field];
    if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
    for (const dep of Object.keys(map)) {
      if (SERVICE_FRAMEWORK_DEPS.has(dep)) return true;
    }
  }
  return false;
}

export function extractPackageScripts(
  pkg: Record<string, unknown> | undefined,
): Record<string, string> | undefined {
  if (!pkg?.scripts || typeof pkg.scripts !== 'object' || Array.isArray(pkg.scripts)) {
    return undefined;
  }
  const scripts: Record<string, string> = {};
  for (const [name, value] of Object.entries(pkg.scripts as Record<string, unknown>)) {
    if (typeof value === 'string' && value.trim()) {
      scripts[name] = value;
    }
  }
  return Object.keys(scripts).length > 0 ? scripts : undefined;
}

export class NodeDetector implements ServiceDetector {
  readonly language = 'node';
  async detect(context: DiscoveryContext, token: CancellationToken) {
    const root = context.workspaceFolder.uri.fsPath;
    const results: ServiceCandidate[] = [];
    const lockCache = new Map<string, NodePackageManager | undefined>();
    for (const file of projectFiles(context, this.language)) {
      if (token.isCancellationRequested) break;
      const pkg = await readJsonc(file);
      const scripts = extractPackageScripts(pkg);
      if (!scripts || !pkg) continue;
      const selected = selectScript(scripts, {
        hasBin: Boolean(pkg.bin),
        hasServiceDeps: hasServiceDependencies(pkg),
      });
      const projectDir = path.dirname(file);
      const relativeManifestPath = normalizePosixPath(path.relative(root, file));
      const packageManager = await resolvePackageManager(
        projectDir,
        root,
        pkg.packageManager,
        lockCache,
      );
      results.push({
        relativeId: buildRelativeServiceId(this.language, relativeManifestPath),
        relativeManifestPath,
        name:
          typeof pkg.name === 'string' && pkg.name.trim() ? pkg.name : path.basename(projectDir),
        language: this.language,
        kind: selected?.kind ?? 'application',
        projectDir,
        runnable: Boolean(selected),
        launch: {
          executable: packageManager,
          args: selected ? ['run', selected.script] : [],
          cwd: projectDir,
        },
        runtime: {
          language: this.language,
          packageManager,
          script: selected?.script,
          scripts,
        },
        endpointHints: selected?.endpointHints ?? [],
        confidence: selected?.confidence ?? 'medium',
        diagnostics: [],
      });
    }
    return results;
  }
}
