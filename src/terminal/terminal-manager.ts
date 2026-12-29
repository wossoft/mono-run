import * as vscode from 'vscode';
import type { LogChunk, ServiceId, ServiceInstance } from '../core';
import { LogBuffer } from './log-buffer';
import { formatLogs } from './log-formatter';
import { ServiceTerminal } from './service-terminal';

interface Entry {
  instance: ServiceInstance;
  logs: LogBuffer;
  panel?: { terminal: vscode.Terminal; pty: ServiceTerminal };
}

export class TerminalManager implements vscode.Disposable {
  private readonly entries = new Map<ServiceId, Entry>();
  private readonly terminalToService = new Map<vscode.Terminal, ServiceId>();

  constructor(private readonly interrupt: (id: ServiceId) => void) {}

  private ensurePanel(entry: Entry) {
    if (entry.panel && entry.panel.terminal.exitStatus === undefined) return entry.panel;
    if (entry.panel) {
      this.terminalToService.delete(entry.panel.terminal);
    }
    const { serviceId, definition } = entry.instance;
    const pty = new ServiceTerminal(
      () => entry.logs.replay(),
      () => this.interrupt(serviceId),
      () => entry.instance.status === 'stopped' || entry.instance.status === 'crashed',
      () => {
        if (entry.panel?.pty === pty) {
          this.terminalToService.delete(entry.panel.terminal);
          entry.panel = undefined;
        }
      },
    );
    const terminal = vscode.window.createTerminal({ name: definition.name, pty });
    this.terminalToService.set(terminal, serviceId);
    return (entry.panel = { pty, terminal });
  }

  resetForNewRun(instance: ServiceInstance): void {
    const id = instance.serviceId;
    const existing = this.entries.get(id);
    const settings = vscode.workspace
      .getConfiguration('monorun')
      .get<{ maxBufferLines?: number }>('logs');
    const logs = new LogBuffer(settings?.maxBufferLines);
    const entry: Entry = existing ?? { instance, logs };
    entry.instance = instance;
    entry.logs = logs;
    this.entries.set(id, entry);
    const panel = this.ensurePanel(entry);
    if (existing) panel.pty.write('\x1b[0m\x1b[2J\x1b[3J\x1b[H');
    this.appendLog(id, {
      timestamp: Date.now(),
      stream: 'system',
      text:
        '\x1b[36m--- ' +
        (existing ? 'Restart' : 'Start') +
        ' · ' +
        instance.definition.name +
        ' ---\x1b[0m\n',
    });
  }

  appendLog(id: ServiceId, chunk: LogChunk): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.logs.append(chunk.text);
    entry.panel?.pty.write(chunk.text);
  }

  showTerminal(id: ServiceId): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.ensurePanel(entry).terminal.show(true);
    return true;
  }

  getRecentLogs(id: ServiceId, maxLines?: number): string | undefined {
    const entry = this.entries.get(id);
    if (!entry?.logs.hasLogs) return undefined;
    const limit =
      maxLines ??
      vscode.workspace.getConfiguration('monorun').get<{ copyLines?: number }>('logs')?.copyLines ??
      150;
    return formatLogs(entry.instance, entry.logs.recent(limit));
  }

  hasLogs(id: ServiceId): boolean {
    return this.entries.get(id)?.logs.hasLogs ?? false;
  }

  getServiceIdForTerminal(terminal: vscode.Terminal | undefined): ServiceId | undefined {
    if (!terminal || terminal.exitStatus !== undefined) return undefined;
    return this.terminalToService.get(terminal);
  }

  dispose(): void {
    for (const { panel } of this.entries.values()) {
      panel?.terminal.dispose();
      panel?.pty.close();
    }
    this.terminalToService.clear();
    this.entries.clear();
  }
}
