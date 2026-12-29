import type * as vscode from 'vscode';

export type ServiceId = string;
export type RelativeServiceId = string;
export type RunId = string;

export type ServiceLanguage = 'node' | 'java' | 'dotnet';

export type ServiceKind = 'web' | 'worker' | 'application';

export type RuntimeMode = 'run' | 'debug';

export interface CommandSpec {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | null>>;
}

export interface EndpointHint {
  readonly port: number;
  readonly protocol?: 'http' | 'https' | 'tcp';
  readonly host?: string;
}

export interface ServiceTask {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly command: CommandSpec;
}

export type NodePackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export type RuntimeDescriptor =
  | {
      readonly language: 'node';
      readonly packageManager: NodePackageManager;
      readonly script?: string;
      readonly scripts?: Readonly<Record<string, string>>;
    }
  | {
      readonly language: 'java';
      readonly buildTool: 'maven' | 'gradle';
      readonly buildRoot: string;
      readonly modulePath?: string;
      readonly task: string;
      readonly mainClass?: string;
    }
  | {
      readonly language: 'dotnet';
      readonly projectFile: string;
      readonly framework?: string;
      readonly launchProfile?: string;
    };

export interface ServiceDefinition {
  readonly id: ServiceId;
  readonly relativeId: RelativeServiceId;

  readonly workspaceFolder: vscode.WorkspaceFolder;
  readonly relativeManifestPath: string;

  readonly name: string;
  readonly language: ServiceLanguage;
  readonly kind: ServiceKind;

  readonly projectDir: string;
  readonly runnable: boolean;
  readonly launch: CommandSpec;
  readonly runtime: RuntimeDescriptor;

  readonly endpointHints: readonly EndpointHint[];

  readonly source: 'discovered' | 'overridden' | 'custom';
  readonly confidence: 'high' | 'medium';
  readonly diagnostics: readonly string[];
}

export interface ServiceCandidate {
  readonly relativeId: RelativeServiceId;
  readonly relativeManifestPath: string;
  readonly name: string;
  readonly language: ServiceLanguage;
  readonly kind: ServiceKind;
  readonly projectDir: string;
  readonly runnable: boolean;
  readonly launch: CommandSpec;
  readonly runtime: RuntimeDescriptor;
  readonly endpointHints: readonly EndpointHint[];
  readonly confidence: 'high' | 'medium';
  readonly diagnostics: readonly string[];
}

export interface DiscoveryContext {
  readonly workspaceFolder: vscode.WorkspaceFolder;
  readonly manifestPaths: readonly string[];
}

export interface ServiceDetector {
  readonly language: ServiceLanguage;

  detect(
    context: DiscoveryContext,
    token: vscode.CancellationToken,
  ): Promise<readonly ServiceCandidate[]>;
}
