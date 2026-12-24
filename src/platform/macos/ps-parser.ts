import type { ProcessIdentity, SystemSnapshot } from '../../core';

function add(index: Map<number, number[]>, key: number, pid: number): void {
  const bucket = index.get(key);
  if (bucket) bucket.push(pid);
  else index.set(key, [pid]);
}

export function indexProcesses(
  rows: Iterable<ProcessIdentity>,
): Pick<SystemSnapshot, 'processes' | 'childrenByParent' | 'membersByGroup'> {
  const processes = new Map<number, ProcessIdentity>();
  const childrenByParent = new Map<number, number[]>();
  const membersByGroup = new Map<number, number[]>();
  for (const row of rows) {
    if (!Number.isSafeInteger(row.pid) || row.pid <= 0 || processes.has(row.pid)) continue;
    processes.set(row.pid, row);
    if (row.ppid !== undefined) add(childrenByParent, row.ppid, row.pid);
    if (row.pgid !== undefined) add(membersByGroup, row.pgid, row.pid);
  }
  return { processes, childrenByParent, membersByGroup };
}

// LC_ALL=C makes lstart independent of the user's date and language settings.
const psRow =
  /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(?:([A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d\d:\d\d:\d\d\s+\d{4})\s+)?(.+?)\s*$/;

export function parsePs(output: string) {
  const rows: ProcessIdentity[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = psRow.exec(line);
    if (!match) continue;
    const [, pid, ppid, pgid, startedAt, executable] = match;
    rows.push({ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), startedAt, executable });
  }
  return indexProcesses(rows);
}
