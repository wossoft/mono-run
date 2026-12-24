import path from 'node:path';
import { lstat } from 'node:fs/promises';
import type { EndpointHint } from '../../core';
import { readJsonc } from '../manifest-index';

interface Profile {
  commandName?: string;
  applicationUrl?: string;
  environmentVariables?: Record<string, string>;
}

export function parseApplicationUrl(value: unknown): EndpointHint[] {
  const hints: EndpointHint[] = [];
  if (typeof value !== 'string') return hints;
  for (const raw of value.split(';')) {
    try {
      const url = new URL(raw.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      const protocol = url.protocol === 'http:' ? 'http' : 'https';
      const port = Number(url.port || (protocol === 'http' ? 80 : 443));
      if (port > 0) hints.push({ host: url.hostname, port, protocol });
    } catch {
      /* Other URLs in this profile may still be usable. */
    }
  }
  return hints;
}

export async function readLaunchSettings(dir: string, preferred?: string) {
  const properties = path.join(dir, 'Properties');
  const settings = (await lstat(properties).catch(() => undefined))?.isDirectory()
    ? await readJsonc(path.join(properties, 'launchSettings.json'))
    : undefined;
  const profiles = (settings?.profiles ?? {}) as Record<string, Profile>;
  const entries = Object.entries(profiles).filter(([, p]) => p?.commandName === 'Project');
  const selected =
    preferred !== undefined
      ? entries.find(([name]) => name === preferred)
      : (entries.find(([, p]) =>
          [
            p.environmentVariables?.ASPNETCORE_ENVIRONMENT,
            p.environmentVariables?.DOTNET_ENVIRONMENT,
          ].some((v) => typeof v === 'string' && v.toLowerCase() === 'development'),
        ) ?? entries[0]);
  return {
    launchProfile: preferred ?? selected?.[0],
    endpointHints: parseApplicationUrl(selected?.[1].applicationUrl),
  };
}
