import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseLsof } from './macos/lsof-parser';

const execute = promisify(execFile);

// A failed probe must not leave its sibling running into the next poll.
export async function probePair<A, B>(first: Promise<A>, second: Promise<B>): Promise<[A, B]> {
  const [a, b] = await Promise.allSettled([first, second]);
  if (a.status === 'rejected') throw a.reason;
  if (b.status === 'rejected') throw b.reason;
  return [a.value, b.value];
}

export async function runCommand(
  file: string,
  args: string[],
  signal: AbortSignal,
): Promise<string> {
  const { stdout } = await execute(file, args, {
    signal,
    timeout: 4000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, LC_ALL: 'C' },
  });
  return stdout;
}

export async function readLsof(file: string, signal: AbortSignal) {
  try {
    return parseLsof(await runCommand(file, ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn'], signal));
  } catch (error) {
    // lsof exits with 1 for an empty selection.
    const failure = error as { code?: number; stderr?: string; stdout?: string };
    if (failure.code === 1 && !failure.stderr && !failure.stdout) return [];
    throw error;
  }
}
