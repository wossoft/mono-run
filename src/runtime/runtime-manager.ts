import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type {
  ExitInfo,
  PlatformAdapter,
  ProcessOwnership,
  RuntimeHandle,
  RuntimeMode,
  ServiceDefinition,
  ServiceId,
  ServiceInstance,
  StopResult,
} from '../core';
import { MonitorCoordinator } from '../monitor';
import { createPlatformAdapter } from '../platform';
import { TerminalManager } from '../terminal';
import { SpawnRuntime } from './spawn-runtime';

interface ActiveRun {
  instance: ServiceInstance;
  handle: RuntimeHandle;
  startup: AbortController;
  listeners: vscode.Disposable[];
  stopController?: AbortController;
  stopping?: Promise<StopResult>;
  exit?: ExitInfo;
  hasDescendants?: boolean;
}

const stopped: StopResult = { success: true, remainingPids: [], remainingPorts: [], warnings: [] };

export class RuntimeManager implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<ServiceInstance>();
  readonly onDidChangeInstance: vscode.Event<ServiceInstance> = this.changed.event;
  private readonly instances = new Map<ServiceId, ServiceInstance>();
  private readonly active = new Map<ServiceId, ActiveRun>();
  private readonly platform: PlatformAdapter;
  private readonly monitor: MonitorCoordinator;
  private readonly terminals = new TerminalManager((id) => void this.stop(id));
  private shutdown?: Promise<void>;

  constructor(options?: { platform?: PlatformAdapter }) {
    this.platform = options?.platform ?? createPlatformAdapter();
    this.monitor = new MonitorCoordinator(this.platform, () =>
      vscode.workspace.getConfiguration('monorun').get('monitor', {}),
    );
  }

  getPlatform(): PlatformAdapter {
    return this.platform;
  }

  getInstance(serviceId: ServiceId): ServiceInstance | undefined {
    return this.instances.get(serviceId);
  }

  updateDebugState(
    serviceId: ServiceId,
    runId: string,
    updater: (instance: ServiceInstance) => void,
  ): void {
    const run = this.active.get(serviceId);
    if (!run || run.instance.runId !== runId) return;
    updater(run.instance);
    this.changed.fire(run.instance);
  }

  appendSystemLog(serviceId: ServiceId, runId: string, message: string): void {
    const run = this.active.get(serviceId);
    if (!run || run.instance.runId !== runId) return;
    this.log(run.instance, message);
  }

  getActiveInstances(): readonly ServiceInstance[] {
    return [...this.active.values()].map((run) => run.instance);
  }

  getActiveServiceDefinitions(): readonly ServiceDefinition[] {
    return this.getActiveInstances().map((i) => i.definition);
  }

  private checkStart(service: ServiceDefinition): void {
    if (!service.runnable)
      throw new Error(service.name + ' does not have a runnable service launch command.');
    if (!vscode.workspace.isTrusted)
      throw new Error('Trust this workspace before starting services.');
    if (this.shutdown) throw new Error('Runtime manager is shutting down.');
    if (this.active.has(service.id)) throw new Error(service.name + ' is already active.');
  }

  async startRun(service: ServiceDefinition): Promise<ServiceInstance> {
    this.checkStart(service);
    return this.startWithHandle(
      service,
      'run',
      new SpawnRuntime(randomUUID(), service.launch, this.platform),
    );
  }

  private current(run: ActiveRun): boolean {
    const current = this.active.get(run.instance.serviceId);
    return current === run && current.instance.runId === run.handle.runId;
  }

  async startWithHandle(
    service: ServiceDefinition,
    mode: RuntimeMode,
    handle: RuntimeHandle,
    options?: { debugPorts?: readonly number[] },
  ): Promise<ServiceInstance> {
    this.checkStart(service);
    const instance: ServiceInstance = {
      runId: handle.runId,
      serviceId: service.id,
      definition: service,
      mode,
      status: 'starting',
      debugStatus: mode === 'debug' ? 'preparing' : 'inactive',
      ownership: handle.ownership,
      applicationProcesses: [],
      endpoints: [],
      debugSessionIds: new Set(),
      debugPorts: new Set(options?.debugPorts),
      startedAt: Date.now(),
      stopRequested: false,
    };
    const run: ActiveRun = { instance, handle, startup: new AbortController(), listeners: [] };
    this.active.set(service.id, run);
    this.instances.set(service.id, instance);
    try {
      this.terminals.resetForNewRun(instance);
      run.listeners.push(
        handle.onOutput((chunk) => {
          if (this.current(run)) this.terminals.appendLog(service.id, chunk);
        }),
        handle.onProcess((root) => {
          if (!this.current(run) || instance.stopRequested) return;
          instance.rootProcess = root;
          this.changed.fire(instance);
        }),
        handle.onExit((exit) => {
          if (!this.current(run)) return;
          run.exit = exit;
          if (instance.stopRequested || run.stopping) return;
          // A wrapper can exit while a detached child still owns a port.
          if (handle instanceof SpawnRuntime && run.hasDescendants) {
            run.stopping = Promise.resolve().then(() => this.stopRun(run, exit.code !== 0));
          } else this.finish(run, exit.code !== 0);
        }),
      );
      this.monitor.watch(instance, (ownership) => {
        if (!this.current(run)) return;
        const ownable = handle as RuntimeHandle & {
          updateOwnership?: (next: ProcessOwnership) => void;
        };
        if (typeof ownable.updateOwnership === 'function') {
          run.hasDescendants = ownership.verifiedPids.some(
            (p) => p.pid !== ownership.rootProcess?.pid,
          );
          ownable.updateOwnership(ownership);
        }
        this.changed.fire(instance);
      });
      this.changed.fire(instance);
      await handle.start(run.startup.signal);
      return instance;
    } catch (error) {
      if (this.current(run) && !run.stopping) {
        instance.lastError = String(error);
        if (instance.rootProcess || instance.debugSessionIds.size) {
          run.stopping = Promise.resolve().then(() => this.stopRun(run, true));
          await run.stopping;
        } else this.finish(run, true);
      }
      throw error;
    }
  }

  private log(instance: ServiceInstance, message: string): void {
    this.terminals.appendLog(instance.serviceId, {
      stream: 'system',
      timestamp: Date.now(),
      text: '\r\n[MonoRun] ' + message + '\r\n',
    });
  }

  private release(run: ActiveRun): void {
    this.active.delete(run.instance.serviceId);
    this.monitor.unwatch(run.instance);
    for (const subscription of run.listeners) subscription.dispose();
    run.handle.dispose();
  }

  private finish(run: ActiveRun, crashed: boolean): void {
    if (!this.current(run)) return;
    const { instance, exit } = run;
    instance.exitCode = exit?.code;
    instance.exitSignal = exit?.signal;
    instance.status = crashed ? 'crashed' : 'stopped';
    instance.debugStatus = crashed && instance.mode === 'debug' ? 'failed' : 'inactive';
    instance.debugSessionIds.clear();
    instance.applicationProcesses = [];
    instance.endpoints = [];
    const reason = exit?.signal ?? exit?.code;
    if (crashed) instance.lastError ??= 'Process exited (' + (reason ?? 'unknown') + ')';
    this.log(
      instance,
      instance.lastError ?? (reason == null ? 'Stopped' : 'Exited (' + reason + ')'),
    );
    this.terminals.appendLog(instance.serviceId, {
      stream: 'system',
      timestamp: Date.now(),
      text: '\x1b[90mPress Enter to close this terminal.\x1b[0m\n',
    });
    this.release(run);
    this.changed.fire(instance);
  }

  async stop(serviceId: ServiceId): Promise<StopResult> {
    const run = this.active.get(serviceId);
    if (!run) return stopped;
    // Publish the in-flight promise before abort listeners or UI callbacks can reenter.
    return (run.stopping ??= Promise.resolve().then(() => this.stopRun(run)));
  }

  private async stopRun(run: ActiveRun, crashed = false): Promise<StopResult> {
    if (!this.current(run)) return stopped;
    const { instance } = run;
    const previous = instance.status;
    instance.stopRequested = true;
    instance.status = 'stopping';
    if (!crashed) instance.lastError = undefined;
    run.startup.abort();
    this.changed.fire(instance);
    let result: StopResult;
    const controller = (run.stopController = new AbortController());
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      result = await run.handle.stop(controller.signal);
    } catch (error) {
      result = {
        success: false,
        remainingPids: instance.rootProcess ? [instance.rootProcess.pid] : [],
        remainingPorts: instance.endpoints.map((e) => e.port),
        warnings: [String(error)],
      };
    } finally {
      clearTimeout(timer);
      run.stopController = undefined;
    }
    if (!this.current(run)) return result;
    for (const warning of result.warnings) this.log(instance, warning);
    if (result.success || (run.exit && !result.remainingPids.length)) {
      this.finish(run, crashed);
    } else {
      // Keep ownership and allow another stop attempt if cleanup was incomplete.
      instance.status = previous;
      instance.stopRequested = false;
      instance.lastError =
        result.warnings.join('\n') || 'Processes still running: ' + result.remainingPids.join(', ');
      run.stopping = undefined;
      this.changed.fire(instance);
    }
    return result;
  }

  async restart(service: ServiceDefinition): Promise<ServiceInstance> {
    if (!vscode.workspace.isTrusted)
      throw new Error('Trust this workspace before restarting services.');
    const result = await this.stop(service.id);
    if (!result.success) throw new Error(result.warnings.join('\n') || 'Service cleanup failed.');
    return this.startRun(service);
  }

  showTerminal(serviceId: ServiceId): boolean {
    return this.terminals.showTerminal(serviceId);
  }
  getServiceIdForTerminal(terminal: vscode.Terminal | undefined): ServiceId | undefined {
    return this.terminals.getServiceIdForTerminal(terminal);
  }
  hasLogs(serviceId: ServiceId): boolean {
    return this.terminals.hasLogs(serviceId);
  }
  getRecentLogs(serviceId: ServiceId, maxLines?: number): string | undefined {
    return this.terminals.getRecentLogs(serviceId, maxLines);
  }

  disposeAll(): Promise<void> {
    return (this.shutdown ??= this.cleanup());
  }

  private async cleanup(): Promise<void> {
    this.monitor.dispose();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.allSettled([...this.active.keys()].map((id) => this.stop(id))),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 5000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      for (const run of this.active.values()) {
        run.stopController?.abort();
        this.release(run);
      }
      this.terminals.dispose();
      this.instances.clear();
      this.changed.dispose();
    }
  }

  dispose(): void {
    void this.disposeAll();
  }
}
