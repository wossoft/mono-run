import { readLsof, runCommand } from '../command';
import { ListenerList } from '../macos/lsof-parser';
import { PosixAdapter } from '../posix/process-group';

export function parseSs(output: string) {
  const listeners = new ListenerList();
  for (const line of output.split(/\r?\n/)) {
    const address = /^\s*LISTEN\s+\d+\s+\d+\s+(\S+)/.exec(line)?.[1];
    if (!address) continue;
    for (const match of line.matchAll(/\bpid=(\d+)/g)) listeners.add(Number(match[1]), address);
  }
  return listeners.values();
}

export class LinuxAdapter extends PosixAdapter {
  protected async listeners(signal: AbortSignal) {
    try {
      return parseSs(await runCommand('ss', ['-tlnp'], signal));
    } catch {
      signal.throwIfAborted();
      return readLsof('lsof', signal);
    }
  }
}
