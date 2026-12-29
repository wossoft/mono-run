import path from 'node:path';
import type { CancellationToken } from 'vscode';
import { buildRelativeServiceId, normalizePosixPath } from '../../core';
import type {
  ServiceCandidate,
  ServiceDetector,
  DiscoveryContext,
  RuntimeDescriptor,
} from '../../core';
import { projectFiles } from '../manifest-index';
import { parseCsproj } from './csproj-parser';
import { readLaunchSettings } from './launch-settings';

type DotnetRuntime = Extract<RuntimeDescriptor, { language: 'dotnet' }>;

export function dotnetArgs(runtime: DotnetRuntime) {
  const args = ['run', '--project', runtime.projectFile];
  if (runtime.launchProfile) args.push('--launch-profile', runtime.launchProfile);
  if (runtime.framework) args.push('-f', runtime.framework);
  return args;
}

export class DotnetDetector implements ServiceDetector {
  readonly language = 'dotnet';
  async detect(context: DiscoveryContext, token: CancellationToken) {
    const root = context.workspaceFolder.uri.fsPath;
    const results: ServiceCandidate[] = [];
    for (const projectFile of projectFiles(context, this.language)) {
      if (token.isCancellationRequested) break;
      const project = await parseCsproj(projectFile).catch(() => undefined);
      if (!project) continue;
      const projectDir = path.dirname(projectFile);
      const { launchProfile, endpointHints } = await readLaunchSettings(projectDir);
      const framework = project.frameworks.length > 1 ? project.frameworks[0] : undefined;
      const runtime: DotnetRuntime = {
        language: this.language,
        projectFile,
        launchProfile,
        framework,
      };
      const relativeManifestPath = normalizePosixPath(path.relative(root, projectFile));
      results.push({
        relativeId: buildRelativeServiceId(this.language, relativeManifestPath),
        relativeManifestPath,
        name: path.parse(projectFile).name,
        language: this.language,
        kind: project.kind,
        projectDir,
        runnable: true,
        launch: { executable: 'dotnet', args: dotnetArgs(runtime), cwd: projectDir },
        runtime,
        endpointHints,
        confidence: project.kind === 'application' ? 'medium' : 'high',
        diagnostics: [],
      });
    }
    return results;
  }
}
