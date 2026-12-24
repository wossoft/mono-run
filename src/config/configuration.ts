import * as vscode from 'vscode';
import type {
  CommandSpec,
  EndpointHint,
  ServiceLanguage,
  ServiceKind,
  RelativeServiceId,
} from '../core';

export interface ServiceOverride {
  enabled?: boolean;
  name?: string;
  language?: ServiceLanguage;
  kind?: ServiceKind;
  cwd?: string;
  script?: string;
  task?: string;
  profile?: string;
  framework?: string;
  command?: Pick<CommandSpec, 'executable' | 'args'>;
  env?: CommandSpec['env'];
  endpoints?: readonly EndpointHint[];
  debug?: { enabled?: boolean; mainClass?: string; projectName?: string };
}

export type ServiceOverrides = Record<RelativeServiceId, ServiceOverride>;

export interface MonoRunConfiguration {
  services: ServiceOverrides;
  exclude: readonly string[];
  discovery: { maxDepth: number; respectGitignore: boolean };
  logs: { copyLines: number; maxBufferLines: number };
  monitor: { pollIntervalMs: number; startupPollIntervalMs: number };
}

function layers<T>(config: vscode.WorkspaceConfiguration, key: string) {
  const value = config.inspect<T>(key);
  return [
    value?.defaultValue,
    value?.globalValue,
    value?.workspaceValue,
    value?.workspaceFolderValue,
  ].filter((v): v is T => v != null);
}

function mergeServices(all: ServiceOverrides[]) {
  const services: ServiceOverrides = Object.create(null);
  for (const layer of all) {
    for (const [id, override] of Object.entries(layer)) {
      if (!override || typeof override !== 'object') continue;
      const old = services[id];
      const merged = { ...old, ...override };
      for (const key of ['name', 'cwd', 'script', 'task', 'profile', 'framework'] as const) {
        if (key in override && typeof override[key] !== 'string') merged[key] = old?.[key];
      }
      if (override.env)
        merged.env = {
          ...old?.env,
          ...Object.fromEntries(
            Object.entries(override.env).filter(
              ([, value]) => typeof value === 'string' || value === null,
            ),
          ),
        };
      if ('endpoints' in override)
        merged.endpoints = Array.isArray(override.endpoints)
          ? override.endpoints.filter(
              (hint) => Number.isInteger(hint?.port) && hint.port > 0 && hint.port <= 65535,
            )
          : old?.endpoints;
      if (override.debug) merged.debug = { ...old?.debug, ...override.debug };
      services[id] = merged;
    }
  }
  return services;
}

function bounded(value: number, min: number, max: number, fallback: number) {
  return Number.isInteger(value) ? Math.max(min, Math.min(value, max)) : fallback;
}

export function readConfiguration(folder: vscode.WorkspaceFolder): MonoRunConfiguration {
  const config = vscode.workspace.getConfiguration('monorun', folder.uri);
  function section<K extends 'discovery' | 'logs' | 'monitor'>(
    key: K,
    defaults: MonoRunConfiguration[K],
  ): MonoRunConfiguration[K] {
    return layers<Partial<MonoRunConfiguration[K]>>(config, key).reduce<MonoRunConfiguration[K]>(
      (prev, current) => ({ ...prev, ...current }),
      defaults,
    );
  }
  const discovery = section('discovery', { maxDepth: 6, respectGitignore: true });
  const logs = section('logs', { copyLines: 150, maxBufferLines: 2000 });
  const monitor = section('monitor', { pollIntervalMs: 2000, startupPollIntervalMs: 600 });
  const exclude = layers<string[]>(config, 'exclude').at(-1);
  return {
    services: mergeServices(layers<ServiceOverrides>(config, 'services')),
    exclude: Array.isArray(exclude) ? exclude : [],
    discovery: {
      maxDepth: bounded(discovery.maxDepth, 1, 12, 6),
      respectGitignore: discovery.respectGitignore !== false,
    },
    logs: {
      copyLines: bounded(logs.copyLines, 20, 2000, 150),
      maxBufferLines: bounded(logs.maxBufferLines, 200, 10000, 2000),
    },
    monitor: {
      pollIntervalMs: bounded(monitor.pollIntervalMs, 500, 10000, 2000),
      startupPollIntervalMs: bounded(monitor.startupPollIntervalMs, 250, 5000, 600),
    },
  };
}
