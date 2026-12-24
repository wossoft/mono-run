export type EndpointProtocol = 'http' | 'https' | 'tcp' | 'unknown';

export type EndpointRole = 'application' | 'debug' | 'infrastructure';

export interface ListeningEndpoint {
  readonly pid: number;
  readonly host: string;
  readonly port: number;
  readonly protocol: EndpointProtocol;
  readonly role: EndpointRole;
}
