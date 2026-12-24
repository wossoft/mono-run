import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { Readable } from 'node:stream';
import * as vscode from 'vscode';
import type {
  CommandSpec,
  ExitInfo,
  LogChunk,
  PlatformAdapter,
  ProcessIdentity,
  ProcessOwnership,
  RunId,
  RuntimeHandle,
  StopResult,
} from '../core';
import { buildEnvironment } from './environment';

export class SpawnRuntime implements RuntimeHandle {
  readonly ownership = 'monorun';
  private readonly output = new vscode.EventEmitter<LogChunk>();
  private readonly exited = new vscode.EventEmitter<ExitInfo>();
  private readonly identified = new vscode.EventEmitter<ProcessIdentity>();
  readonly onOutput = this.output.event;
  readonly onExit = this.exited.event;
  readonly onProcess = this.identified.event;
  private child?: ChildProcess;
  private tracked: ProcessOwnership = { verifiedPids: [], expectedPorts: [] };

  constructor(
    readonly runId: RunId,
    private readonly command: CommandSpec,
    private readonly platform: PlatformAdapter,
  ) {}

  updateOwnership(ownership: ProcessOwnership): void {
    if (ownership.rootProcess?.pid === this.child?.pid) this.tracked = ownership;
  }

  private pipe(source: Readable, stream: 'stdout' | 'stderr'): void {
    const decoder = new StringDecoder('utf8');
    const emit = (text: string) => {
      if (text) this.output.fire({ timestamp: Date.now(), stream, text });
    };
    source.on('data', (bytes: Buffer) => emit(decoder.write(bytes)));
    source.once('end', () => emit(decoder.end()));
    source.on('error', (error) => emit(String(error) + '\n'));
  }

  async start(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.child) throw new Error('Runtime handle has already started');
    const { executable, args, cwd } = this.command;
    const detached = process.platform !== 'win32';
    const child = (this.child = spawn(executable, args, {
      cwd,
      env: buildEnvironment(this.command),
      shell: false,
      detached,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }));
    this.pipe(child.stdout, 'stdout');
    this.pipe(child.stderr, 'stderr');
    // close follows the last drained output, including partial UTF-8 sequences.
    child.once('close', (code, exitSignal) => this.exited.fire({ code, signal: exitSignal }));
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', resolve);
      if (child.pid !== undefined) {
        const rootProcess = {
          pid: child.pid,
          ppid: process.pid,
          pgid: detached ? child.pid : undefined,
        };
        this.tracked = {
          rootProcess,
          pgid: rootProcess.pgid,
          verifiedPids: [rootProcess],
          expectedPorts: [],
        };
        this.identified.fire(rootProcess);
      }
    });
  }

  async stop(signal: AbortSignal): Promise<StopResult> {
    if (!this.tracked.rootProcess)
      return { success: true, remainingPids: [], remainingPorts: [], warnings: [] };
    return this.platform.terminate(this.tracked, signal);
  }

  dispose(): void {
    this.output.dispose();
    this.exited.dispose();
    this.identified.dispose();
  }
}
