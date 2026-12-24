import type * as vscode from 'vscode';
import type { ListeningEndpoint } from './endpoint';
import type { ProcessIdentity, StopResult } from './process';
import type { CommandSpec, RunId, RuntimeMode, ServiceDefinition, ServiceId } from './service';

export type RuntimeStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed';

export type DebugStatus = 'inactive' | 'preparing' | 'attaching' | 'attached' | 'failed';

export type ProcessOwnershipMode = 'monorun' | 'debug-adapter';

export type LogStream = 'stdout' | 'stderr' | 'system';

export interface LogChunk {
  readonly timestamp: number;
  readonly stream: LogStream;
  readonly text: string;
}

export interface ExitInfo {
  readonly code: number | null;
  readonly signal: string | null;
}

export interface ServiceInstance {
  readonly runId: RunId;
  readonly serviceId: ServiceId;

  readonly definition: ServiceDefinition;
  readonly mode: RuntimeMode;

  status: RuntimeStatus;
  debugStatus: DebugStatus;

  readonly ownership: ProcessOwnershipMode;

  rootProcess?: ProcessIdentity;
  applicationProcesses: readonly ProcessIdentity[];

  endpoints: readonly ListeningEndpoint[];
  readonly debugSessionIds: Set<string>;
  readonly debugPorts: Set<number>;

  readonly startedAt: number;
  exitCode?: number | null;
  exitSignal?: string | null;

  stopRequested: boolean;
  lastError?: string;
}

export interface RuntimeHandle extends vscode.Disposable {
  readonly runId: RunId;
  readonly ownership: ProcessOwnershipMode;

  readonly onOutput: vscode.Event<LogChunk>;
  readonly onExit: vscode.Event<ExitInfo>;
  readonly onProcess: vscode.Event<ProcessIdentity>;

  start(signal: AbortSignal): Promise<void>;
  stop(signal: AbortSignal): Promise<StopResult>;
}

export interface DebugCapability {
  readonly available: boolean;
  readonly missingExtensions?: readonly {
    readonly id: string;
    readonly displayName: string;
  }[];
  readonly reason?: string;
}

export interface DebugPlan {
  readonly ownership: ProcessOwnershipMode;
  readonly launchCommand?: CommandSpec;
  readonly reservedDebugPorts: readonly number[];
  readonly expectedDebugType: string;
  readonly uniqueSessionName: string;
  readonly buildDebugConfiguration: (context: {
    readonly inspectorPort?: number;
    readonly jdwpPort?: number;
    readonly targetPath?: string;
    readonly processId?: number;
  }) => vscode.DebugConfiguration;
}

export interface DebugStrategy {
  check(service: ServiceDefinition): Promise<DebugCapability>;
  prepare(service: ServiceDefinition, runId: RunId, signal: AbortSignal): Promise<DebugPlan>;
}
