import type { ListeningEndpoint } from '../../core';

export class ListenerList {
  private readonly unique = new Map<string, ListeningEndpoint>();

  add(pid: number, address: string): void {
    const match = /^(?:\[([^\]]+)\]|(\S+)):(\d+)$/.exec(address);
    if (!match || !Number.isSafeInteger(pid) || pid <= 0) return;
    const port = Number(match[3]);
    if (port < 1 || port > 65535) return;
    const key = pid + ':' + port;
    if (!this.unique.has(key)) {
      this.unique.set(key, {
        pid,
        host: match[1] ?? match[2]!,
        port,
        protocol: 'unknown',
        role: 'application',
      });
    }
  }

  values(): ListeningEndpoint[] {
    return [...this.unique.values()];
  }
}

export function parseLsof(output: string): ListeningEndpoint[] {
  const listeners = new ListenerList();
  let pid = 0;
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    // c (command) and f (file descriptor) do not change the current process.
    if (line.startsWith('n')) listeners.add(pid, line.slice(1).trim());
  }
  return listeners.values();
}
