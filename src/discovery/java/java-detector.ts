import path from 'node:path';
import type { CancellationToken } from 'vscode';
import { buildRelativeServiceId, normalizePosixPath } from '../../core';
import type {
  ServiceCandidate,
  ServiceDetector,
  DiscoveryContext,
  RuntimeDescriptor,
} from '../../core';
import { ancestors, isFile, projectFiles } from '../manifest-index';
import { parseMaven } from './maven-parser';
import { GradleProjects, parseGradle } from './gradle-parser';

export interface JavaModule {
  name?: string;
  task: string;
  web?: boolean;
  mainClass?: string;
}

type JavaRuntime = Extract<RuntimeDescriptor, { language: 'java' }>;

export function javaArgs(runtime: JavaRuntime): string[] {
  const { task, modulePath, buildTool, mainClass } = runtime;
  const args = buildTool === 'maven' && modulePath ? ['-f', path.join(modulePath, 'pom.xml')] : [];
  args.push(task);
  if (task === 'quarkus:dev' || task.endsWith('quarkusDev')) args.push('-Ddebug=false');
  if (task === 'exec:java' && mainClass) args.push('-Dexec.mainClass=' + mainClass);
  return args;
}

async function findWrapper(dir: string, root: string, maven: boolean) {
  const name =
    process.platform === 'win32'
      ? maven
        ? 'mvnw.cmd'
        : 'gradlew.bat'
      : maven
        ? 'mvnw'
        : 'gradlew';
  for (const base of ancestors(dir, root)) {
    if (await isFile(path.join(base, name))) return { base, name };
  }
}

export class JavaDetector implements ServiceDetector {
  readonly language = 'java';
  async detect(context: DiscoveryContext, token: CancellationToken) {
    const root = context.workspaceFolder.uri.fsPath;
    const files = new Set(projectFiles(context, this.language));
    const results: ServiceCandidate[] = [];
    const projects = new GradleProjects(root, files);
    for (const file of files) {
      if (token.isCancellationRequested) break;
      const name = path.basename(file);
      const projectDir = path.dirname(file);
      if (
        name.startsWith('settings.') ||
        (name === 'build.gradle.kts' && files.has(path.join(projectDir, 'build.gradle')))
      )
        continue;
      const maven = name === 'pom.xml';
      const info = maven
        ? await parseMaven(file, token).catch(() => undefined)
        : await parseGradle(file);
      if (!info || token.isCancellationRequested) continue;
      const wrapper = await findWrapper(projectDir, root, maven);
      const gradle = maven ? undefined : await projects.resolve(projectDir);
      const buildRoot = gradle?.buildRoot ?? wrapper?.base ?? projectDir;
      const modulePath = maven
        ? normalizePosixPath(path.relative(buildRoot, projectDir)) || undefined
        : gradle?.modulePath;
      const task = gradle?.modulePath ? gradle.modulePath + ':' + info.task : info.task;
      const runtime: JavaRuntime = {
        language: this.language,
        buildTool: maven ? 'maven' : 'gradle',
        buildRoot,
        modulePath,
        task,
        mainClass: info.mainClass,
      };
      const executable = wrapper
        ? wrapper.base === buildRoot
          ? './' + wrapper.name
          : path.join(wrapper.base, wrapper.name)
        : maven
          ? 'mvn'
          : 'gradle';
      const relativeManifestPath = normalizePosixPath(path.relative(root, file));
      results.push({
        relativeId: buildRelativeServiceId(this.language, relativeManifestPath),
        relativeManifestPath,
        name: info.name ?? gradle?.name ?? path.basename(projectDir),
        language: this.language,
        kind: info.web ? 'web' : 'application',
        projectDir,
        runnable: true,
        launch: { executable, cwd: buildRoot, args: javaArgs(runtime) },
        runtime,
        endpointHints: [],
        confidence: info.web ? 'high' : 'medium',
        diagnostics: [],
      });
    }
    return results;
  }
}
