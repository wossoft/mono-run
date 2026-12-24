import * as vscode from 'vscode';

class PlaceholderTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<
    vscode.TreeItem | undefined | void
  >();

  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(): vscode.TreeItem[] {
    return [];
  }

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire();
  }

  dispose(): void {
    this.onDidChangeTreeDataEmitter.dispose();
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const treeProvider = new PlaceholderTreeProvider();

  const treeView = vscode.window.createTreeView('monorun.services', {
    treeDataProvider: treeProvider,
    showCollapseAll: false,
  });

  context.subscriptions.push(
    treeProvider,
    treeView,
    vscode.commands.registerCommand('monorun.refresh', () => {
      treeProvider.refresh();
    }),
    vscode.commands.registerCommand('monorun.openSettings', () => {
      void vscode.commands.executeCommand('workbench.action.openSettings', '@ext:monorun.monorun');
    }),
  );
}

export function deactivate(): void {
  // Cleanup will be wired to RuntimeManager in M2.
}
