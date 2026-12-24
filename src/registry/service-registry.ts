import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import type { ServiceDefinition, ServiceId } from '../core';
import { readConfiguration, resolveOverrides } from '../config';
import { DiscoveryEngine } from '../discovery';

export class ServiceRegistry implements vscode.Disposable {
  private readonly changes = new vscode.EventEmitter<readonly ServiceDefinition[]>();
  readonly onDidChange: vscode.Event<readonly ServiceDefinition[]> = this.changes.event;
  private readonly engine = new DiscoveryEngine();
  private current?: vscode.CancellationTokenSource;
  private disposed = false;
  private services: readonly ServiceDefinition[] = [];
  private byId = new Map<ServiceId, ServiceDefinition>();

  constructor(
    private readonly options: {
      getActiveServiceDefinitions?: () => readonly ServiceDefinition[];
    } = {},
  ) {}

  getServices(): readonly ServiceDefinition[] {
    return this.services;
  }
  getService(id: ServiceId): ServiceDefinition | undefined {
    return this.byId.get(id);
  }
  isScanning(): boolean {
    return !!this.current;
  }

  async refresh(token?: vscode.CancellationToken): Promise<readonly ServiceDefinition[]> {
    if (this.disposed || token?.isCancellationRequested) return this.services;
    this.current?.cancel();
    const source = new vscode.CancellationTokenSource();
    this.current = source;
    const subscription = token?.onCancellationRequested(() => source.cancel());
    try {
      const next = new Map<ServiceId, ServiceDefinition>();
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        const config = readConfiguration(folder);
        const candidates = await this.engine.discover(
          folder,
          { ...config.discovery, exclude: config.exclude },
          source.token,
        );
        if (source.token.isCancellationRequested) return this.services;
        const definitions = await resolveOverrides(folder, candidates, config.services);
        if (source.token.isCancellationRequested) return this.services;
        for (const service of definitions) next.set(service.id, service);
      }
      if (this.current !== source || source.token.isCancellationRequested) return this.services;
      // Keep the exact launch snapshot until the instance stops, even for removed folders.
      for (const active of this.options.getActiveServiceDefinitions?.() ?? [])
        next.set(active.id, active);
      for (const [id, service] of next) {
        const previous = this.byId.get(id);
        if (previous && isDeepStrictEqual(previous, service)) next.set(id, previous);
      }
      const list = [...next.values()];
      this.current = undefined;
      if (
        list.length !== this.services.length ||
        list.some((item, i) => this.services[i] !== item)
      ) {
        this.byId = next;
        this.services = list;
        this.changes.fire(list);
      }
      return this.services;
    } finally {
      if (this.current === source) this.current = undefined;
      subscription?.dispose();
      source.dispose();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.current?.cancel();
    this.current = undefined;
    this.changes.dispose();
  }
}
