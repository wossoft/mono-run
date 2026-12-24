import path from 'node:path';
import { lstat, readdir } from 'node:fs/promises';
import { XMLParser } from 'fast-xml-parser';
import type { CancellationToken } from 'vscode';
import { readText } from '../manifest-index';
import type { JavaModule } from './java-detector';

const parser = new XMLParser({
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: false,
  isArray: (_name, key) => key === 'project.build.plugins.plugin',
});

async function findMain(dir: string, token: CancellationToken) {
  let budget = 128;
  async function visit(
    folder: string,
    depth: number,
  ): Promise<{ mainClass: string; spring: boolean } | undefined> {
    if (depth > 12 || token.isCancellationRequested || budget-- <= 0) return;
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (token.isCancellationRequested || budget <= 0) return;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        const found = await visit(file, depth + 1);
        if (found) return found;
      } else if (entry.isFile() && entry.name.endsWith('.java')) {
        budget--;
        const text = await readText(file, 256 * 1024);
        if (!text) continue;
        const code = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
        const spring =
          /@(?:org\.springframework\.boot\.autoconfigure\.)?SpringBootApplication\b/.test(code);
        if (
          !spring &&
          !/\b(?:public\s+static|static\s+public)\s+void\s+main\s*\(\s*(?:final\s+)?(?:java\.lang\.)?String\s*(?:\[\s*\]|\.\.\.)/.test(
            code,
          )
        )
          continue;
        const pkg = code.match(/\bpackage\s+([\w.]+)\s*;/)?.[1];
        return { mainClass: [pkg, path.basename(file, '.java')].filter(Boolean).join('.'), spring };
      }
    }
  }
  for (const segment of ['src', 'main', 'java']) {
    dir = path.join(dir, segment);
    if (!(await lstat(dir).catch(() => undefined))?.isDirectory()) return;
  }
  return visit(dir, 0);
}

export async function parseMaven(
  file: string,
  token: CancellationToken,
): Promise<JavaModule | undefined> {
  const xml = await readText(file);
  if (!xml) return;
  const project = parser.parse(xml)?.project;
  if (!project || project.packaging === 'pom') return;
  const plugins = new Set(
    (project.build?.plugins?.plugin ?? []).map((p: { artifactId?: string }) => p?.artifactId),
  );
  const name = typeof project.artifactId === 'string' ? project.artifactId : undefined;
  if (plugins.has('spring-boot-maven-plugin')) return { name, task: 'spring-boot:run', web: true };
  if (plugins.has('quarkus-maven-plugin')) return { name, task: 'quarkus:dev', web: true };
  if (plugins.has('micronaut-maven-plugin')) return { name, task: 'mn:run', web: true };
  const main = await findMain(path.dirname(file), token);
  if (main)
    return {
      name,
      task: main.spring ? 'spring-boot:run' : 'exec:java',
      mainClass: main.mainClass,
      web: main.spring,
    };
}
