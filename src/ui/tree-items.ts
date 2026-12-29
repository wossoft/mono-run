import path from 'node:path';
import * as vscode from 'vscode';
import {
  normalizePosixPath,
  type ListeningEndpoint,
  type ServiceDefinition,
  type ServiceId,
  type ServiceInstance,
  type ServiceLanguage,
  type ServiceTask,
} from '../core';

export interface GroupTreeNode {
  readonly kind: 'group';
  readonly language: ServiceLanguage;
  readonly services: readonly ServiceTreeNode[];
  readonly activeCount: number;
}

export interface ServiceTreeNode {
  readonly kind: 'service';
  readonly definition: ServiceDefinition;
  readonly instance?: ServiceInstance;
  readonly pinned: boolean;
  readonly hidden: boolean;
  readonly hasLogs: boolean;
  readonly duplicateName: boolean;
  readonly grouped: boolean;
  readonly taskCount: number;
}

export interface EndpointTreeNode {
  readonly kind: 'endpoint';
  readonly serviceId: ServiceId;
  readonly endpoint: ListeningEndpoint;
  readonly url: string;
}

export interface TaskTreeNode {
  readonly kind: 'task';
  readonly service: ServiceDefinition;
  readonly task: ServiceTask;
}

export type MonoRunTreeNode = GroupTreeNode | ServiceTreeNode | EndpointTreeNode | TaskTreeNode;

const LANGUAGE_LABELS: Readonly<Record<ServiceLanguage, string>> = {
  node: 'Node',
  java: 'Java',
  dotnet: '.NET',
};

const GROUP_LABELS: Readonly<Record<ServiceLanguage, string>> = {
  node: 'Node.js',
  java: 'Java',
  dotnet: '.NET',
};

export function isWebEndpoint(endpoint: ListeningEndpoint): boolean {
  return endpoint.protocol === 'http' || endpoint.protocol === 'https';
}

export function formatEndpointUrl(endpoint: ListeningEndpoint): string {
  const host =
    !endpoint.host ||
    endpoint.host === '*' ||
    endpoint.host === '0.0.0.0' ||
    endpoint.host === '::' ||
    endpoint.host === '::1' ||
    endpoint.host === '127.0.0.1'
      ? 'localhost'
      : endpoint.host.includes(':') && !endpoint.host.startsWith('[')
        ? `[${endpoint.host}]`
        : endpoint.host;

  const scheme =
    endpoint.protocol === 'https'
      ? 'https'
      : endpoint.protocol === 'http'
        ? 'http'
        : endpoint.protocol === 'tcp'
          ? 'tcp'
          : 'http';
  return `${scheme}://${host}:${endpoint.port}`;
}

export function getApplicationEndpoints(instance?: ServiceInstance): readonly ListeningEndpoint[] {
  if (!instance) {
    return [];
  }
  return instance.endpoints.filter((endpoint) => endpoint.role === 'application');
}

export function getPrimaryPid(instance?: ServiceInstance): number | undefined {
  if (!instance) {
    return undefined;
  }
  return instance.applicationProcesses[0]?.pid ?? instance.rootProcess?.pid;
}

function getEffectiveStateKey(instance?: ServiceInstance): string {
  if (!instance || instance.status === 'stopped') {
    return 'stopped';
  }
  if (instance.status === 'running' && instance.mode === 'debug') {
    return 'debugging';
  }
  return instance.status;
}

function buildSvgIconPath(
  extensionUri: vscode.Uri,
  fileName: string,
): { light: vscode.Uri; dark: vscode.Uri } {
  return {
    light: vscode.Uri.joinPath(extensionUri, 'media', 'icons', 'light', fileName),
    dark: vscode.Uri.joinPath(extensionUri, 'media', 'icons', 'dark', fileName),
  };
}

function getStatusIcon(
  instance: ServiceInstance | undefined,
  extensionUri: vscode.Uri,
): vscode.TreeItem['iconPath'] {
  const key = getEffectiveStateKey(instance);
  switch (key) {
    case 'starting':
      return new vscode.ThemeIcon('loading~spin');
    case 'running':
      return buildSvgIconPath(extensionUri, 'status-running.svg');
    case 'debugging':
      return buildSvgIconPath(extensionUri, 'status-debugging.svg');
    case 'stopping':
      return new vscode.ThemeIcon('sync~spin');
    case 'crashed':
      return buildSvgIconPath(extensionUri, 'status-crashed.svg');
    default:
      return new vscode.ThemeIcon('circle-outline');
  }
}

export function buildGroupTreeItem(node: GroupTreeNode): vscode.TreeItem {
  const item = new vscode.TreeItem(
    GROUP_LABELS[node.language],
    vscode.TreeItemCollapsibleState.Expanded,
  );
  item.id = `group:${node.language}`;
  item.iconPath = new vscode.ThemeIcon('layers');
  item.description =
    node.activeCount > 0
      ? `${node.activeCount} running · ${node.services.length}`
      : `${node.services.length}`;
  item.contextValue = `group.${node.language}`;
  return item;
}

export function buildServiceTreeItem(
  node: ServiceTreeNode,
  extensionUri: vscode.Uri,
): vscode.TreeItem {
  const { definition, instance, pinned, hidden, hasLogs, duplicateName, grouped, taskCount } = node;
  const appEndpoints = getApplicationEndpoints(instance);
  const webEndpoints = appEndpoints.filter(isWebEndpoint);
  const isActive =
    instance !== undefined &&
    (instance.status === 'starting' ||
      instance.status === 'running' ||
      instance.status === 'stopping');

  const label = duplicateName
    ? `${definition.name} (${definition.workspaceFolder.name})`
    : definition.name;

  const collapsibleState =
    (isActive && appEndpoints.length > 0) || taskCount > 0
      ? vscode.TreeItemCollapsibleState.Collapsed
      : vscode.TreeItemCollapsibleState.None;

  const item = new vscode.TreeItem(label, collapsibleState);
  item.id = definition.id;
  item.iconPath = definition.runnable
    ? getStatusIcon(instance, extensionUri)
    : new vscode.ThemeIcon('package');

  const parts: string[] = [];
  if (pinned) {
    parts.push('Pinned');
  }
  if (!grouped) {
    parts.push(LANGUAGE_LABELS[definition.language]);
  }

  const relativeDir = normalizePosixPath(
    path.relative(definition.workspaceFolder.uri.fsPath, definition.projectDir),
  );

  const pid = getPrimaryPid(instance);
  if (!definition.runnable) {
    if (relativeDir) {
      parts.push(relativeDir);
    }
  } else if (instance?.status === 'crashed') {
    const code = instance.exitSignal ?? instance.exitCode;
    parts.push(code != null ? `Exit ${code}` : 'Crashed');
  } else if (instance?.status === 'starting') {
    parts.push(instance.mode === 'debug' ? 'Debugging...' : 'Starting...');
  } else if (instance?.status === 'stopping') {
    parts.push('Stopping...');
  } else if (instance?.status === 'running') {
    if (appEndpoints.length > 0) {
      parts.push(appEndpoints.map((e) => `:${e.port}`).join(' '));
    }
    if (pid !== undefined) {
      parts.push(`PID ${pid}`);
    }
  } else if (relativeDir) {
    parts.push(relativeDir);
  }
  if (hidden) {
    parts.push('Hidden');
  }

  item.description = parts.join(' · ');

  const stateKey = getEffectiveStateKey(instance);
  const contextParts = [definition.runnable ? `service.${stateKey}` : 'service.project'];
  if (pinned) contextParts.push('pinned');
  if (hidden) contextParts.push('hidden');
  if (definition.runnable && hasLogs) contextParts.push('logs');
  if (definition.runnable && webEndpoints.length > 0) contextParts.push('web');
  item.contextValue = contextParts.join('.');

  if (definition.runnable && hasLogs) {
    item.command = {
      command: 'monorun.showTerminal',
      title: 'Show Terminal',
      arguments: [node],
    };
  }

  const md = new vscode.MarkdownString();
  md.isTrusted = false;
  md.appendMarkdown(`**${definition.name}** (${LANGUAGE_LABELS[definition.language]})\n\n`);
  md.appendMarkdown(`- **ID**: \`${definition.relativeId}\`\n`);
  if (definition.runnable) {
    md.appendMarkdown(`- **Status**: ${stateKey}\n`);
    if (pid !== undefined && isActive) {
      md.appendMarkdown(`- **PID**: \`${pid}\`\n`);
    }
    if (appEndpoints.length > 0) {
      md.appendMarkdown(
        `- **Ports**: ${appEndpoints.map((e) => `\`${formatEndpointUrl(e)}\``).join(', ')}\n`,
      );
    }
    md.appendMarkdown(
      `- **Command**: \`${definition.launch.executable} ${definition.launch.args.join(' ')}\`\n`,
    );
  } else {
    md.appendMarkdown(`- **Type**: Scripts only\n`);
    md.appendMarkdown(`- **Scripts**: ${taskCount}\n`);
  }
  md.appendMarkdown(`- **Directory**: \`${definition.launch.cwd}\`\n`);
  md.appendMarkdown(`- **Source**: ${definition.source}\n`);
  if (instance?.lastError) {
    md.appendMarkdown(`\n**Last Error**: ${instance.lastError}\n`);
  }
  item.tooltip = md;

  return item;
}

export function buildEndpointTreeItem(node: EndpointTreeNode): vscode.TreeItem {
  const web = isWebEndpoint(node.endpoint);
  const item = new vscode.TreeItem(node.url, vscode.TreeItemCollapsibleState.None);
  item.id = `${node.serviceId}:endpoint:${node.endpoint.pid}:${node.endpoint.port}`;
  item.description = `PID ${node.endpoint.pid}`;
  item.iconPath = new vscode.ThemeIcon(web ? 'globe' : 'plug');
  item.contextValue = web ? 'endpoint.web' : 'endpoint.tcp';
  item.command = {
    command: web ? 'monorun.openInBrowser' : 'monorun.copyEndpointUrl',
    title: web ? 'Open in Browser' : 'Copy URL',
    arguments: [node],
  };
  return item;
}

export function buildTaskTreeItem(node: TaskTreeNode): vscode.TreeItem {
  const { service, task } = node;
  const item = new vscode.TreeItem(task.name, vscode.TreeItemCollapsibleState.None);
  item.id = `${service.id}:task:${task.id}`;
  item.description = task.description;
  item.iconPath = new vscode.ThemeIcon('terminal');
  item.contextValue = 'task';

  const commandLine = [task.command.executable, ...task.command.args].join(' ');
  const md = new vscode.MarkdownString();
  md.isTrusted = false;
  md.appendMarkdown(`**${task.name}** (${service.name})\n\n`);
  md.appendMarkdown(`- **Command**: \`${commandLine}\`\n`);
  if (task.description && task.description !== commandLine) {
    md.appendMarkdown(`- **Script**: \`${task.description}\`\n`);
  }
  md.appendMarkdown(`- **Directory**: \`${task.command.cwd}\`\n`);
  item.tooltip = md;

  return item;
}
