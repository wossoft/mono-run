import * as vscode from 'vscode';
import type { DebugCapability, ServiceLanguage } from '../core';

interface RequiredExtension {
  readonly id: string;
  readonly fallbackIds?: readonly string[];
  readonly displayName: string;
}

const REQUIRED_EXTENSIONS: Readonly<Record<ServiceLanguage, readonly RequiredExtension[]>> = {
  node: [
    {
      id: 'ms-vscode.js-debug',
      fallbackIds: ['ms-vscode.js-debug-nightly'],
      displayName: 'JavaScript Debugger',
    },
  ],
  java: [
    { id: 'redhat.java', displayName: 'Language Support for Java' },
    { id: 'vscjava.vscode-java-debug', displayName: 'Debugger for Java' },
  ],
  dotnet: [{ id: 'ms-dotnettools.csharp', displayName: 'C#' }],
};

export function checkDebugDependencies(language: ServiceLanguage): DebugCapability {
  const missing: { id: string; displayName: string }[] = [];
  for (const requirement of REQUIRED_EXTENSIONS[language]) {
    const ids = [requirement.id, ...(requirement.fallbackIds ?? [])];
    const installed = ids.some((id) => vscode.extensions.getExtension(id) !== undefined);
    if (!installed) {
      missing.push({ id: requirement.id, displayName: requirement.displayName });
    }
  }
  if (missing.length > 0) {
    const names = missing.map((item) => item.displayName).join(', ');
    return {
      available: false,
      missingExtensions: missing,
      reason: `Missing required VS Code extension(s): ${names}`,
    };
  }
  return { available: true };
}

export async function promptMissingDebugDependencies(
  serviceName: string,
  capability: DebugCapability,
): Promise<'run' | 'cancel'> {
  const missing = capability.missingExtensions ?? [];
  const names = missing.map((item) => item.displayName).join(' / ') || 'the language debugger';
  const choice = await vscode.window.showWarningMessage(
    `Debugging "${serviceName}" requires ${names}.`,
    'View Extension',
    'Run Without Debug',
    'Cancel',
  );
  if (choice === 'View Extension') {
    const first = missing[0];
    if (first) {
      void vscode.commands.executeCommand('workbench.extensions.search', first.id);
    }
    return 'cancel';
  }
  if (choice === 'Run Without Debug') {
    return 'run';
  }
  return 'cancel';
}
