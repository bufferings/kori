import { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';

import { createAdaptorServer } from '@hono/node-server';
import { type KoriServer } from '@korix/kori';

export type ServeOptions = {
  /** Default 3000; 0 picks a free port. */
  port?: number;
  hostname?: string;
  /** Signals that run close() once. Default ['SIGINT', 'SIGTERM']; false installs none. */
  signals?: readonly string[] | false;
  onListen?(info: { port: number; hostname: string }): void;
};

export type NodeServer = {
  port: number;
  hostname: string;
  /** Stops accepting connections, lets in-flight requests finish, then closes the app. Idempotent. */
  close(): Promise<void>;
};

/** Serves `app.ready()`'s fetch over node:http (via @hono/node-server). Resolves once listening. */
export async function serve(app: { ready(): Promise<KoriServer> }, options: ServeOptions = {}): Promise<NodeServer> {
  const kori = await app.ready();
  // only the Request goes to fetch: the adapter's second argument is its own bindings, not fetch's options
  const fetch = (request: Request): Promise<Response> => kori.fetch(request);
  // overrideGlobalObjects: false keeps the global Response/Request intact; @hono/node-server would otherwise replace them,
  // so a `Response.json()` made by app code would fail the core's `instanceof Response` check (every such request a 500).
  const server = createAdaptorServer({ fetch, hostname: options.hostname, overrideGlobalObjects: false }) as Server;
  // close() ends idle keep-alive connections; a busy one is ended once its response is done
  const busy = new Set<ServerResponse>();
  let closing = false;
  const release = (): void => void (closing && server.closeIdleConnections());
  server.on('request', (_req: IncomingMessage, res: ServerResponse) => {
    busy.add(res);
    res.shouldKeepAlive &&= !closing;
    res.once('close', () => {
      busy.delete(res);
      release();
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(options.port ?? 3000, options.hostname, () => {
        server.off('error', reject);
        // later server errors (e.g. a socket error) are logged, not thrown
        // eslint-disable-next-line no-console -- no app logger at this level; stderr is the right place
        server.on('error', (error) => console.error('[nodejs-server] server error', error));
        resolve();
      });
    });
  } catch (error) {
    await kori.close().catch(() => undefined); // the listen error is the one to report
    throw error;
  }
  const address = server.address() as AddressInfo;
  const info = { port: address.port, hostname: options.hostname ?? address.address };

  const signals = options.signals === false ? [] : (options.signals ?? ['SIGINT', 'SIGTERM']);
  // A failing close after a signal is logged and sets the exit code; it is never an unhandled rejection.
  const onSignal = (): void =>
    void close().catch((error: unknown) => {
      // eslint-disable-next-line no-console -- no app logger at this level; stderr is the right place
      console.error('[nodejs-server] close after signal failed', error);
      process.exitCode = 1;
    });
  let closed: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closed ??= (async () => {
      closing = true;
      for (const res of busy) {
        res.shouldKeepAlive &&= res.headersSent;
      }
      for (const signal of signals) {
        process.off(signal, onSignal);
      }
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      });
      await kori.close();
    })());
  for (const signal of signals) {
    process.once(signal, onSignal);
  }
  options.onListen?.(info);
  return { ...info, close };
}
