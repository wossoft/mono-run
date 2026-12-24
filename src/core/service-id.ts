import { createHash } from 'node:crypto';
import type { RelativeServiceId, ServiceId, ServiceLanguage } from './service';

export function normalizePosixPath(relativePath: string): string {
  return relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function buildWorkspaceFolderKey(canonicalFolderUri: string): string {
  return createHash('sha256').update(canonicalFolderUri).digest('hex').slice(0, 20);
}

export function buildRelativeServiceId(
  language: ServiceLanguage,
  relativeManifestPath: string,
  qualifier?: string,
): RelativeServiceId {
  const normalized = normalizePosixPath(relativeManifestPath);
  const base = `${language}:${normalized}`;
  return qualifier ? `${base}#${qualifier}` : base;
}

export function buildServiceId(
  canonicalFolderUri: string,
  relativeId: RelativeServiceId,
): ServiceId {
  const folderKey = buildWorkspaceFolderKey(canonicalFolderUri);
  return `${folderKey}/${relativeId}`;
}
