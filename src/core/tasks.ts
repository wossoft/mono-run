import path from 'node:path';
import type { ServiceDefinition, ServiceTask } from './service';

const MAVEN_LIFECYCLE_COMMANDS = [
  'clean',
  'validate',
  'compile',
  'test',
  'package',
  'verify',
  'install',
] as const;

const DOTNET_COMMANDS = ['clean', 'restore', 'build', 'test', 'publish'] as const;

function resolveMavenExecutable(service: ServiceDefinition): string {
  const base = path.basename(service.launch.executable).replace(/\.(cmd|bat|exe)$/i, '');
  if (base === 'mvn' || base === 'mvnw') {
    return service.launch.executable;
  }
  return 'mvn';
}

function buildMavenTasks(service: ServiceDefinition): readonly ServiceTask[] {
  if (service.runtime.language !== 'java' || service.runtime.buildTool !== 'maven') {
    return [];
  }
  const executable = resolveMavenExecutable(service);
  const { buildRoot, modulePath } = service.runtime;
  const cwd = service.launch.cwd;

  let pomArgs: string[] = [];
  if (cwd === buildRoot) {
    if (modulePath) {
      pomArgs = ['-f', path.join(modulePath, 'pom.xml')];
    }
  } else if (service.relativeManifestPath) {
    pomArgs = ['-f', path.join(service.projectDir, 'pom.xml')];
  }

  return MAVEN_LIFECYCLE_COMMANDS.map((goal) => ({
    id: `maven:${goal}`,
    name: goal,
    description: `mvn ${goal}`,
    command: {
      executable,
      args: [...pomArgs, goal],
      cwd,
      env: service.launch.env,
    },
  }));
}

function buildDotnetTasks(service: ServiceDefinition): readonly ServiceTask[] {
  if (service.runtime.language !== 'dotnet') {
    return [];
  }
  const { projectFile, framework } = service.runtime;
  return DOTNET_COMMANDS.map((commandName) => {
    const args: string[] = [commandName];
    if (projectFile) {
      args.push(projectFile);
    }
    if (framework && commandName !== 'restore') {
      args.push('-f', framework);
    }
    return {
      id: `dotnet:${commandName}`,
      name: commandName,
      description: `dotnet ${commandName}`,
      command: {
        executable: 'dotnet',
        args,
        cwd: service.launch.cwd,
        env: service.launch.env,
      },
    };
  });
}

function buildNodeTasks(service: ServiceDefinition): readonly ServiceTask[] {
  if (service.runtime.language !== 'node' || !service.runtime.scripts) {
    return [];
  }
  const { packageManager, scripts } = service.runtime;
  return Object.entries(scripts).map(([scriptName, scriptCommand]) => ({
    id: `node:${scriptName}`,
    name: scriptName,
    description: scriptCommand,
    command: {
      executable: packageManager,
      args: ['run', scriptName],
      cwd: service.projectDir,
      env: service.launch.env,
    },
  }));
}

export function getServiceTasks(service: ServiceDefinition): readonly ServiceTask[] {
  switch (service.runtime.language) {
    case 'node':
      return buildNodeTasks(service);
    case 'java':
      return buildMavenTasks(service);
    case 'dotnet':
      return buildDotnetTasks(service);
  }
}
