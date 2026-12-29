import * as vscode from 'vscode';
import type { PlatformAdapter, ServiceDefinition, ServiceTask } from '../core';
import { CommandTerminal } from './command-terminal';

interface CommandEntry {
  readonly key: string;
  readonly terminal: vscode.Terminal;
  readonly pty: CommandTerminal;
}

export class CommandRunner implements vscode.Disposable {
  private readonly byKey = new Map<string, CommandEntry>();
  private readonly active = new Map<CommandTerminal, CommandEntry>();

  constructor(private readonly platform: PlatformAdapter) {}

  run(service: ServiceDefinition, task: ServiceTask): void {
    if (!vscode.workspace.isTrusted) {
      throw new Error('Trust this workspace before running commands.');
    }

    const key = `${service.id}::${task.id}`;
    const existing = this.byKey.get(key);
    if (existing && existing.terminal.exitStatus === undefined) {
      if (!existing.pty.isFinished()) {
        existing.terminal.show(false);
        return;
      }
      this.byKey.delete(key);
      this.active.delete(existing.pty);
      existing.terminal.dispose();
    }

    const pty = new CommandTerminal(task.command, this.platform, () => {
      if (this.byKey.get(key)?.pty === pty) {
        this.byKey.delete(key);
      }
      this.active.delete(pty);
    });
    const terminal = vscode.window.createTerminal({
      name: `${service.name}: ${task.name}`,
      pty,
    });
    const entry: CommandEntry = { key, terminal, pty };
    this.byKey.set(key, entry);
    this.active.set(pty, entry);
    terminal.show(false);
  }

  async disposeAll(): Promise<void> {
    const entries = [...this.active.values()];
    this.byKey.clear();
    this.active.clear();
    await Promise.allSettled(entries.map((entry) => entry.pty.stopProcess()));
    for (const entry of entries) {
      entry.terminal.dispose();
    }
  }

  dispose(): void {
    void this.disposeAll();
  }
}
