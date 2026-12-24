import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import type { CommandSpec, RunId, ServiceDefinition } from '../core';
import { buildEnvironment } from '../runtime/environment';
import { SpawnRuntime } from '../runtime/spawn-runtime';
import type { RuntimeManager } from '../runtime/runtime-manager';
import { createUniqueSessionName, type DebugSessionRegistry } from './session-registry';

const execFileAsync = promisify(execFile);

const INSPECTOR_PATTERN = /Debugger listening on ws:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)\//;

async function resolveNodeExecutable(command: CommandSpec): Promise<string> {
  const env = buildEnvironment(command);
  const whichCmd = process.platform === 'win32' ? 'where' : 'which';
  try {
    const { stdout } = await execFileAsync(whichCmd, ['node'], {
      env,
      timeout: 3000,
      windowsHide: true,
    });
    const first = stdout.trim().split(/\r?\n/)[0]?.trim();
    if (first && existsSync(first)) {
      return first;
    }
  } catch {
    // Fallback to common macOS/POSIX install paths.
  }

  const fallbacks =
    process.platform === 'win32'
      ? ['C:\\Program Files\\nodejs\\node.exe']
      : ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'];
  for (const candidate of fallbacks) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return 'node';
}

export async function startNodeDebug(options: {
  readonly runId: RunId;
  readonly service: ServiceDefinition;
  readonly extensionPath: string;
  readonly runtimeManager: RuntimeManager;
  readonly sessionRegistry: DebugSessionRegistry;
}): Promise<void> {
  const { runId, service, extensionPath, runtimeManager, sessionRegistry } = options;
  const bootstrapPath = path.join(extensionPath, 'dist', 'helpers', 'node-bootstrap.cjs');
  if (!existsSync(bootstrapPath)) {
    throw new Error(`Missing MonoRun Node debug helper: ${bootstrapPath}`);
  }

  const nodeBin = await resolveNodeExecutable(service.launch);
  const payload = JSON.stringify({
    executable: service.launch.executable,
    args: [...service.launch.args],
    cwd: service.launch.cwd,
  });

  const bootstrapCommand: CommandSpec = {
    executable: nodeBin,
    args: ['--inspect-brk=127.0.0.1:0', bootstrapPath],
    cwd: service.launch.cwd,
    env: {
      ...service.launch.env,
      MONORUN_BOOTSTRAP_PAYLOAD: payload,
    },
  };

  const handle = new SpawnRuntime(runId, bootstrapCommand, runtimeManager.getPlatform());
  const uniqueSessionName = createUniqueSessionName(service.name, runId);

  let resolvePort!: (port: number) => void;
  let rejectPort!: (error: Error) => void;
  const inspectorPortPromise = new Promise<number>((resolve, reject) => {
    resolvePort = resolve;
    rejectPort = reject;
  });

  let stderrBuffer = '';
  let portFound = false;

  const outputSub = handle.onOutput((chunk) => {
    if (portFound || chunk.stream !== 'stderr') {
      return;
    }
    stderrBuffer += chunk.text;
    if (stderrBuffer.length > 8192) {
      stderrBuffer = stderrBuffer.slice(-4096);
    }
    const match = stderrBuffer.match(INSPECTOR_PATTERN);
    if (match?.[1]) {
      portFound = true;
      resolvePort(Number(match[1]));
    }
  });

  const exitSub = handle.onExit((exit) => {
    if (!portFound) {
      rejectPort(
        new Error(
          `Node debug bootstrap exited before inspector became ready (code ${exit.code ?? 'unknown'}).`,
        ),
      );
    }
  });

  const timeout = setTimeout(() => {
    if (!portFound) {
      rejectPort(new Error('Timed out waiting for Node inspector port (20s).'));
    }
  }, 20000);

  let pendingReg: vscode.Disposable | undefined;
  try {
    await runtimeManager.startWithHandle(service, 'debug', handle);
    const inspectorPort = await inspectorPortPromise;

    runtimeManager.updateDebugState(service.id, runId, (instance) => {
      instance.debugPorts.add(inspectorPort);
      instance.debugStatus = 'attaching';
    });

    pendingReg = sessionRegistry.registerPending(
      runId,
      service.id,
      'node',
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
      type: 'node',
      request: 'attach',
      name: uniqueSessionName,
      address: '127.0.0.1',
      port: inspectorPort,
      cwd: service.projectDir,
      autoAttachChildProcesses: true,
      attachExistingChildren: false,
      continueOnAttach: true,
      sourceMaps: true,
      skipFiles: ['<node_internals>/**'],
    };

    const attached = await vscode.debug.startDebugging(service.workspaceFolder, debugConfig);
    if (!attached) {
      throw new Error('VS Code failed to attach JavaScript Debugger.');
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
