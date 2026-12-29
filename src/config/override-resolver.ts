import path from 'node:path';
import type { WorkspaceFolder } from 'vscode';
import { buildServiceId } from '../core';
import type { CommandSpec, RuntimeDescriptor, ServiceCandidate, ServiceDefinition } from '../core';
import { javaArgs } from '../discovery/java/java-detector';
import { dotnetArgs } from '../discovery/dotnet/dotnet-detector';
import { readLaunchSettings } from '../discovery/dotnet/launch-settings';
import { readJsonc } from '../discovery/manifest-index';
import { extractPackageScripts } from '../discovery/node/node-detector';
import { classifyScript } from '../discovery/node/script-classifier';
import type { ServiceOverride, ServiceOverrides } from './configuration';

function mergeEnv(base: CommandSpec['env'], changes: CommandSpec['env']) {
  if (!changes) return base;
  // Preserve explicit null entries so RuntimeManager can unset inherited process.env variables.
  return { ...base, ...changes };
}

function validCommand(
  command: ServiceOverride['command'],
): command is NonNullable<ServiceOverride['command']> {
  return (
    typeof command?.executable === 'string' &&
    !!command.executable.trim() &&
    Array.isArray(command.args) &&
    command.args.every((arg) => typeof arg === 'string')
  );
}

async function applyOverride(
  candidate: ServiceCandidate,
  override: ServiceOverride,
  root: string,
): Promise<ServiceCandidate> {
  let { runtime, endpointHints, runnable } = candidate;
  const cwd = override.cwd !== undefined ? path.resolve(root, override.cwd) : candidate.launch.cwd;
  let { executable, args } = candidate.launch;
  switch (runtime.language) {
    case 'node':
      if (override.script && override.script !== runtime.script) {
        runtime = { ...runtime, script: override.script };
        args = ['run', override.script];
        runnable = true;
        const pkg = await readJsonc(path.join(candidate.projectDir, 'package.json'));
        const scripts = pkg?.scripts as Record<string, unknown> | undefined;
        const source = scripts?.[override.script];
        endpointHints =
          typeof source === 'string'
            ? (classifyScript(override.script, source, scripts)?.endpointHints ?? [])
            : [];
      }
      break;
    case 'java': {
      let task = override.task ?? runtime.task;
      if (runtime.buildTool === 'gradle' && runtime.modulePath && !task.includes(':'))
        task = runtime.modulePath + ':' + task;
      runtime = { ...runtime, task, mainClass: override.debug?.mainClass ?? runtime.mainClass };
      args = javaArgs(runtime);
      if (cwd !== candidate.launch.cwd) {
        if (executable.startsWith('./'))
          executable = path.resolve(candidate.launch.cwd, executable);
        if (runtime.buildTool === 'maven') {
          args = [
            '-f',
            path.join(candidate.projectDir, 'pom.xml'),
            ...javaArgs({ ...runtime, modulePath: undefined }),
          ];
        } else args = ['-p', runtime.buildRoot, ...args];
      }
      break;
    }
    case 'dotnet':
      if (override.profile !== undefined && override.profile !== runtime.launchProfile) {
        endpointHints = (await readLaunchSettings(candidate.projectDir, override.profile))
          .endpointHints;
      }
      runtime = {
        ...runtime,
        launchProfile: override.profile ?? runtime.launchProfile,
        framework: override.framework ?? runtime.framework,
      };
      args = dotnetArgs(runtime);
      break;
  }
  if (validCommand(override.command)) {
    ({ executable, args } = override.command);
    runnable = true;
  }
  return {
    ...candidate,
    name: override.name ?? candidate.name,
    kind: override.kind ?? candidate.kind,
    runnable,
    runtime,
    launch: { executable, args, cwd, env: mergeEnv(candidate.launch.env, override.env) },
    endpointHints: override.endpoints ?? endpointHints,
  };
}

async function customCandidate(
  relativeId: string,
  override: ServiceOverride,
  root: string,
): Promise<ServiceCandidate | undefined> {
  const { language, command } = override;
  if (!validCommand(command) || !relativeId.slice('custom:'.length).trim()) return;
  const projectDir = path.resolve(root, override.cwd ?? '.');
  // A custom command has no manifest. Only derive runtime metadata from explicit arguments.
  let runtime: RuntimeDescriptor;
  const bin = path.basename(command.executable).replace(/\.(cmd|bat|exe)$/i, '');
  switch (language) {
    case 'node': {
      const packageManager = bin === 'pnpm' || bin === 'yarn' || bin === 'bun' ? bin : 'npm';
      const pkg = await readJsonc(path.join(projectDir, 'package.json'));
      runtime = {
        language,
        packageManager,
        script: override.script ?? (command.args[0] === 'run' ? command.args[1] : undefined),
        scripts: extractPackageScripts(pkg),
      };
      break;
    }
    case 'java':
      runtime = {
        language,
        buildTool: bin.startsWith('gradle') ? 'gradle' : 'maven',
        buildRoot: projectDir,
        task: override.task ?? command.args[0] ?? '',
        mainClass: override.debug?.mainClass,
      };
      break;
    case 'dotnet': {
      const index = command.args.indexOf('--project');
      const project =
        index >= 0 ? command.args[index + 1] : command.args.find((arg) => arg.endsWith('.csproj'));
      runtime = {
        language,
        projectFile: project ? path.resolve(projectDir, project) : '',
        launchProfile: override.profile,
        framework: override.framework,
      };
      break;
    }
    default:
      return;
  }
  return {
    relativeId,
    relativeManifestPath: '',
    name: override.name ?? relativeId.slice('custom:'.length),
    language,
    projectDir,
    runnable: true,
    kind: override.kind ?? 'application',
    runtime,
    launch: {
      executable: command.executable,
      args: command.args,
      cwd: projectDir,
      env: mergeEnv(undefined, override.env),
    },
    endpointHints: override.endpoints ?? [],
    confidence: 'high',
    diagnostics: [],
  };
}

export async function resolveOverrides(
  folder: WorkspaceFolder,
  candidates: readonly ServiceCandidate[],
  services: ServiceOverrides,
): Promise<ServiceDefinition[]> {
  const results: ServiceDefinition[] = [];
  const root = folder.uri.fsPath;
  function add(candidate: ServiceCandidate, source: ServiceDefinition['source']) {
    results.push({
      ...candidate,
      source,
      workspaceFolder: folder,
      id: buildServiceId(folder.uri.toString(), candidate.relativeId),
    });
  }
  for (const candidate of candidates) {
    const override = services[candidate.relativeId];
    if (override?.enabled === false) continue;
    if (override) add(await applyOverride(candidate, override, root), 'overridden');
    else add(candidate, 'discovered');
  }
  for (const [id, override] of Object.entries(services)) {
    if (!id.startsWith('custom:') || override.enabled === false) continue;
    const custom = await customCandidate(id, override, root);
    if (custom) add(custom, 'custom');
  }
  return results;
}
