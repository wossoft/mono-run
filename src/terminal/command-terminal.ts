import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { CommandSpec, ExitInfo, PlatformAdapter } from '../core';
import { SpawnRuntime } from '../runtime/spawn-runtime';

type TerminalState = 'idle' | 'starting' | 'running' | 'stopping' | 'finished' | 'closed';

function formatCommand(command: CommandSpec): string {
  return [command.executable, ...command.args]
    .map((part) => (/\s/.test(part) ? JSON.stringify(part) : part))
    .join(' ');
}

export class CommandTerminal implements vscode.Pseudoterminal {
  private readonly writer = new vscode.EventEmitter<string>();
  private readonly closer = new vscode.EventEmitter<number | void>();
  readonly onDidWrite = this.writer.event;
  readonly onDidClose = this.closer.event;

  private state: TerminalState = 'idle';
  private previousCR = false;
  private exitCode = 0;
  private closeRequested = false;
  private startAbort = new AbortController();
  private runtime?: SpawnRuntime;
  private listeners: vscode.Disposable[] = [];
  private stopping?: Promise<void>;

  constructor(
    private readonly command: CommandSpec,
    private readonly platform: PlatformAdapter,
    private readonly onClosed: () => void,
  ) {}

  isFinished(): boolean {
    return this.state === 'finished' || this.state === 'closed';
  }

  open(): void {
    if (this.state !== 'idle') return;
    this.state = 'starting';
    this.write(`\x1b[36m> ${formatCommand(this.command)}\x1b[0m\n`);

    const runtime = new SpawnRuntime(randomUUID(), this.command, this.platform);
    this.runtime = runtime;
    this.listeners = [
      runtime.onOutput((chunk) => this.write(chunk.text)),
      runtime.onExit((exit) => this.handleExit(exit)),
    ];

    void runtime.start(this.startAbort.signal).then(
      () => {
        if (this.state === 'starting') {
          this.state = 'running';
        }
      },
      (error: unknown) => {
        if (this.state === 'closed' || this.state === 'finished') return;
        this.cleanupRuntime();
        this.exitCode = 1;
        this.state = 'finished';
        const message = error instanceof Error ? error.message : String(error);
        this.write(
          `\n\x1b[31mFailed to start command: ${message}\x1b[0m\n\x1b[90mPress Enter to close this terminal.\x1b[0m\n`,
        );
      },
    );
  }

  handleInput(data: string): void {
    if (this.state === 'closed') return;
    if (this.state === 'finished') {
      if (!this.closeRequested && (data.includes('\r') || data.includes('\n'))) {
        this.closeRequested = true;
        this.closer.fire(this.exitCode);
      }
      return;
    }
    if ((this.state === 'starting' || this.state === 'running') && data.includes('\x03')) {
      this.write('\n\x1b[33m^C Stopping...\x1b[0m\n');
      void this.stopProcess();
    }
  }

  stopProcess(): Promise<void> {
    if (this.stopping) return this.stopping;
    if (this.state === 'starting' || this.state === 'running') {
      this.state = 'stopping';
    }
    this.startAbort.abort();

    const runtime = this.runtime;
    if (!runtime) {
      return Promise.resolve();
    }

    this.stopping = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        await runtime.stop(controller.signal);
      } catch {
        // Best-effort process cleanup.
      } finally {
        clearTimeout(timer);
      }
      if (this.state === 'stopping') {
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (this.state === 'stopping') {
          this.handleExit({ code: null, signal: 'SIGINT' });
        }
      }
    })();

    return this.stopping;
  }

  close(): void {
    if (this.state === 'closed') return;
    const needsStop =
      this.state === 'starting' || this.state === 'running' || this.state === 'stopping';
    this.state = 'closed';
    this.startAbort.abort();
    if (needsStop) {
      void this.stopProcess().finally(() => this.cleanupRuntime());
    } else {
      this.cleanupRuntime();
    }
    this.writer.dispose();
    this.closer.dispose();
    this.onClosed();
  }

  private handleExit(exit: ExitInfo): void {
    if (this.state === 'finished' || this.state === 'closed') return;
    this.cleanupRuntime();
    this.state = 'finished';
    this.exitCode = exit.code ?? (exit.signal ? 130 : 0);

    if (exit.code === 0) {
      this.write(
        '\n\x1b[32mProcess exited with code 0.\x1b[0m \x1b[90mPress Enter to close this terminal.\x1b[0m\n',
      );
    } else if (exit.signal) {
      this.write(
        `\n\x1b[33mProcess terminated (${exit.signal}).\x1b[0m \x1b[90mPress Enter to close this terminal.\x1b[0m\n`,
      );
    } else {
      this.write(
        `\n\x1b[31mProcess exited with code ${exit.code ?? 'unknown'}.\x1b[0m \x1b[90mPress Enter to close this terminal.\x1b[0m\n`,
      );
    }
  }

  private write(text: string): void {
    if (this.state === 'idle' || this.state === 'closed' || !text) return;
    const previousCR = this.previousCR;
    this.previousCR = text.endsWith('\r');
    this.writer.fire(
      text.replace(/\n/g, (_, index: number) =>
        (index ? text[index - 1] === '\r' : previousCR) ? '\n' : '\r\n',
      ),
    );
  }

  private cleanupRuntime(): void {
    for (const listener of this.listeners) {
      listener.dispose();
    }
    this.listeners = [];
    this.runtime?.dispose();
    this.runtime = undefined;
  }
}
