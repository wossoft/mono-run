import { setTimeout as delay } from 'node:timers/promises';
import type {
  PlatformAdapter,
  ProcessIdentity,
  ProcessOwnership,
  StopResult,
  SystemSnapshot,
} from '../../core';
import { collectProcesses } from '../../monitor/process-ownership';
import { probePair, runCommand } from '../command';
import { parsePs } from '../macos/ps-parser';

export function stopResult(
  snapshot: SystemSnapshot,
  ownership: ProcessOwnership,
  warnings: string[],
): StopResult {
  const remainingPids = collectProcesses(snapshot, ownership).map((p) => p.pid);
  const ports = new Set(ownership.expectedPorts);
  const remainingPorts = [
    ...new Set(
      snapshot.listeners
        .filter((e) => remainingPids.includes(e.pid) || ports.has(e.port))
        .map((e) => e.port),
    ),
  ];
  if (remainingPorts.length) warnings.push('Ports still listening: ' + remainingPorts.join(', '));
  return {
    success: !remainingPids.length && !remainingPorts.length,
    remainingPids,
    remainingPorts,
    warnings,
  };
}

function send(target: number, signal: NodeJS.Signals, warnings: string[]): boolean {
  try {
    process.kill(target, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') warnings.push(String(error));
    return false;
  }
}

function signalVerified(
  rows: ProcessIdentity[],
  ownership: ProcessOwnership,
  snapshot: SystemSnapshot,
  signal: NodeJS.Signals,
  warnings: string[],
): void {
  const group = ownership.pgid ?? ownership.rootProcess?.pgid;
  const members = group && snapshot.membersByGroup.get(group);
  const ids = new Set(rows.map((p) => p.pid));
  const canSignalGroup =
    group &&
    group > 1 &&
    group === ownership.rootProcess?.pid &&
    members &&
    members.length &&
    members.every((pid) => ids.has(pid) && pid !== process.pid && pid > 1);
  const sentToGroup = canSignalGroup && send(-group, signal, warnings);
  for (const row of [...rows].reverse()) {
    if (row.pid <= 1 || row.pid === process.pid || (sentToGroup && row.pgid === group)) continue;
    send(row.pid, signal, warnings);
  }
}

export abstract class PosixAdapter implements PlatformAdapter {
  protected abstract listeners(signal: AbortSignal): Promise<SystemSnapshot['listeners']>;

  private async processes(signal: AbortSignal): Promise<SystemSnapshot> {
    const output = await runCommand('/bin/ps', ['-axo', 'pid=,ppid=,pgid=,lstart=,comm='], signal);
    const index = parsePs(output);
    if (!index.processes.size) throw new Error('Empty ps snapshot');
    return { ...index, capturedAt: Date.now(), listeners: [] };
  }

  async snapshot(signal: AbortSignal): Promise<SystemSnapshot> {
    const [index, listeners] = await probePair(this.processes(signal), this.listeners(signal));
    return { ...index, listeners, capturedAt: Date.now() };
  }

  async terminate(ownership: ProcessOwnership, signal: AbortSignal): Promise<StopResult> {
    const warnings: string[] = [];
    let tracked = ownership;
    // Refresh before escalation. Retain descendants even when TERM reparents them.
    for (const action of ['SIGTERM', 'SIGKILL'] as const) {
      const snapshot = await this.processes(signal);
      signal.throwIfAborted();
      const rows = collectProcesses(snapshot, tracked, true);
      if (!rows.length) break;
      const rootProcess =
        rows.find((p) => p.pid === tracked.rootProcess?.pid) ?? tracked.rootProcess;
      tracked = { ...tracked, rootProcess, verifiedPids: rows };
      signalVerified(rows, tracked, snapshot, action, warnings);
      await delay(action === 'SIGTERM' ? 1500 : 150, undefined, { signal });
    }
    return stopResult(await this.snapshot(signal), tracked, warnings);
  }
}
