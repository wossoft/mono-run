import type { CommandSpec } from '../core';

export function buildEnvironment(command: CommandSpec): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const noColor = command.env?.NO_COLOR === undefined ? env.NO_COLOR : command.env.NO_COLOR;
  if (!noColor) {
    env.FORCE_COLOR ??= '1';
    env.CLICOLOR_FORCE ??= '1';
  }
  for (const [key, value] of Object.entries(command.env ?? {})) {
    if (process.platform === 'win32') {
      const old = Object.keys(env).find((name) => name.toLowerCase() === key.toLowerCase());
      if (old) delete env[old];
    }
    if (value === null) delete env[key];
    else env[key] = value;
  }
  if (process.platform === 'darwin' && command.env?.PATH !== null) {
    const dirs = env.PATH ? env.PATH.split(':') : [];
    for (const path of ['/opt/homebrew/bin', '/usr/local/bin']) {
      if (!dirs.includes(path)) dirs.push(path);
    }
    env.PATH = dirs.join(':');
  }
  return env;
}
