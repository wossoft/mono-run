import type { PlatformAdapter, ProcessOwnership, StopResult, SystemSnapshot } from '../../core';
import { collectProcesses } from '../../monitor/process-ownership';
import { probePair, runCommand } from '../command';
import { ListenerList } from '../macos/lsof-parser';
import { indexProcesses } from '../macos/ps-parser';
import { stopResult } from '../posix/process-group';

export function parseNetstat(output: string) {
  const listeners = new ListenerList();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i.exec(line);
    if (match) listeners.add(Number(match[2]), match[1]!);
  }
  return listeners.values();
}

export class WindowsAdapter implements PlatformAdapter {
  async snapshot(signal: AbortSignal): Promise<SystemSnapshot> {
    const [json, sockets] = await probePair(
      runCommand(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CreationDate,Name | ConvertTo-Json -Compress',
        ],
        signal,
      ),
      runCommand('netstat.exe', ['-ano'], signal),
    );
    const rows: {
      ProcessId: number;
      ParentProcessId: number;
      CreationDate: string;
      Name: string;
    }[] = JSON.parse(json);
    return {
      ...indexProcesses(
        rows.map((p) => ({
          pid: p.ProcessId,
          ppid: p.ParentProcessId,
          startedAt: p.CreationDate,
          executable: p.Name,
        })),
      ),
      capturedAt: Date.now(),
      listeners: parseNetstat(sockets),
    };
  }

  async terminate(ownership: ProcessOwnership, signal: AbortSignal): Promise<StopResult> {
    const warnings: string[] = [];
    let snapshot = await this.snapshot(signal);
    const verifiedPids = collectProcesses(snapshot, ownership, true);
    const tracked = {
      ...ownership,
      verifiedPids,
      rootProcess:
        verifiedPids.find((p) => p.pid === ownership.rootProcess?.pid) ?? ownership.rootProcess,
    };
    let current = verifiedPids;
    for (const { pid } of verifiedPids) {
      if (pid <= 4 || pid === process.pid || !current.some((p) => p.pid === pid)) continue;
      try {
        await runCommand('taskkill.exe', ['/pid', String(pid), '/T', '/F'], signal);
      } catch (error) {
        signal.throwIfAborted();
        warnings.push(String(error));
      }
      snapshot = await this.snapshot(signal);
      current = collectProcesses(snapshot, tracked, true);
      if (!current.length) break;
    }
    return stopResult(snapshot, tracked, warnings);
  }
}
