import path from 'node:path';
import { normalizePosixPath } from '../../core';
import { ancestors, readText } from '../manifest-index';
import type { JavaModule } from './java-detector';

function stripComments(source: string) {
  return source.replace(/"[^"\n]*"|'[^'\n]*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (part) =>
    part.startsWith('/') ? ' ' : part,
  );
}

export async function parseGradle(file: string): Promise<JavaModule | undefined> {
  const code = stripComments((await readText(file)) ?? '');
  const plugins = new Set<string>();
  for (const match of code.matchAll(
    /\b(?:id\s*\(?|apply\s*(?:\(\s*)?plugin\s*[:=])\s*["']([^"']+)["']([^\n;}]*)/g,
  )) {
    if (!/\bapply\s*(?:\(\s*)?false\b/.test(match[2]!)) plugins.add(match[1]!);
  }
  const task = (name: string) =>
    new RegExp(
      String.raw`\b(?:task\s+${name}\b|(?:register|create|named|task)(?:<\w+>)?\s*\(?\s*["']${name}["']|(?:tasks\.)?${name}\s*\{)`,
    ).test(code);
  if (plugins.has('org.springframework.boot') || task('bootRun'))
    return { task: 'bootRun', web: true };
  if (plugins.has('io.quarkus') || task('quarkusDev')) return { task: 'quarkusDev', web: true };
  if (
    plugins.has('application') ||
    /\bplugins\s*\{[^}]*\bapplication\s*(?:[;\n}]|$)/.test(code) ||
    task('run')
  ) {
    return {
      task: 'run',
      mainClass: code.match(/\bmainClass(?:Name)?\s*(?:=|\.set\()\s*["']([\w.$]+)["']/)?.[1],
    };
  }
}

interface GradleSettings {
  name?: string;
  projects: ReadonlyMap<string, string>;
}

async function readSettings(file: string): Promise<GradleSettings> {
  const base = path.dirname(file);
  const code = stripComments((await readText(file)) ?? '');
  const projects = new Map<string, string>();
  for (const include of code.matchAll(/\binclude\s*(?:\(([^)]*)\)|([^\n;]+))/g)) {
    for (const item of (include[1] ?? include[2] ?? '').matchAll(/['"]:?(.*?)['"]/g)) {
      const name = item[1]!;
      if (name && !name.includes('$'))
        projects.set(path.resolve(base, ...name.split(':')), ':' + name);
    }
  }
  // Gradle permits the logical task path to differ from the directory layout.
  for (const mapping of code.matchAll(
    /project\(\s*['"]:?(.*?)['"]\s*\)\.projectDir\s*=\s*(?:new\s+)?[Ff]ile\(\s*(?:rootDir\s*,\s*)?['"]([^'"]+)['"]/g,
  )) {
    const name = mapping[1]!;
    projects.delete(path.resolve(base, ...name.split(':')));
    projects.set(path.resolve(base, mapping[2]!), ':' + name);
  }
  return { name: code.match(/\brootProject\.name\s*=\s*['"]([^'"]+)['"]/)?.[1], projects };
}

export class GradleProjects {
  private readonly cache = new Map<string, GradleSettings>();
  constructor(
    private readonly root: string,
    private readonly files: ReadonlySet<string>,
  ) {}

  async resolve(dir: string): Promise<{ buildRoot: string; name?: string; modulePath?: string }> {
    for (const base of ancestors(dir, this.root)) {
      const file = ['settings.gradle', 'settings.gradle.kts']
        .map((name) => path.join(base, name))
        .find((file) => this.files.has(file));
      if (!file) continue;
      let settings = this.cache.get(file);
      if (!settings) {
        settings = await readSettings(file);
        this.cache.set(file, settings);
      }
      if (base === dir) return { buildRoot: base, name: settings.name };
      const modulePath = settings.projects.get(dir);
      if (modulePath) return { buildRoot: base, modulePath };
      if (!settings.projects.size)
        return {
          buildRoot: base,
          modulePath: ':' + normalizePosixPath(path.relative(base, dir)).replaceAll('/', ':'),
        };
      break;
    }
    return { buildRoot: dir };
  }
}
