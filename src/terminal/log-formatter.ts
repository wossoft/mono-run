import { stripVTControlCharacters } from 'node:util';
import type { ServiceInstance } from '../core';

export function formatLogs(instance: ServiceInstance, lines: readonly string[]): string {
  const { name, language, launch } = instance.definition;
  const command = [launch.executable, ...launch.args]
    .map((arg) => (!arg || /[\s"']/.test(arg) ? JSON.stringify(arg) : arg))
    .join(' ');
  return stripVTControlCharacters(
    [
      'Service: ' + name + ' (' + language + ')',
      'Status: ' + instance.status + ' (' + instance.mode + ')',
      'Command: ' + command,
      'Recent logs:',
      ...lines,
    ].join('\n'),
  ).replace(/\r/g, '');
}
