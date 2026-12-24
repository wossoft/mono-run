import { parse } from 'shell-quote';
import type { EndpointHint, ServiceCandidate } from '../../core';

const priority = ['dev', 'start:dev', 'dev:local', 'start:local', 'serve', 'start', 'preview'];
const toolName =
  /^(?:build|test|lint|type-?check|check|format|clean|prepare|prepublish|postinstall|compile|watch|storybook:build|e2e|release|deploy)(?:$|[:.-])/i;
const tools =
  /^(?:tsc|vue-tsc|tsup|rollup|esbuild|swc|babel|vitest|jest|mocha|ava|eslint|biome|prettier|stylelint|playwright|cypress|rimraf|tailwindcss|typedoc|changeset|tsdown|unbuild|tsc-watch|turbo-gen|prisma|husky|lint-staged)$/;
const aggregate = /^(?:concurrently|npm-run-all2?|run-p|run-s|parallelshell)$/;
const wrappers = /^(?:cross-env(?:-shell)?|env|npx|bunx|corepack|exec|command)$/;

function commands(source: string) {
  const segments: string[][] = [[]];
  for (const token of parse(source, (key) => '$' + key)) {
    const segment = segments[segments.length - 1]!;
    if (typeof token === 'string') segment.push(token);
    else if ('comment' in token) break;
    else if (token.op === 'glob') segment.push(token.pattern);
    else if (['&&', '||', ';', '&', '|', '|&', '(', ')'].includes(token.op)) segments.push([]);
  }
  return segments
    .map((words) => {
      while (words.length) {
        const first = words[0]!;
        if (wrappers.test(first) || /^\w+=/.test(first) || first.startsWith('-')) words.shift();
        else if (
          ['pnpm', 'yarn', 'npm'].includes(first) &&
          ['exec', 'dlx'].includes(words[1] ?? '') &&
          !isAggregate(words)
        )
          words.splice(0, 2);
        else break;
      }
      if (words.length)
        words[0] = words[0]!
          .split(/[\\/]/)
          .pop()!
          .replace(/\.cmd$/i, '')
          .replace(/@(?:latest|\d[\w.-]*)$/, '');
      return words;
    })
    .filter((words) => words.length);
}

function isAggregate([bin = '', ...args]: string[]) {
  const has = (...flags: string[]) => args.some((a) => flags.includes(a.split('=')[0]!));
  switch (bin) {
    case 'turbo':
      return has('run', 'dev', 'start', 'watch');
    case 'pnpm':
      return (
        has('-r', '--recursive', 'recursive', '--parallel') ||
        args.some((a) => /^-[a-z]*r[a-z]*$/.test(a))
      );
    case 'npm':
      return has('--workspaces', '-ws');
    case 'yarn':
      return has('workspaces') && has('foreach', 'run');
    case 'nx':
      return has('run-many', 'affected') || args.some((a) => a.startsWith('affected:'));
    case 'lerna':
      return has('run', 'exec');
    case 'docker':
      return has('compose') && has('up');
    case 'docker-compose':
      return has('up');
    default:
      return aggregate.test(bin);
  }
}

export interface ClassifiedScript {
  script: string;
  confidence: ServiceCandidate['confidence'];
  kind: ServiceCandidate['kind'];
  endpointHints: EndpointHint[];
  isWebServer?: boolean;
}

export interface ClassifyOptions {
  readonly hasBin?: boolean;
  readonly hasServiceDeps?: boolean;
}

function classify(
  script: string,
  source: string,
  scripts: Record<string, unknown>,
  seen: Set<string>,
  options: ClassifyOptions = {},
): ClassifiedScript | undefined {
  if (toolName.test(script) || seen.has(script) || seen.size >= 8) return;
  seen.add(script);
  const segments = commands(source);
  const last = segments.at(-1);
  if (!last || segments.some(isAggregate)) return;
  const [bin = '', sub = '', ...rest] = last;
  if (
    !bin ||
    (bin === 'webpack' && sub !== 'serve') ||
    (bin === 'node' && last.includes('--test')) ||
    (/^(node|tsx|ts-node|bun)$/.test(bin) && toolName.test(sub.split(/[\\/]/).pop() ?? ''))
  )
    return;
  if (
    tools.test(bin) ||
    (toolName.test(sub) &&
      /^(vite|next|nuxt|astro|ng|nest|webpack|react-scripts|vue-cli-service|remix|gatsby|ts-node|tsx)$/.test(
        bin,
      ))
  )
    return;
  if (['npm', 'yarn', 'pnpm', 'bun'].includes(bin)) {
    const target = sub === 'run' || sub === 'run-script' ? rest[0] : sub;
    if (
      target &&
      (toolName.test(target) || /^(install|ci|add|remove|update|publish|pack|link)$/.test(target))
    )
      return;
    const scoped = last.some((arg) =>
      /^(?:-w|--workspace|--filter|-F|--prefix|--dir|-C)(?:=|$)/.test(arg),
    );
    // Scoped package-manager commands (e.g. `pnpm --filter admin-web start`) are workspace
    // delegation proxies to another package that MonoRun discovers directly.
    if (scoped || sub === 'workspace') return;
    if (target && typeof scripts[target] === 'string') {
      const alias = classify(target, scripts[target], scripts, seen, options);
      return alias && { ...alias, script };
    }
    return;
  }
  const command = last.join(' ');
  const web =
    /^(?:vite(?:\s+(?:dev|serve|preview|-|[^ ]+))?|next (?:dev|start)|nuxt(?:i)? (?:dev|start|preview)|astro (?:dev|preview)|ng serve|nx serve|nest start|react-scripts start|vue-cli-service serve|webpack serve|webpack-dev-server|remix (?:dev|vite:dev)|gatsby (?:develop|serve)|http-server|serve|fastify start|storybook dev|expo start|wrangler dev|strapi (?:develop|start)|nodemon .*server)(?:\s|$)/.test(
      command,
    );
  const runtime = /^(?:node|nodemon|tsx|ts-node|ts-node-dev|bun|deno|babel-node)(?:\s|$)/.test(
    command,
  );
  const entry =
    /(?:^|[\s/\\])(?:server|app|main|api|worker|index)(?:\.[cm]?[jt]sx?)?(?:\s|$)/i.test(command);
  const isCliInvocation = /(?:^|[\s/\\])cli(?:\.[cm]?[jt]sx?)?(?:\s|$)/i.test(command);
  if (isCliInvocation && !web) return;
  if (options.hasBin && !web) return;
  if (!web && !(runtime && entry) && !(priority.includes(script) && options.hasServiceDeps)) return;
  if (
    /^(?:echo|printf|exit|true|false|cd|cp|mkdir|rm|git|sleep|cat|touch|sh -c echo)(?:\s|$)/.test(
      command,
    )
  )
    return;
  const port = Number(
    command.match(/(?:^|\s)(?:--port|-p)(?:=|\s+)(\d+)\b/)?.[1] ??
      source.match(/(?:^|\s)PORT=(\d+)\b/)?.[1],
  );
  const endpointHints: EndpointHint[] =
    port > 0 && port <= 65535
      ? [{ port, protocol: last.includes('--https') ? 'https' : 'http' }]
      : [];
  return {
    script,
    confidence: web || (runtime && entry) ? 'high' : 'medium',
    kind:
      web || endpointHints.length || /\bserver\b/.test(command)
        ? 'web'
        : /\bworker\b/.test(command)
          ? 'worker'
          : 'application',
    endpointHints,
    isWebServer: web,
  };
}

export function classifyScript(
  script: string,
  source: string,
  scripts: Record<string, unknown> = {},
  options: ClassifyOptions = {},
) {
  try {
    return classify(script, source, scripts, new Set(), options);
  } catch {
    return undefined;
  }
}

export function selectScript(
  scripts: Record<string, unknown>,
  options: ClassifyOptions = {},
): ClassifiedScript | undefined {
  for (const name of new Set([...priority, ...Object.keys(scripts)])) {
    const source = scripts[name];
    if (typeof source !== 'string') continue;
    const selected = classifyScript(name, source, scripts, options);
    if (selected) return selected;
  }
}
