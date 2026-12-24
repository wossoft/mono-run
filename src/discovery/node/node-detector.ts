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

export class NodeDetector implements ServiceDetector {
  readonly language = 'node';
  async detect(context: DiscoveryContext, token: CancellationToken) {
    const root = context.workspaceFolder.uri.fsPath;
    const results: ServiceCandidate[] = [];
    const lockCache = new Map<string, NodePackageManager | undefined>();
    for (const file of projectFiles(context, this.language)) {
      if (token.isCancellationRequested) break;
      const pkg = await readJsonc(file);
      if (!pkg?.scripts || typeof pkg.scripts !== 'object' || Array.isArray(pkg.scripts)) continue;
      const selected = selectScript(pkg.scripts as Record<string, unknown>, {
        hasBin: Boolean(pkg.bin),
        hasServiceDeps: hasServiceDependencies(pkg),
      });
      if (!selected) continue;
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
        kind: selected.kind,
        projectDir,
        launch: { executable: packageManager, args: ['run', selected.script], cwd: projectDir },
        runtime: { language: this.language, packageManager, script: selected.script },
        endpointHints: selected.endpointHints,
        confidence: selected.confidence,
        diagnostics: [],
      });
    }
    return results;
  }
}
