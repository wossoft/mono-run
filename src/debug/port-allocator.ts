import { createServer } from 'node:net';

export async function allocateFreePort(host = '127.0.0.1'): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, host, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((closeError) => {
        if (closeError) {
          reject(closeError);
          return;
        }
        if (port <= 0) {
          reject(new Error('Failed to allocate a free local TCP port.'));
          return;
        }
        resolve(port);
      });
    });
  });
}
