import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import type {
  ExitInfo,
  LogChunk,
  PlatformAdapter,
  ProcessIdentity,
  ProcessOwnership,
  RunId,
  RuntimeHandle,
  ServiceDefinition,
  StopResult,
} from '../core';
import { buildEnvironment } from '../runtime/environment';
import type { CoreClrAdapterTracker } from './adapter-tracker';
import type { DebugSessionRegistry } from './session-registry';

const execFileAsync = promisify(execFile);

export class DotnetCoreClrRuntime implements RuntimeHandle {
  readonly ownership = 'debug-adapter';
  private readonly output = new vscode.EventEmitter<LogChunk>();
  private readonly exited = new vscode.EventEmitter<ExitInfo>();
  private readonly identified = new vscode.EventEmitter<ProcessIdentity>();
  readonly onOutput = this.output.event;
  readonly onExit = this.exited.event;
  readonly onProcess = this.identified.event;

  private readonly disposables: vscode.Disposable[] = [];
  private tracked: ProcessOwnership = { verifiedPids: [], expectedPorts: [] };
  private exitEmitted = false;
  private buildChild?: ReturnType<typeof spawn>;

  constructor(
    readonly runId: RunId,
    private readonly service: ServiceDefinition,
    private readonly uniqueSessionName: string,
    private readonly platform: PlatformAdapter,
    private readonly sessionRegistry: DebugSessionRegistry,
    private readonly tracker: CoreClrAdapterTracker,
    private readonly onAttached: (session: vscode.DebugSession) => void,
    private readonly onSessionTerminated: () => void,
  ) {}

  updateOwnership(ownership: ProcessOwnership): void {
    this.tracked = ownership;
  }

  private emitSystem(text: string): void {
    this.output.fire({
      timestamp: Date.now(),
      stream: 'system',
      text: `[MonoRun] ${text}\r\n`,
    });
  }

  private emitExitOnce(info: ExitInfo): void {
    if (this.exitEmitted) {
      return;
    }
    this.exitEmitted = true;
    this.exited.fire(info);
  }

  async start(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.service.runtime.language !== 'dotnet') {
      throw new Error('DotnetCoreClrRuntime requires a .NET service.');
    }
    const { projectFile, framework, launchProfile } = this.service.runtime;
    if (!projectFile) {
      throw new Error('Cannot debug custom .NET service without a .csproj path.');
    }

    const env = buildEnvironment(this.service.launch);

    // Step 1: Debug build streamed to the service terminal.
    this.emitSystem(`Building ${path.basename(projectFile)} (Debug)...`);
    const buildOutput = await this.runDotnetBuild(projectFile, framework, env, signal);
    signal.throwIfAborted();

    // Step 2: Query exact TargetPath via MSBuild -getProperty, with build-log fallback.
    const targetPath = await this.resolveTargetPath(projectFile, framework, env, buildOutput, signal);
    signal.throwIfAborted();
    this.emitSystem(`Launching coreclr debugger for ${path.basename(targetPath)}...`);

    // Step 3: Wire DAP tracker & session registry before starting debug session.
    this.disposables.push(
      this.tracker.registerListener(this.runId, {
        onOutput: (chunk) => this.output.fire(chunk),
        onProcess: (identity) => {
          this.tracked = {
            ...this.tracked,
            rootProcess: identity,
            verifiedPids: [identity],
          };
          this.identified.fire(identity);
        },
        onExit: (exit) => this.emitExitOnce(exit),
      }),
      this.sessionRegistry.registerPending(
        this.runId,
        this.service.id,
        'coreclr',
        this.uniqueSessionName,
        {
          onStarted: (session, isRoot) => {
            if (isRoot) {
              this.onAttached(session);
            }
          },
          onTerminated: (_session, isRoot) => {
            if (isRoot) {
              this.emitExitOnce({ code: null, signal: null });
              this.onSessionTerminated();
            }
          },
        },
      ),
    );

    const launchSettingsFilePath = path.join(
      this.service.projectDir,
      'Properties',
      'launchSettings.json',
    );
    const envOverrides: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.service.launch.env ?? {})) {
      if (typeof v === 'string') {
        envOverrides[k] = v;
      }
    }

    const config: vscode.DebugConfiguration = {
      type: 'coreclr',
      request: 'launch',
      name: this.uniqueSessionName,
      program: targetPath,
      cwd: this.service.launch.cwd,
      console: 'internalConsole',
      internalConsoleOptions: 'neverOpen',
      stopAtEntry: false,
      env: envOverrides,
    };

    if (existsSync(launchSettingsFilePath)) {
      config.launchSettingsFilePath = launchSettingsFilePath;
      config.launchSettingsProfile = launchProfile ?? '';
    }

    const started = await vscode.debug.startDebugging(this.service.workspaceFolder, config);
    if (!started) {
      throw new Error('VS Code failed to start coreclr debug session.');
    }
  }

  private async runDotnetBuild(
    projectFile: string,
    framework: string | undefined,
    env: NodeJS.ProcessEnv,
    signal: AbortSignal,
  ): Promise<string> {
    const args = ['build', projectFile, '-c', 'Debug'];
    if (framework) {
      args.push('-f', framework);
    }

    let captured = '';
    const child = (this.buildChild = spawn('dotnet', args, {
      cwd: this.service.launch.cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }));

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore already exited build process.
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });

    const outDecoder = new StringDecoder('utf8');
    const errDecoder = new StringDecoder('utf8');

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = outDecoder.write(chunk);
      captured += text;
      if (text) this.output.fire({ timestamp: Date.now(), stream: 'stdout', text });
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = errDecoder.write(chunk);
      if (text) this.output.fire({ timestamp: Date.now(), stream: 'stderr', text });
    });

    try {
      const code = await new Promise<number | null>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (exitCode) => {
          const outTail = outDecoder.end();
          const errTail = errDecoder.end();
          if (outTail) {
            captured += outTail;
            this.output.fire({ timestamp: Date.now(), stream: 'stdout', text: outTail });
          }
          if (errTail) {
            this.output.fire({ timestamp: Date.now(), stream: 'stderr', text: errTail });
          }
          resolve(exitCode);
        });
      });
      if (code !== 0) {
        throw new Error(`dotnet build failed with exit code ${code ?? 'unknown'}.`);
      }
      return captured;
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.buildChild = undefined;
    }
  }

  private async resolveTargetPath(
    projectFile: string,
    framework: string | undefined,
    env: NodeJS.ProcessEnv,
    buildOutput: string,
    signal: AbortSignal,
  ): Promise<string> {
    const args = ['msbuild', projectFile, '-nologo', '-property:Configuration=Debug'];
    if (framework) {
      args.push(`-property:TargetFramework=${framework}`);
    }
    args.push('-getProperty:TargetPath');

    try {
      const { stdout } = await execFileAsync('dotnet', args, {
        cwd: this.service.launch.cwd,
        env,
        signal,
        timeout: 15000,
        windowsHide: true,
      });
      const candidate = stdout.trim().split(/\r?\n/).pop()?.trim();
      if (candidate && existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Fall through to build output parsing for MSBuild < 17.8.
    }

    const match = buildOutput.match(/->\s*(.+\.dll)\s*$/m);
    const fromBuild = match?.[1]?.trim();
    if (fromBuild && existsSync(fromBuild)) {
      return fromBuild;
    }

    throw new Error(
      `Unable to resolve Debug TargetPath for ${path.basename(projectFile)}. Check build output in terminal.`,
    );
  }

  async stop(signal: AbortSignal): Promise<StopResult> {
    if (this.buildChild && this.buildChild.exitCode === null) {
      try {
        this.buildChild.kill('SIGTERM');
      } catch {
        // Ignore already exited build process.
      }
    }

    const sessions = this.sessionRegistry.getSessionsForRun(this.runId);
    for (const session of sessions) {
      await vscode.debug.stopDebugging(session);
    }

    if (this.tracked.rootProcess || this.tracked.verifiedPids.length > 0) {
      return this.platform.terminate(this.tracked, signal);
    }
    return { success: true, remainingPids: [], remainingPorts: [], warnings: [] };
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.sessionRegistry.clearRun(this.runId);
    this.output.dispose();
    this.exited.dispose();
    this.identified.dispose();
  }
}
