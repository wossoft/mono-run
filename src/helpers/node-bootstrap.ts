import { spawn } from 'node:child_process';

interface BootstrapPayload {
  executable: string;
  args: string[];
  cwd: string;
}

const PAYLOAD_ENV_KEY = 'MONORUN_BOOTSTRAP_PAYLOAD';

function parsePayload(): BootstrapPayload {
  const raw = process.env[PAYLOAD_ENV_KEY];
  if (!raw) {
    throw new Error(`Missing ${PAYLOAD_ENV_KEY} environment variable.`);
  }
  const parsed = JSON.parse(raw) as Partial<BootstrapPayload>;
  if (
    typeof parsed.executable !== 'string' ||
    !Array.isArray(parsed.args) ||
    typeof parsed.cwd !== 'string'
  ) {
    throw new Error(`Invalid ${PAYLOAD_ENV_KEY} payload.`);
  }
  return {
    executable: parsed.executable,
    args: parsed.args.map(String),
    cwd: parsed.cwd,
  };
}

function main(): void {
  const payload = parsePayload();

  // Read process.env after js-debug has attached and resumed from --inspect-brk,
  // preserving js-debug's child-process auto-attach environment variables.
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  delete childEnv[PAYLOAD_ENV_KEY];

  const child = spawn(payload.executable, payload.args, {
    cwd: payload.cwd,
    env: childEnv,
    shell: false,
    detached: false,
    stdio: 'inherit',
  });

  const forwardSignal = (signal: NodeJS.Signals): void => {
    if (!child.killed && child.exitCode === null) {
      try {
        child.kill(signal);
      } catch {
        // Child may already have exited.
      }
    }
  };

  process.on('SIGTERM', () => forwardSignal('SIGTERM'));
  process.on('SIGINT', () => forwardSignal('SIGINT'));

  child.on('error', (error) => {
    console.error(`[MonoRun bootstrap] Failed to spawn ${payload.executable}: ${error.message}`);
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 0);
  });
}

main();
