import { spawn } from 'node:child_process';
import { request as httpRequest, Agent } from 'node:http';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

import { createKori, type Logger } from '@korix/kori';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { serve, type NodeServer } from '../src/index.js';

const quiet = (): Logger => {
  const l: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => l };
  return l;
};

const open: NodeServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.close()));
});
async function start(app: Parameters<typeof serve>[0], options: Parameters<typeof serve>[1] = {}) {
  const s = await serve(app, { port: 0, hostname: '127.0.0.1', signals: false, ...options });
  open.push(s);
  return s;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

/** A raw node:http GET (keep-alive when an agent is given), body as text. */
function get(port: number, path: string, agent?: Agent, method = 'GET') {
  return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const r = httpRequest({ host: '127.0.0.1', port, path, agent, method }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    r.on('error', reject);
    r.end();
  });
}

describe('serve()', () => {
  test('listens on a random port, serves fetch, reports onListen', async () => {
    const app = createKori({ logger: quiet }).post('/echo', async (ctx) => ctx.res.text(await ctx.req.raw().text()));
    app.get('/hi', (ctx) => ctx.res.json({ hi: 1 }));
    let listened: unknown;
    const s = await start(app, { onListen: (info) => (listened = info) });
    expect(s.port).toBeGreaterThan(0);
    expect(s.hostname).toBe('127.0.0.1');
    expect(listened).toEqual({ port: s.port, hostname: '127.0.0.1' });
    const base = `http://127.0.0.1:${s.port}`;
    expect(await (await fetch(`${base}/hi`)).json()).toEqual({ hi: 1 });
    const echo = await fetch(`${base}/echo`, { method: 'POST', body: 'x'.repeat(100_000) });
    expect((await echo.text()).length).toBe(100_000);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    const head = await get(s.port, '/hi', undefined, 'HEAD');
    expect(head.status).toBe(200);
    expect(head.body).toBe('');
  });

  test('a handler returning a global Response (Response.json) works: the globals are not replaced', async () => {
    const app = createKori({ logger: quiet }).get('/g', () => Response.json({ g: 1 }));
    const s = await start(app);
    const res = await fetch(`http://127.0.0.1:${s.port}/g`);
    expect([res.status, await res.json()]).toEqual([200, { g: 1 }]);
  });

  test('streams a response body', async () => {
    const release = deferred();
    const app = createKori({ logger: quiet }).get('/stream', () => {
      const body = new ReadableStream<Uint8Array>({
        async start(c) {
          c.enqueue(new TextEncoder().encode('first,'));
          await release.promise;
          c.enqueue(new TextEncoder().encode('second'));
          c.close();
        },
      });
      return new Response(body);
    });
    const s = await start(app);
    const res = await fetch(`http://127.0.0.1:${s.port}/stream`);
    if (!res.body) {
      throw new Error('no body');
    }
    const reader = res.body.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first,');
    release.resolve();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('second');
  });

  test('close() lets an in-flight request finish, ends keep-alive connections, then closes the app', async () => {
    const order: string[] = [];
    const entered = deferred();
    const release = deferred();
    const app = createKori({ logger: quiet }).onStart((ctx) => {
      ctx.defer(() => void order.push('app closed'));
    });
    app.get('/slow', async (ctx) => {
      entered.resolve();
      await release.promise;
      order.push('handler done');
      return ctx.res.text('slow');
    });
    app.get('/fast', (ctx) => ctx.res.text('fast'));
    const s = await serve(app, { port: 0, signals: false });
    const agent = new Agent({ keepAlive: true });
    // an idle keep-alive connection and a busy one
    expect((await get(s.port, '/fast', agent)).body).toBe('fast');
    const slow = get(s.port, '/slow', agent);
    await entered.promise;
    let closed = false;
    const closing = s.close().then(() => (closed = true));
    await new Promise((r) => setTimeout(r, 50));
    expect(closed).toBe(false);
    // no new connections
    await expect(get(s.port, '/fast')).rejects.toThrow(/ECONNREFUSED/);
    release.resolve();
    const res = await slow;
    expect(res.body).toBe('slow');
    expect(res.headers.connection).toBe('close');
    const t0 = Date.now();
    await closing;
    // not held open until the keep-alive timeout
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(order).toEqual(['handler done', 'app closed']);
    expect(s.close()).toBe(s.close());
    agent.destroy();
  });

  test('signals run close() once and are removed after close', async () => {
    const before = process.listenerCount('SIGUSR2');
    let closes = 0;
    const app = createKori({ logger: quiet }).onStart((ctx) => {
      ctx.defer(() => void closes++);
    });
    app.get('/', (ctx) => ctx.res.text('ok'));
    const s = await serve(app, { port: 0, signals: ['SIGUSR2'] });
    expect(process.listenerCount('SIGUSR2')).toBe(before + 1);
    process.emit('SIGUSR2');
    await s.close();
    expect(closes).toBe(1);
    expect(process.listenerCount('SIGUSR2')).toBe(before);
  });

  test('a close that fails after a signal is logged and sets process.exitCode (no unhandled rejection)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const previous = process.exitCode;
    const app = createKori({ logger: quiet }).onStart((ctx) => {
      ctx.defer(() => {
        throw new Error('closer failed');
      });
    });
    app.get('/', (ctx) => ctx.res.text('ok'));
    const s = await serve(app, { port: 0, signals: ['SIGUSR2'] });
    process.emit('SIGUSR2');
    await s.close().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 10));
    try {
      expect(process.exitCode).toBe(1);
      expect(errors).toHaveBeenCalledWith('[nodejs-server] close after signal failed', expect.anything());
    } finally {
      process.exitCode = previous;
      errors.mockRestore();
    }
  });

  test('a ready() that rejects makes serve() reject before listening', async () => {
    const error = new Error('boom');
    const app = { ready: () => Promise.reject(error) };
    await expect(serve(app, { port: 0, signals: ['SIGUSR2'] })).rejects.toBe(error);
    expect(process.listenerCount('SIGUSR2')).toBe(0);
  });

  test('a listen error rejects and closes the app', async () => {
    const taken = createServer();
    await new Promise<void>((r) => taken.listen(0, '127.0.0.1', r));
    const port = (taken.address() as { port: number }).port;
    let appClosed = false;
    const app = createKori({ logger: quiet }).onStart((ctx) => {
      ctx.defer(() => void (appClosed = true));
    });
    app.get('/', (ctx) => ctx.res.text('ok'));
    await expect(serve(app, { port, hostname: '127.0.0.1', signals: false })).rejects.toThrow(/EADDRINUSE/);
    expect(appClosed).toBe(true);
    await new Promise((r) => taken.close(r));
  });

  // Node 22.6+ needs a flag to run .ts on older 22.x; Node 26 strips types by default and rejects the old flags.
  const stripTypes = process.allowedNodeEnvironmentFlags.has('--experimental-strip-types')
    ? ['--experimental-strip-types']
    : [];

  test('SIGTERM in a child process: the in-flight request finishes, the app closes, the process exits 0', async () => {
    const fixture = fileURLToPath(new URL('./fixtures/server.ts', import.meta.url));
    const hooks = fileURLToPath(new URL('./fixtures/ts-hooks.ts', import.meta.url));
    const child = spawn(
      process.execPath,
      ['--conditions=development', ...stripTypes, '--no-warnings', '--import', hooks, fixture],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    let err = '';
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
    const port = await new Promise<number>((resolve, reject) => {
      child.stdout.on('data', (c: Buffer) => {
        out += c.toString();
        const m = /listening (\d+)/.exec(out);
        if (m) {
          resolve(Number(m[1]));
        }
      });
      void exited.then(() => reject(new Error(`child exited early: ${err}`)));
    });
    const slow = get(port, '/slow');
    await new Promise<void>((resolve) => {
      const check = () => (out.includes('slow started') ? resolve() : setTimeout(check, 10));
      check();
    });
    child.kill('SIGTERM');
    expect((await slow).body).toBe('slow done');
    expect(await exited).toBe(0);
    expect(out).toMatch(/slow started\n.*app closed\n/s);
  }, 20_000);
});
