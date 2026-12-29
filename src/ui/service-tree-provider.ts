import * as vscode from 'vscode';
import { getServiceTasks, type ServiceInstance, type ServiceLanguage } from '../core';
import type { ServiceRegistry } from '../registry';
import type { RuntimeManager } from '../runtime';
import type { WorkspacePreferences } from '../state';
import {
  buildEndpointTreeItem,
  buildGroupTreeItem,
  buildServiceTreeItem,
  buildTaskTreeItem,
  formatEndpointUrl,
  getApplicationEndpoints,
  type EndpointTreeNode,
  type GroupTreeNode,
  type MonoRunTreeNode,
  type ServiceTreeNode,
  type TaskTreeNode,
} from './tree-items';

const LANGUAGE_GROUP_ORDER: readonly ServiceLanguage[] = ['node', 'java', 'dotnet'];

function isRunningLike(instance?: ServiceInstance): boolean {
  return (
    instance !== undefined &&
    (instance.status === 'running' ||
      instance.status === 'starting' ||
      instance.status === 'stopping')
  );
}

export class ServiceTreeProvider
  implements vscode.TreeDataProvider<MonoRunTreeNode>, vscode.Disposable
{
  private readonly changeEmitter = new vscode.EventEmitter<MonoRunTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this.changeEmitter.event;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly registry: ServiceRegistry,
    private readonly runtimeManager: RuntimeManager,
    private readonly preferences: WorkspacePreferences,
    private readonly extensionUri: vscode.Uri,
  ) {
    this.disposables.push(
      registry.onDidChange(() => this.refreshView()),
      runtimeManager.onDidChangeInstance(() => this.refreshView()),
      preferences.onDidChange(() => this.refreshView()),
    );
  }

  refreshView(): void {
    const knownIds = new Set(this.registry.getServices().map((service) => service.id));
    void vscode.commands.executeCommand(
      'setContext',
      'monorun.hasHiddenServices',
      this.preferences.hasHiddenServices(knownIds),
    );
    void vscode.commands.executeCommand(
      'setContext',
      'monorun.groupByLanguage',
      this.preferences.isGroupedByLanguage(),
    );
    this.changeEmitter.fire();
  }

  getTreeItem(element: MonoRunTreeNode): vscode.TreeItem {
    if (element.kind === 'group') {
      return buildGroupTreeItem(element);
    }
    if (element.kind === 'service') {
      return buildServiceTreeItem(element, this.extensionUri);
    }
    if (element.kind === 'task') {
      return buildTaskTreeItem(element);
    }
    return buildEndpointTreeItem(element);
  }

  getChildren(element?: MonoRunTreeNode): MonoRunTreeNode[] {
    if (element) {
      if (element.kind === 'group') {
        return [...element.services];
      }
      if (element.kind !== 'service') {
        return [];
      }
      const endpoints = getApplicationEndpoints(element.instance).map<EndpointTreeNode>(
        (endpoint) => ({
          kind: 'endpoint',
          serviceId: element.definition.id,
          endpoint,
          url: formatEndpointUrl(endpoint),
        }),
      );
      const tasks = getServiceTasks(element.definition).map<TaskTreeNode>((task) => ({
        kind: 'task',
        service: element.definition,
        task,
      }));
      return [...endpoints, ...tasks];
    }

    const services = this.registry.getServices();
    const showHidden = this.preferences.isShowingHidden();
    const grouped = this.preferences.isGroupedByLanguage();

    const nameCounts = new Map<string, number>();
    for (const service of services) {
      nameCounts.set(service.name, (nameCounts.get(service.name) ?? 0) + 1);
    }

    const nodes: ServiceTreeNode[] = [];
    for (const definition of services) {
      const instance = this.runtimeManager.getInstance(definition.id);
      const hidden = this.preferences.isHidden(definition.id);
      if (hidden && !showHidden && !isRunningLike(instance)) {
        continue;
      }
      nodes.push({
        kind: 'service',
        definition,
        instance,
        pinned: this.preferences.isPinned(definition.id),
        hidden,
        hasLogs: this.runtimeManager.hasLogs(definition.id),
        duplicateName: (nameCounts.get(definition.name) ?? 0) > 1,
        grouped,
        taskCount: getServiceTasks(definition).length,
      });
    }

    nodes.sort((a, b) => {
      if (a.pinned !== b.pinned) {
        return a.pinned ? -1 : 1;
      }
      const aActive = isRunningLike(a.instance);
      const bActive = isRunningLike(b.instance);
      if (aActive !== bActive) {
        return aActive ? -1 : 1;
      }
      if (a.definition.runnable !== b.definition.runnable) {
        return a.definition.runnable ? -1 : 1;
      }
      return a.definition.name.localeCompare(b.definition.name);
    });

    if (!grouped) {
      return nodes;
    }

    const byLanguage = new Map<ServiceLanguage, ServiceTreeNode[]>();
    for (const node of nodes) {
      const lang = node.definition.language;
      let list = byLanguage.get(lang);
      if (!list) {
        list = [];
        byLanguage.set(lang, list);
      }
      list.push(node);
    }

    const groups: GroupTreeNode[] = [];
    for (const language of LANGUAGE_GROUP_ORDER) {
      const groupServices = byLanguage.get(language);
      if (!groupServices || groupServices.length === 0) {
        continue;
      }
      groups.push({
        kind: 'group',
        language,
        services: groupServices,
        activeCount: groupServices.filter((node) => isRunningLike(node.instance)).length,
      });
    }
    return groups;
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.changeEmitter.dispose();
  }
}
