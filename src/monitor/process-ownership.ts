import type { ListeningEndpoint, ProcessIdentity, ProcessOwnership, SystemSnapshot } from '../core';

export function sameProcess(expected: ProcessIdentity, current?: ProcessIdentity): boolean {
  if (!current || current.pid !== expected.pid) return false;
  if (expected.startedAt) return current.startedAt === expected.startedAt;
  return (
    (expected.pgid === undefined || current.pgid === expected.pgid) &&
    (expected.ppid === undefined || current.ppid === expected.ppid) &&
    (!expected.executable || expected.executable === current.executable)
  );
}

// A debugger can launch into an existing group. Only expand a dedicated group
// led by the service, and require a surviving identity before following it.
export function collectProcesses(
  snapshot: SystemSnapshot,
  ownership: ProcessOwnership,
  forTermination = false,
): ProcessIdentity[] {
  const { rootProcess: root, verifiedPids } = ownership;
  const found = new Map<number, ProcessIdentity>();
  const rejected = new Set<number>();
  const include = (pid: number) => {
    const row = snapshot.processes.get(pid);
    if (row && !rejected.has(pid) && (!forTermination || (pid > 1 && pid !== process.pid))) {
      found.set(pid, row);
    }
  };
  for (const known of root ? [root, ...verifiedPids] : verifiedPids) {
    // A bare PID from a debug adapter can seed observation, never a kill.
    // Before the first ps sample SpawnRuntime provides the live child's PPID.
    const identifiable =
      known.startedAt ||
      known.ppid === process.pid ||
      (known.executable && (known.ppid !== undefined || known.pgid !== undefined));
    if (forTermination && !identifiable) continue;
    if (sameProcess(known, snapshot.processes.get(known.pid))) include(known.pid);
    else {
      rejected.add(known.pid);
      found.delete(known.pid);
    }
  }
  const group = ownership.pgid ?? root?.pgid;
  if (
    group &&
    group > 1 &&
    group === root?.pid &&
    (!snapshot.processes.has(group) || found.has(group)) &&
    [...found.values()].some((p) => p.pgid === group)
  ) {
    for (const pid of snapshot.membersByGroup.get(group) ?? []) include(pid);
  }
  // Map iteration visits appended descendants and de-duplicates cycles.
  for (const pid of found.keys()) {
    for (const child of snapshot.childrenByParent.get(pid) ?? []) include(child);
  }
  return [...found.values()];
}

export function applicationProcesses(
  processes: readonly ProcessIdentity[],
  root: ProcessIdentity | undefined,
  endpoints: readonly ListeningEndpoint[],
): ProcessIdentity[] {
  const children = processes.filter((p) => p.pid !== root?.pid);
  const listening = new Set(endpoints.filter((e) => e.role === 'application').map((e) => e.pid));
  const serving = children.filter((p) => listening.has(p.pid));
  if (serving.length) return serving;
  const parents = new Set(processes.map((p) => p.ppid));
  const auxiliary = new Set(endpoints.filter((e) => e.role !== 'application').map((e) => e.pid));
  const leaves = children.filter(
    (p) => !parents.has(p.pid) && !auxiliary.has(p.pid) && !isInfrastructure(p),
  );
  return leaves.length ? leaves : processes.filter((p) => p.pid === root?.pid);
}

export function isInfrastructure(process: ProcessIdentity): boolean {
  return /(?:^|[/\\])(?:gradledaemon|msbuild|vbcscompiler|esbuild|watchman)(?:\.exe)?$/i.test(
    process.executable ?? '',
  );
}
