import * as vscode from 'vscode';
import { DebugCoordinator } from './debug';
import { ServiceRegistry } from './registry';
import { RuntimeManager } from './runtime';
import { WorkspacePreferences } from './state';
import { CommandRunner } from './terminal';
import {
  ServiceController,
  ServiceTreeProvider,
  type EndpointTreeNode,
  type MonoRunTreeNode,
  type ServiceTreeNode,
  type TaskTreeNode,
} from './ui';

let activeRuntimeManager: RuntimeManager | undefined;
let activeCommandRunner: CommandRunner | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const preferences = new WorkspacePreferences(context.workspaceState);
  const runtimeManager = new RuntimeManager();
  const commandRunner = new CommandRunner(runtimeManager.getPlatform());
  activeRuntimeManager = runtimeManager;
  activeCommandRunner = commandRunner;

  const debugCoordinator = new DebugCoordinator(context.extensionPath, runtimeManager);
  const registry = new ServiceRegistry({
    getActiveServiceDefinitions: () => runtimeManager.getActiveServiceDefinitions(),
  });
  const treeProvider = new ServiceTreeProvider(
    registry,
    runtimeManager,
    preferences,
    context.extensionUri,
  );
  const controller = new ServiceController(
    registry,
    runtimeManager,
    debugCoordinator,
    preferences,
    commandRunner,
  );

  const treeView = vscode.window.createTreeView('monorun.services', {
    treeDataProvider: treeProvider,
    showCollapseAll: true,
  });

  let lastActiveTerminalCanStop: boolean | undefined;
  let lastActiveTerminalCanRestart: boolean | undefined;
  const syncActiveTerminalContext = (): void => {
    const serviceId = runtimeManager.getServiceIdForTerminal(vscode.window.activeTerminal);
    const instance = serviceId ? runtimeManager.getInstance(serviceId) : undefined;
    const status = instance?.status;
    const canStop = status === 'starting' || status === 'running';
    const canRestart = status === 'running' || status === 'stopped' || status === 'crashed';

    if (canStop !== lastActiveTerminalCanStop) {
      lastActiveTerminalCanStop = canStop;
      void vscode.commands.executeCommand('setContext', 'monorun.activeTerminalCanStop', canStop);
    }
    if (canRestart !== lastActiveTerminalCanRestart) {
      lastActiveTerminalCanRestart = canRestart;
      void vscode.commands.executeCommand(
        'setContext',
        'monorun.activeTerminalCanRestart',
        canRestart,
      );
    }
  };

  context.subscriptions.push(
    preferences,
    runtimeManager,
    commandRunner,
    debugCoordinator,
    registry,
    treeProvider,
    treeView,
    vscode.commands.registerCommand('monorun.refresh', () => controller.refresh()),
    vscode.commands.registerCommand('monorun.run', (node?: ServiceTreeNode) =>
      controller.run(node),
    ),
    vscode.commands.registerCommand('monorun.runTask', (node?: TaskTreeNode) =>
      controller.runTask(node),
    ),
    vscode.commands.registerCommand('monorun.debug', (node?: ServiceTreeNode) =>
      controller.debug(node),
    ),
    vscode.commands.registerCommand('monorun.stop', (node?: ServiceTreeNode) =>
      controller.stop(node),
    ),
    vscode.commands.registerCommand('monorun.restart', (node?: ServiceTreeNode) =>
      controller.restart(node),
    ),
    vscode.commands.registerCommand('monorun.showTerminal', (node?: ServiceTreeNode) =>
      controller.showTerminal(node),
    ),
    vscode.commands.registerCommand('monorun.copyRecentLogs', (node?: ServiceTreeNode) =>
      controller.copyRecentLogs(node),
    ),
    vscode.commands.registerCommand('monorun.openInBrowser', (node?: MonoRunTreeNode) =>
      controller.openInBrowser(node),
    ),
    vscode.commands.registerCommand('monorun.copyEndpointUrl', (node?: EndpointTreeNode) =>
      controller.copyEndpointUrl(node),
    ),
    vscode.commands.registerCommand('monorun.pin', (node?: ServiceTreeNode) =>
      controller.setPinned(node, true),
    ),
    vscode.commands.registerCommand('monorun.unpin', (node?: ServiceTreeNode) =>
      controller.setPinned(node, false),
    ),
    vscode.commands.registerCommand('monorun.hide', (node?: ServiceTreeNode) =>
      controller.setHidden(node, true),
    ),
    vscode.commands.registerCommand('monorun.unhide', (node?: ServiceTreeNode) =>
      controller.setHidden(node, false),
    ),
    vscode.commands.registerCommand('monorun.toggleShowHidden', () =>
      controller.toggleShowHidden(),
    ),
    vscode.commands.registerCommand('monorun.restoreHidden', () => controller.restoreHidden()),
    vscode.commands.registerCommand('monorun.revealInExplorer', (node?: ServiceTreeNode) =>
      controller.revealInExplorer(node),
    ),
    vscode.commands.registerCommand('monorun.openInTerminal', (node?: ServiceTreeNode) =>
      controller.openInTerminal(node),
    ),
    vscode.commands.registerCommand('monorun.openManifest', (node?: ServiceTreeNode) =>
      controller.openManifest(node),
    ),
    vscode.commands.registerCommand('monorun.groupByLanguage', () =>
      controller.setGroupByLanguage(true),
    ),
    vscode.commands.registerCommand('monorun.ungroupServices', () =>
      controller.setGroupByLanguage(false),
    ),
    vscode.commands.registerCommand('monorun.openSettings', () => controller.openSettings()),
    vscode.window.onDidChangeActiveTerminal(() => {
      syncActiveTerminalContext();
    }),
    vscode.window.onDidCloseTerminal(() => {
      syncActiveTerminalContext();
    }),
    runtimeManager.onDidChangeInstance(() => {
      syncActiveTerminalContext();
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('monorun')) {
        void registry.refresh();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void registry.refresh();
    }),
  );

  // Sync initial view context keys and trigger non-blocking initial discovery.
  treeProvider.refreshView();
  syncActiveTerminalContext();
  void registry.refresh();
}

export async function deactivate(): Promise<void> {
  const manager = activeRuntimeManager;
  const runner = activeCommandRunner;
  activeRuntimeManager = undefined;
  activeCommandRunner = undefined;
  await Promise.allSettled([manager?.disposeAll(), runner?.disposeAll()]);
}
