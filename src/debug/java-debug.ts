import { existsSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { CommandSpec, RunId, ServiceDefinition } from '../core';
import { SpawnRuntime } from '../runtime/spawn-runtime';
import type { RuntimeManager } from '../runtime/runtime-manager';
import { allocateFreePort } from './port-allocator';
import { createUniqueSessionName, type DebugSessionRegistry } from './session-registry';

const JDWP_READY_PATTERN = /Listening for transport dt_socket at address:\s*(?:[\w.:-]+:)?(\d+)/;

function buildJavaDebugCommand(
  service: ServiceDefinition,
  jdwpPort: number,
  extensionPath: string,
): CommandSpec {
  if (service.runtime.language !== 'java') {
    throw new Error('Java debug strategy requires a Java service.');
  }

  const { buildTool, task, modulePath } = service.runtime;
  const jdwpArg = `-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:${jdwpPort}`;

  if (buildTool === 'maven') {
    const baseArgs = [...service.launch.args];
    if (task === 'spring-boot:run') {
      baseArgs.push(`-Dspring-boot.run.jvmArguments=${jdwpArg}`);
      return { ...service.launch, args: baseArgs };
    }
    if (task === 'quarkus:dev') {
      const filtered = baseArgs.filter((arg) => !arg.startsWith('-Ddebug='));
      filtered.push(`-Ddebug=${jdwpPort}`, '-DdebugHost=127.0.0.1', '-Dsuspend=y');
      return { ...service.launch, args: filtered };
    }
    if (task === 'mn:run') {
      baseArgs.push(`-Dmn.jvmArgs=${jdwpArg}`);
      return { ...service.launch, args: baseArgs };
    }
    throw new Error(
      `Unsupported Maven task "${task}" for zero-config JDWP injection. Use spring-boot:run, quarkus:dev, mn:run, or configure mainClass.`,
    );
  }

  const initScriptPath = path.join(extensionPath, 'dist', 'helpers', 'monorun-debug.init.gradle');
  if (!existsSync(initScriptPath)) {
    throw new Error(`Missing MonoRun Gradle debug init script: ${initScriptPath}`);
  }

  const normalizedTask = task.startsWith(':')
    ? task
    : modulePath
      ? `${modulePath}:${task}`
      : `:${task}`;

  const gradleArgs = [
    '--no-daemon',
    '--no-configuration-cache',
    '--init-script',
    initScriptPath,
    `-PmonorunDebugTask=${normalizedTask}`,
    `-PmonorunDebugPort=${jdwpPort}`,
    ...service.launch.args.filter((arg) => arg !== '--debug-jvm'),
  ];

  return {
    ...service.launch,
    args: gradleArgs,
  };
}

export async function startJavaDebug(options: {
  readonly runId: RunId;
  readonly service: ServiceDefinition;
  readonly extensionPath: string;
  readonly runtimeManager: RuntimeManager;
  readonly sessionRegistry: DebugSessionRegistry;
}): Promise<void> {
  const { runId, service, extensionPath, runtimeManager, sessionRegistry } = options;
  const jdwpPort = await allocateFreePort('127.0.0.1');
  const debugCommand = buildJavaDebugCommand(service, jdwpPort, extensionPath);
  const handle = new SpawnRuntime(runId, debugCommand, runtimeManager.getPlatform());
  const uniqueSessionName = createUniqueSessionName(service.name, runId);

  let resolveReady!: (port: number) => void;
  let rejectReady!: (error: Error) => void;
  const jdwpReadyPromise = new Promise<number>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  let logTail = '';
  let ready = false;

  const outputSub = handle.onOutput((chunk) => {
    if (ready) {
      return;
    }
    logTail += chunk.text;
    if (logTail.length > 16384) {
      logTail = logTail.slice(-8192);
    }
    const match = logTail.match(JDWP_READY_PATTERN);
    if (match?.[1]) {
      ready = true;
      resolveReady(Number(match[1]));
    }
  });

  const exitSub = handle.onExit((exit) => {
    if (!ready) {
      rejectReady(
        new Error(
          `Java service exited before JDWP port ${jdwpPort} became ready (code ${exit.code ?? 'unknown'}).`,
        ),
      );
    }
  });

  const timeout = setTimeout(() => {
    if (!ready) {
      rejectReady(new Error(`Timed out waiting for Java JDWP port ${jdwpPort} (120s).`));
    }
  }, 120000);

  let pendingReg: vscode.Disposable | undefined;
  try {
    await runtimeManager.startWithHandle(service, 'debug', handle, { debugPorts: [jdwpPort] });
    runtimeManager.appendSystemLog(
      service.id,
      runId,
      `Waiting for Java JDWP listener on 127.0.0.1:${jdwpPort}...`,
    );

    const activePort = await jdwpReadyPromise;
    runtimeManager.updateDebugState(service.id, runId, (instance) => {
      instance.debugPorts.add(activePort);
      instance.debugStatus = 'attaching';
    });

    pendingReg = sessionRegistry.registerPending(
      runId,
      service.id,
      'java',
      uniqueSessionName,
      {
        onStarted: (session, isRoot) => {
          runtimeManager.updateDebugState(service.id, runId, (instance) => {
            instance.debugSessionIds.add(session.id);
            if (isRoot) {
              instance.debugStatus = 'attached';
            }
          });
        },
        onTerminated: (session, isRoot) => {
          runtimeManager.updateDebugState(service.id, runId, (instance) => {
            instance.debugSessionIds.delete(session.id);
          });
          if (isRoot) {
            const current = runtimeManager.getInstance(service.id);
            if (current && current.runId === runId && !current.stopRequested) {
              void runtimeManager.stop(service.id);
            }
          }
        },
      },
    );

    const debugConfig: vscode.DebugConfiguration = {
      type: 'java',
      request: 'attach',
      name: uniqueSessionName,
      hostName: '127.0.0.1',
      port: activePort,
    };

    const attached = await vscode.debug.startDebugging(service.workspaceFolder, debugConfig);
    if (!attached) {
      throw new Error('VS Code failed to attach Debugger for Java.');
    }
  } catch (error) {
    pendingReg?.dispose();
    sessionRegistry.clearRun(runId);
    runtimeManager.updateDebugState(service.id, runId, (instance) => {
      instance.debugStatus = 'failed';
      instance.lastError = String(error);
    });
    await runtimeManager.stop(service.id);
    throw error;
  } finally {
    clearTimeout(timeout);
    outputSub.dispose();
    exitSub.dispose();
  }
}
