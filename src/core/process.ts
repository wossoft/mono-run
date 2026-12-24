import type { ListeningEndpoint } from './endpoint';

export interface ProcessIdentity {
  readonly pid: number;
  readonly ppid?: number;
  readonly pgid?: number;
  readonly startedAt?: string;
  readonly executable?: string;
}

export interface ProcessOwnership {
  readonly rootProcess?: ProcessIdentity;
  readonly verifiedPids: readonly ProcessIdentity[];
  readonly pgid?: number;
  readonly expectedPorts: readonly number[];
}

export interface SystemSnapshot {
  readonly capturedAt: number;
  readonly processes: ReadonlyMap<number, ProcessIdentity>;
  readonly childrenByParent: ReadonlyMap<number, readonly number[]>;
  readonly membersByGroup: ReadonlyMap<number, readonly number[]>;
  readonly listeners: readonly ListeningEndpoint[];
}

export interface StopResult {
  readonly success: boolean;
  readonly remainingPids: readonly number[];
  readonly remainingPorts: readonly number[];
  readonly warnings: readonly string[];
}

export interface PlatformAdapter {
  snapshot(signal: AbortSignal): Promise<SystemSnapshot>;
  terminate(ownership: ProcessOwnership, signal: AbortSignal): Promise<StopResult>;
}
