import path from 'node:path';
import * as vscode from 'vscode';
import type { ServiceDefinition } from '../core';
import type { DebugCoordinator } from '../debug';
import type { ServiceRegistry } from '../registry';
import type { RuntimeManager } from '../runtime';
import type { WorkspacePreferences } from '../state';
import type { CommandRunner } from '../terminal';
import {
  formatEndpointUrl,
  getApplicationEndpoints,
  isWebEndpoint,
  type EndpointTreeNode,
  type MonoRunTreeNode,
  type ServiceTreeNode,
  type TaskTreeNode,
} from './tree-items';

export class ServiceController {
  constructor(
    private readonly registry: ServiceRegistry,
    private readonly runtimeManager: RuntimeManager,
    private readonly debugCoordinator: DebugCoordinator,
    private readonly preferences: WorkspacePreferences,
    private readonly commandRunner: CommandRunner,
  ) {}

  private extractService(
    node?: MonoRunTreeNode,
    options?: { fallbackToActiveTerminal?: boolean },
  ): ServiceDefinition | undefined {
    if (!node) {
      if (!options?.fallbackToActiveTerminal) {
        return undefined;
      }
      const serviceId = this.runtimeManager.getServiceIdForTerminal(vscode.window.activeTerminal);
      if (!serviceId) {
        return undefined;
      }
      return (
        this.registry.getService(serviceId) ?? this.runtimeManager.getInstance(serviceId)?.definition
      );
    }
    if (node.kind === 'group') {
      return undefined;
    }
    if (node.kind === 'service') {
      return this.registry.getService(node.definition.id) ?? node.definition;
    }
    if (node.kind === 'task') {
      return this.registry.getService(node.service.id) ?? node.service;
    }
    return this.registry.getService(node.serviceId);
  }

  async refresh(): Promise<void> {
    await this.registry.refresh();
  }

  async run(node?: ServiceTreeNode): Promise<void> {
    const service = this.extractService(node);
    if (!service || !service.runnable) {
      return;
    }
    try {
      await this.runtimeManager.startRun(service);
    } catch (error) {
      void vscode.window.showErrorMessage(`Failed to run ${service.name}: ${String(error)}`);
    }
  }

  async debug(node?: ServiceTreeNode): Promise<void> {
    const service = this.extractService(node);
    if (!service || !service.runnable) {
      return;
    }
    try {
      await this.debugCoordinator.startDebug(service);
    } catch (error) {
      void vscode.window.showErrorMessage(`Failed to debug ${service.name}: ${String(error)}`);
    }
  }

  runTask(node?: TaskTreeNode): void {
    if (!node || node.kind !== 'task') {
      return;
    }
    const service = this.registry.getService(node.service.id) ?? node.service;
    try {
      this.commandRunner.run(service, node.task);
    } catch (error) {
      void vscode.window.showErrorMessage(
        `Failed to run ${node.task.name} for ${service.name}: ${String(error)}`,
      );
    }
  }

  async stop(node?: ServiceTreeNode): Promise<void> {
    const service = this.extractService(node, { fallbackToActiveTerminal: true });
    if (!service) {
      return;
    }
    try {
      await this.debugCoordinator.stopDebugSessions(service.id);
      const result = await this.runtimeManager.stop(service.id);
      if (!result.success) {
        void vscode.window.showWarningMessage(
          `Stopping ${service.name} finished with warnings: ${result.warnings.join('; ')}`,
        );
      }
    } catch (error) {
      void vscode.window.showErrorMessage(`Failed to stop ${service.name}: ${String(error)}`);
    }
  }

  async restart(node?: ServiceTreeNode): Promise<void> {
    const service = this.extractService(node, { fallbackToActiveTerminal: true });
    if (!service) {
      return;
    }
    const previousMode = this.runtimeManager.getInstance(service.id)?.mode ?? 'run';
    try {
      await this.debugCoordinator.stopDebugSessions(service.id);
      const result = await this.runtimeManager.stop(service.id);
      if (!result.success) {
        void vscode.window.showWarningMessage(
          `Could not cleanly stop ${service.name} before restart: ${result.warnings.join('; ')}`,
        );
        return;
      }
      if (previousMode === 'debug') {
        await this.debugCoordinator.startDebug(service);
      } else {
        await this.runtimeManager.startRun(service);
      }
    } catch (error) {
      void vscode.window.showErrorMessage(`Failed to restart ${service.name}: ${String(error)}`);
    }
  }

  showTerminal(node?: ServiceTreeNode): void {
    const service = this.extractService(node);
    if (!service) {
      return;
    }
    if (!this.runtimeManager.showTerminal(service.id)) {
      void vscode.window.showInformationMessage(`No terminal session yet for ${service.name}.`);
    }
  }

  async copyRecentLogs(node?: ServiceTreeNode): Promise<void> {
    const service = this.extractService(node);
    if (!service) {
      return;
    }
    const copyLines = vscode.workspace
      .getConfiguration('monorun', service.workspaceFolder.uri)
      .get<number>('logs.copyLines', 150);
    const logs = this.runtimeManager.getRecentLogs(service.id, copyLines);
    if (!logs) {
      void vscode.window.showInformationMessage(`No logs captured yet for ${service.name}.`);
      return;
    }
    await vscode.env.clipboard.writeText(logs);
    void vscode.window.showInformationMessage(`Copied recent logs for ${service.name}.`);
  }

  async openInBrowser(node?: MonoRunTreeNode): Promise<void> {
    if (!node || node.kind === 'group' || node.kind === 'task') {
      return;
    }
    if (node.kind === 'endpoint') {
      await vscode.env.openExternal(vscode.Uri.parse(node.url));
      return;
    }

    const instance = this.runtimeManager.getInstance(node.definition.id);
    const webEndpoints = getApplicationEndpoints(instance).filter(isWebEndpoint);
    if (webEndpoints.length === 0) {
      void vscode.window.showInformationMessage(
        `No web listening ports detected for ${node.definition.name}.`,
      );
      return;
    }
    if (webEndpoints.length === 1) {
      await vscode.env.openExternal(vscode.Uri.parse(formatEndpointUrl(webEndpoints[0]!)));
      return;
    }

    const picked = await vscode.window.showQuickPick(
      webEndpoints.map((endpoint) => ({
        label: formatEndpointUrl(endpoint),
        description: `PID ${endpoint.pid}`,
      })),
      { placeHolder: `Select a URL to open for ${node.definition.name}` },
    );
    if (picked) {
      await vscode.env.openExternal(vscode.Uri.parse(picked.label));
    }
  }

  async copyEndpointUrl(node?: EndpointTreeNode): Promise<void> {
    if (!node || node.kind !== 'endpoint') {
      return;
    }
    await vscode.env.clipboard.writeText(node.url);
    void vscode.window.showInformationMessage(`Copied ${node.url}`);
  }

  async setPinned(node: ServiceTreeNode | undefined, pinned: boolean): Promise<void> {
    const service = this.extractService(node);
    if (!service) {
      return;
    }
    await this.preferences.setPinned(service.id, pinned);
  }

  async setHidden(node: ServiceTreeNode | undefined, hidden: boolean): Promise<void> {
    const service = this.extractService(node);
    if (!service) {
      return;
    }
    await this.preferences.setHidden(service.id, hidden);
  }

  async toggleShowHidden(): Promise<void> {
    const showing = await this.preferences.toggleShowHidden();
    void vscode.window.showInformationMessage(
      showing ? 'Showing hidden MonoRun services.' : 'Hiding hidden MonoRun services.',
    );
  }

  async restoreHidden(): Promise<void> {
    const count = await this.preferences.restoreAllHidden();
    void vscode.window.showInformationMessage(
      count > 0 ? `Restored ${count} hidden service(s).` : 'No hidden services to restore.',
    );
  }

  async revealInExplorer(node?: ServiceTreeNode): Promise<void> {
    const service = this.extractService(node);
    if (!service) {
      return;
    }
    const isSingleWorkspaceRoot =
      (vscode.workspace.workspaceFolders?.length ?? 0) <= 1 &&
      path.resolve(service.projectDir) === path.resolve(service.workspaceFolder.uri.fsPath);

    if (isSingleWorkspaceRoot && service.relativeManifestPath) {
      const manifestPath = path.join(
        service.workspaceFolder.uri.fsPath,
        service.relativeManifestPath,
      );
      await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(manifestPath));
      return;
    }

    await vscode.commands.executeCommand(
      'revealInExplorer',
      vscode.Uri.file(service.projectDir),
    );
    if (!isSingleWorkspaceRoot) {
      await vscode.commands.executeCommand('list.expand');
    }
  }

  openInTerminal(node?: ServiceTreeNode): void {
    const service = this.extractService(node);
    if (!service) {
      return;
    }
    const terminal = vscode.window.createTerminal({
      cwd: service.projectDir,
    });
    terminal.show(false);
  }

  async openManifest(node?: ServiceTreeNode): Promise<void> {
    const service = this.extractService(node);
    if (!service) {
      return;
    }
    if (!service.relativeManifestPath) {
      await this.openSettings();
      return;
    }
    const manifestPath = path.join(
      service.workspaceFolder.uri.fsPath,
      service.relativeManifestPath,
    );
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(manifestPath));
    await vscode.window.showTextDocument(doc);
  }

  async setGroupByLanguage(grouped: boolean): Promise<void> {
    await this.preferences.setGroupByLanguage(grouped);
  }

  async openSettings(): Promise<void> {
    await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:wossoft.monorun');
  }
}
