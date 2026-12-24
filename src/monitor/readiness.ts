import type { ServiceInstance } from '../core';

export function advanceReadiness(
  instance: ServiceInstance,
  aliveSince: number | undefined,
  now = Date.now(),
): void {
  if (instance.status !== 'starting' || instance.stopRequested) return;
  if (
    instance.debugStatus === 'attached' ||
    instance.endpoints.some((e) => e.role === 'application') ||
    (instance.definition.kind === 'worker' && aliveSince !== undefined && now - aliveSince >= 2500)
  ) {
    instance.status = 'running';
  }
}
