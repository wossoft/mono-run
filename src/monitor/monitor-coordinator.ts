import type { PlatformAdapter, ProcessIdentity, ProcessOwnership, ServiceInstance } from '../core';
import { classifyEndpoints } from './endpoint-classifier';
import { applicationProcesses, collectProcesses } from './process-ownership';
import { advanceReadiness } from './readiness';

interface Watch {
  readonly instance: ServiceInstance;
  readonly update: (ownership: ProcessOwnership) => void;
  verified: readonly ProcessIdentity[];
  rootPid?: number;
  aliveSince?: number;
}

interface MonitorSettings {
  startupPollIntervalMs?: number;
  pollIntervalMs?: number;
}

export class MonitorCoordinator {
  private readonly watches = new Map<ServiceInstance, Watch>();
  private timer?: NodeJS.Timeout;
  private sampling?: AbortController;
  private probeFailed = false;

  constructor(
    private readonly platform: PlatformAdapter,
    private readonly settings: () => MonitorSettings = () => ({}),
  ) {}

  watch(instance: ServiceInstance, update: Watch['update']): void {
    this.watches.set(instance, { instance, update, verified: [] });
    this.schedule(true);
  }

  unwatch(instance: ServiceInstance): void {
    this.watches.delete(instance);
    if (!this.watches.size) this.cancel();
  }

  private cancel(): void {
    clearTimeout(this.timer);
    this.sampling?.abort();
  }

  private schedule(immediate = false): void {
    if (this.sampling || !this.watches.size) return;
    clearTimeout(this.timer);
    const { startupPollIntervalMs = 600, pollIntervalMs = 2000 } = this.settings();
    const starting = [...this.watches.keys()].some((i) => i.status === 'starting');
    this.timer = setTimeout(
      () => void this.sample(),
      immediate ? 0 : starting ? startupPollIntervalMs : pollIntervalMs,
    );
  }

  private async sample(): Promise<void> {
    if (this.sampling || !this.watches.size) return;
    const controller = (this.sampling = new AbortController());
    const batch = [...this.watches.values()];
    try {
      const snapshot = await this.platform.snapshot(controller.signal);
      this.probeFailed = false;
      for (const watch of batch) {
        const { instance } = watch;
        if (this.watches.get(instance) !== watch || instance.stopRequested) continue;
        const root = instance.rootProcess;
        if (watch.rootPid !== root?.pid) {
          watch.rootPid = root?.pid;
          watch.verified = [];
          watch.aliveSince = undefined;
        }
        const pgid = instance.ownership === 'monorun' ? root?.pgid : undefined;
        const processes = collectProcesses(snapshot, {
          rootProcess: root,
          pgid,
          verifiedPids: watch.verified,
          expectedPorts: [],
        });
        watch.verified = processes;
        watch.aliveSince = processes.length ? (watch.aliveSince ?? snapshot.capturedAt) : undefined;
        instance.rootProcess = processes.find((p) => p.pid === root?.pid) ?? root;
        instance.endpoints = classifyEndpoints(instance, processes, snapshot.listeners);
        instance.applicationProcesses = applicationProcesses(processes, root, instance.endpoints);
        advanceReadiness(instance, watch.aliveSince, snapshot.capturedAt);
        watch.update({
          rootProcess: instance.rootProcess,
          pgid,
          verifiedPids: processes,
          expectedPorts: [...new Set(instance.endpoints.map((e) => e.port))],
        });
      }
    } catch (error) {
      // A failed system probe is not evidence of process exit.
      if (!controller.signal.aborted) {
        if (!this.probeFailed) console.warn('[MonoRun] Monitor snapshot failed', error);
        this.probeFailed = true;
        for (const watch of batch) {
          const { instance } = watch;
          if (this.watches.get(instance) !== watch || instance.status !== 'starting') continue;
          if (instance.debugStatus === 'attached') {
            advanceReadiness(instance, undefined);
            watch.update({
              rootProcess: instance.rootProcess,
              verifiedPids: watch.verified,
              pgid: instance.rootProcess?.pgid,
              expectedPorts: instance.endpoints.map((e) => e.port),
            });
          }
        }
      }
    } finally {
      this.sampling = undefined;
      this.schedule();
    }
  }

  dispose(): void {
    this.watches.clear();
    this.cancel();
  }
}
