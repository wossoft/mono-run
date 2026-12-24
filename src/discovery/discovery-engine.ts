import type { CancellationToken, WorkspaceFolder } from 'vscode';
import type { ServiceCandidate, ServiceDetector, DiscoveryContext } from '../core';
import { walkDirectory } from './directory-walker';
import type { WalkOptions } from './directory-walker';
import { ManifestIndex } from './manifest-index';
import { NodeDetector } from './node/node-detector';
import { JavaDetector } from './java/java-detector';
import { DotnetDetector } from './dotnet/dotnet-detector';

export class DiscoveryEngine {
  constructor(
    private readonly detectors: readonly ServiceDetector[] = [
      new NodeDetector(),
      new JavaDetector(),
      new DotnetDetector(),
    ],
  ) {}

  async discover(
    workspaceFolder: WorkspaceFolder,
    options: WalkOptions,
    token: CancellationToken,
  ): Promise<readonly ServiceCandidate[]> {
    const index = new ManifestIndex();
    for await (const file of walkDirectory(workspaceFolder.uri.fsPath, options, token)) {
      index.add(file);
    }
    if (token.isCancellationRequested) return [];
    const context: DiscoveryContext = { workspaceFolder, manifestPaths: index.paths };
    const groups = await Promise.all(
      this.detectors.map((detector) => detector.detect(context, token)),
    );
    return token.isCancellationRequested
      ? []
      : groups.flat().sort((a, b) => a.relativeManifestPath.localeCompare(b.relativeManifestPath));
  }
}
