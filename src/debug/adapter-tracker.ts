import * as vscode from 'vscode';
import type { ExitInfo, LogChunk, ProcessIdentity, RunId } from '../core';
import type { DebugSessionRegistry } from './session-registry';

export interface DapEventListener {
  readonly onOutput: (chunk: LogChunk) => void;
  readonly onProcess: (identity: ProcessIdentity) => void;
  readonly onExit: (exit: ExitInfo) => void;
}

interface DapMessage {
  type?: string;
  event?: string;
  body?: {
    category?: string;
    output?: string;
    systemProcessId?: number;
    name?: string;
    exitCode?: number;
  };
}

const NOISY_CONSOLE_PATTERN =
  /^(?:Loaded '.*'|The thread .* has exited|You may only use the Microsoft .NET Core Debugger)/;

export class CoreClrAdapterTracker implements vscode.Disposable {
  private readonly listenersByRunId = new Map<RunId, DapEventListener>();
  private readonly registration: vscode.Disposable;

  constructor(private readonly registry: DebugSessionRegistry) {
    this.registration = vscode.debug.registerDebugAdapterTrackerFactory('coreclr', {
      createDebugAdapterTracker: (session) => {
        return {
          onDidSendMessage: (raw: unknown) => {
            const tracked = this.registry.getTrackedSession(session.id);
            if (!tracked) {
              return;
            }
            const listener = this.listenersByRunId.get(tracked.runId);
            if (!listener) {
              return;
            }
            this.dispatchMessage(raw as DapMessage, listener);
          },
        };
      },
    });
  }

  registerListener(runId: RunId, listener: DapEventListener): vscode.Disposable {
    this.listenersByRunId.set(runId, listener);
    return new vscode.Disposable(() => {
      if (this.listenersByRunId.get(runId) === listener) {
        this.listenersByRunId.delete(runId);
      }
    });
  }

  private dispatchMessage(message: DapMessage, listener: DapEventListener): void {
    if (!message || message.type !== 'event') {
      return;
    }
    const body = message.body;
    switch (message.event) {
      case 'output': {
        const text = body?.output;
        if (!text) {
          return;
        }
        const category = body.category;
        if (category === 'telemetry') {
          return;
        }
        if (category === 'console' && NOISY_CONSOLE_PATTERN.test(text.trim())) {
          return;
        }
        listener.onOutput({
          timestamp: Date.now(),
          stream: category === 'stderr' ? 'stderr' : category === 'stdout' ? 'stdout' : 'system',
          text,
        });
        break;
      }
      case 'process': {
        if (typeof body?.systemProcessId === 'number' && body.systemProcessId > 0) {
          listener.onProcess({
            pid: body.systemProcessId,
            executable: body.name,
          });
        }
        break;
      }
      case 'exited': {
        listener.onExit({
          code: typeof body?.exitCode === 'number' ? body.exitCode : null,
          signal: null,
        });
        break;
      }
      case 'terminated': {
        listener.onExit({ code: null, signal: null });
        break;
      }
    }
  }

  dispose(): void {
    this.registration.dispose();
    this.listenersByRunId.clear();
  }
}
