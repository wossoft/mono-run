import * as vscode from 'vscode';
import type { RunId, ServiceId } from '../core';

export interface DebugSessionCallbacks {
  readonly onStarted?: (session: vscode.DebugSession, isRoot: boolean) => void;
  readonly onTerminated?: (session: vscode.DebugSession, isRoot: boolean) => void;
}

export interface TrackedSession {
  readonly runId: RunId;
  readonly serviceId: ServiceId;
  readonly isRoot: boolean;
  readonly session: vscode.DebugSession;
}

interface PendingRegistration {
  readonly runId: RunId;
  readonly serviceId: ServiceId;
  readonly expectedType: string;
  readonly uniqueName: string;
  readonly callbacks: DebugSessionCallbacks;
}

export class DebugSessionRegistry implements vscode.Disposable {
  private readonly pendingByName = new Map<string, PendingRegistration>();
  private readonly activeBySessionId = new Map<string, TrackedSession>();
  private readonly callbacksByRunId = new Map<RunId, DebugSessionCallbacks>();
  private readonly sessionsByRunId = new Map<RunId, Set<vscode.DebugSession>>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor() {
    this.disposables.push(
      vscode.debug.onDidStartDebugSession((session) => this.handleStart(session)),
      vscode.debug.onDidTerminateDebugSession((session) => this.handleTerminate(session)),
    );
  }

  registerPending(
    runId: RunId,
    serviceId: ServiceId,
    expectedType: string,
    uniqueName: string,
    callbacks: DebugSessionCallbacks,
  ): vscode.Disposable {
    const registration: PendingRegistration = {
      runId,
      serviceId,
      expectedType,
      uniqueName,
      callbacks,
    };
    this.pendingByName.set(uniqueName, registration);
    this.callbacksByRunId.set(runId, callbacks);
    return new vscode.Disposable(() => {
      if (this.pendingByName.get(uniqueName) === registration) {
        this.pendingByName.delete(uniqueName);
      }
    });
  }

  getTrackedSession(sessionId: string): TrackedSession | undefined {
    return this.activeBySessionId.get(sessionId);
  }

  getSessionsForRun(runId: RunId): readonly vscode.DebugSession[] {
    return [...(this.sessionsByRunId.get(runId) ?? [])];
  }

  clearRun(runId: RunId): void {
    this.callbacksByRunId.delete(runId);
    const sessions = this.sessionsByRunId.get(runId);
    if (sessions) {
      for (const session of sessions) {
        this.activeBySessionId.delete(session.id);
      }
      this.sessionsByRunId.delete(runId);
    }
    for (const [name, reg] of this.pendingByName) {
      if (reg.runId === runId) {
        this.pendingByName.delete(name);
      }
    }
  }

  private handleStart(session: vscode.DebugSession): void {
    const pending = this.pendingByName.get(session.name);
    if (pending && this.matchesType(session.type, pending.expectedType)) {
      this.pendingByName.delete(session.name);
      this.attach(session, pending.runId, pending.serviceId, true);
      pending.callbacks.onStarted?.(session, true);
      return;
    }

    const parent = session.parentSession
      ? this.activeBySessionId.get(session.parentSession.id)
      : undefined;
    if (parent) {
      this.attach(session, parent.runId, parent.serviceId, false);
      this.callbacksByRunId.get(parent.runId)?.onStarted?.(session, false);
    }
  }

  private handleTerminate(session: vscode.DebugSession): void {
    const tracked = this.activeBySessionId.get(session.id);
    if (!tracked) {
      return;
    }
    this.activeBySessionId.delete(session.id);
    const runSessions = this.sessionsByRunId.get(tracked.runId);
    runSessions?.delete(session);
    const callbacks = this.callbacksByRunId.get(tracked.runId);
    if (runSessions && runSessions.size === 0) {
      this.sessionsByRunId.delete(tracked.runId);
    }
    callbacks?.onTerminated?.(session, tracked.isRoot);
  }

  private attach(
    session: vscode.DebugSession,
    runId: RunId,
    serviceId: ServiceId,
    isRoot: boolean,
  ): void {
    this.activeBySessionId.set(session.id, { runId, serviceId, isRoot, session });
    let set = this.sessionsByRunId.get(runId);
    if (!set) {
      set = new Set();
      this.sessionsByRunId.set(runId, set);
    }
    set.add(session);
  }

  private matchesType(actual: string, expected: string): boolean {
    if (actual === expected) {
      return true;
    }
    if (expected === 'node' && (actual === 'pwa-node' || actual === 'node-terminal')) {
      return true;
    }
    return false;
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.pendingByName.clear();
    this.activeBySessionId.clear();
    this.callbacksByRunId.clear();
    this.sessionsByRunId.clear();
  }
}

export function createUniqueSessionName(serviceName: string, runId: RunId): string {
  return `MonoRun · ${serviceName} · ${runId.slice(0, 6)}`;
}
