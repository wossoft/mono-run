import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { ServiceDefinition } from '../core';
import type { RuntimeManager } from '../runtime/runtime-manager';
import { DotnetCoreClrRuntime } from './adapter-runtime';
import { CoreClrAdapterTracker } from './adapter-tracker';
import { checkDebugDependencies, promptMissingDebugDependencies } from './dependencies';
import { startJavaDebug } from './java-debug';
import { startNodeDebug } from './node-debug';
import { createUniqueSessionName, DebugSessionRegistry } from './session-registry';

export class DebugCoordinator implements vscode.Disposable {
  private readonly sessionRegistry = new DebugSessionRegistry();
  private readonly coreClrTracker = new CoreClrAdapterTracker(this.sessionRegistry);

  constructor(
    private readonly extensionPath: string,
    private readonly runtimeManager: RuntimeManager,
  ) {}

  async startDebug(service: ServiceDefinition): Promise<void> {
    if (!vscode.workspace.isTrusted) {
      throw new Error('Trust this workspace before debugging services.');
    }

    const capability = checkDebugDependencies(service.language);
    if (!capability.available) {
      const action = await promptMissingDebugDependencies(service.name, capability);
      if (action === 'run') {
        await this.runtimeManager.startRun(service);
      }
      return;
    }

    const runId = randomUUID();
    switch (service.language) {
      case 'node':
        await startNodeDebug({
          runId,
          service,
          extensionPath: this.extensionPath,
          runtimeManager: this.runtimeManager,
          sessionRegistry: this.sessionRegistry,
        });
        return;

      case 'java':
        await startJavaDebug({
          runId,
          service,
          extensionPath: this.extensionPath,
          runtimeManager: this.runtimeManager,
          sessionRegistry: this.sessionRegistry,
        });
        return;

      case 'dotnet': {
        const uniqueSessionName = createUniqueSessionName(service.name, runId);
        const handle = new DotnetCoreClrRuntime(
          runId,
          service,
          uniqueSessionName,
          this.runtimeManager.getPlatform(),
          this.sessionRegistry,
          this.coreClrTracker,
          (session) => {
            this.runtimeManager.updateDebugState(service.id, runId, (instance) => {
              instance.debugSessionIds.add(session.id);
              instance.debugStatus = 'attached';
            });
          },
          () => {
            const current = this.runtimeManager.getInstance(service.id);
            if (current && current.runId === runId && !current.stopRequested) {
              void this.runtimeManager.stop(service.id);
            }
          },
        );
        await this.runtimeManager.startWithHandle(service, 'debug', handle);
        return;
      }
    }
  }

  async stopDebugSessions(serviceId: string): Promise<void> {
    const instance = this.runtimeManager.getInstance(serviceId);
    if (!instance) {
      return;
    }
    const sessions = this.sessionRegistry.getSessionsForRun(instance.runId);
    for (const session of sessions) {
      await vscode.debug.stopDebugging(session);
    }
    this.sessionRegistry.clearRun(instance.runId);
  }

  dispose(): void {
    this.coreClrTracker.dispose();
    this.sessionRegistry.dispose();
  }
}
