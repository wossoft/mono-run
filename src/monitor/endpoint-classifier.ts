import type {
  EndpointProtocol,
  ListeningEndpoint,
  ProcessIdentity,
  ServiceInstance,
} from '../core';
import { isInfrastructure } from './process-ownership';

function inferProtocol(instance: ServiceInstance, endpoint: ListeningEndpoint): EndpointProtocol {
  if (endpoint.protocol !== 'unknown') return endpoint.protocol;
  if (endpoint.port === 443) return 'https';
  if (endpoint.port === 80 || instance.definition.kind === 'web') return 'http';
  return 'unknown';
}

export function classifyEndpoints(
  instance: ServiceInstance,
  processes: readonly ProcessIdentity[],
  listeners: readonly ListeningEndpoint[],
): ListeningEndpoint[] {
  const owned = new Map(processes.map((p) => [p.pid, p]));
  const result: ListeningEndpoint[] = [];
  for (const endpoint of listeners) {
    const process = owned.get(endpoint.pid);
    if (!process) continue;
    const hint = instance.definition.endpointHints.find((h) => h.port === endpoint.port);
    if (instance.debugPorts.has(endpoint.port) || endpoint.role === 'debug') {
      result.push({ ...endpoint, role: 'debug', protocol: 'tcp' });
    } else if (!hint && (isInfrastructure(process) || endpoint.role === 'infrastructure')) {
      result.push({ ...endpoint, role: 'infrastructure', protocol: 'tcp' });
    } else {
      result.push({
        ...endpoint,
        role: 'application',
        protocol: hint?.protocol ?? inferProtocol(instance, endpoint),
      });
    }
  }
  return result;
}
