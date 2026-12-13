import { describe, expect, test } from 'vitest';

import { type Ctx, createKori, KoriError } from '../src/index.js';

import { memoryLogger, quiet, req } from './test-utils.js';

describe('ready()', () => {
  test('returns fetch, close and routes', async () => {
    const app = createKori({ logger: quiet() });
    app.get('/a', (ctx) => ctx.res.text('a'));
    const server = await app.ready();
    expect(Object.keys(server).sort()).toEqual(['close', 'fetch', 'routes']);
    expect(await (await server.fetch(req('/a'))).text()).toBe('a');
  });

  test('called twice, or on another value of the same app, returns the same promise', async () => {
    let starts = 0;
    const app = createKori({ logger: quiet() }).onStart(() => {
      starts++;
    });
    const group = app.prefix('/g');
    group.get('/x', (ctx) => ctx.res.text('x'));
    app.get('/y', (ctx) => ctx.res.text('y'));
    const p1 = app.ready();
    const p2 = app.ready();
    const p3 = group.ready();
    expect(p2).toBe(p1);
    expect(p3).toBe(p1);
    const server = await p3;
    expect(starts).toBe(1);
    expect(await (await server.fetch(req('/g/x'))).text()).toBe('x');
    expect(await (await server.fetch(req('/y'))).text()).toBe('y');
  });

  test('a dropped app.onRequest(x) makes ready() reject with KoriError', async () => {
    const app = createKori({ logger: quiet() });
    const step = function requireUser(_ctx: Ctx<object, object>) {};
    // oxlint-disable-next-line korix/no-discarded-value -- the dropped value is what this test is about
    app.onRequest(step);
    app.get('/a', (ctx) => ctx.res.text('a'));
    const err: unknown = await app.ready().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KoriError);
    expect((err as Error).message).toMatch(/attached to no route/);
    expect((err as Error).message).toMatch(/onRequest\(requireUser\) at .*ready\.test\.ts:\d+:\d+/);
    // the same rejected promise on a second call
    await expect(app.ready()).rejects.toBe(err);
  });

  test('a dropped applyPlugin and onStart are reported too; unattached: warn only logs', async () => {
    const { lines, factory } = memoryLogger();
    const app = createKori({ logger: factory, unattached: 'warn' });
    // oxlint-disable-next-line korix/no-discarded-value -- the dropped value is what this test is about
    app.onStart(() => {});
    app.get('/a', (ctx) => ctx.res.text('a'));
    const server = await app.ready();
    expect(lines.find((l) => l.level === 'warn')?.msg).toMatch(/onStart\(<anonymous .*>\)/);
    expect((await server.fetch(req('/a'))).status).toBe(200);
  });

  test('the chain is sealed after ready()', async () => {
    const app = createKori({ logger: quiet() });
    app.get('/a', (ctx) => ctx.res.text('a'));
    await app.ready();
    expect(() => app.get('/b', (ctx) => ctx.res.text('b'))).toThrow(KoriError);
    expect(() => app.onRequest(() => {})).toThrow(/sealed/);
  });

  test('onStart: env per position, defers run on close LIFO, fetch after close is 503', async () => {
    const log: string[] = [];
    const app = createKori({ logger: quiet() })
      .onStart((ctx) => {
        ctx.defer(() => void log.push('close db'));
        return ctx.withEnv({ db: 'db' });
      })
      .onStart((ctx) => {
        ctx.defer(() => void log.push('close cache'));
        return ctx.withEnv({ cache: `${ctx.env.db}+cache` });
      });
    app.get('/e', (ctx) => ctx.res.json(ctx.env));
    const server = await app.ready();
    expect(await (await server.fetch(req('/e'))).json()).toEqual({ db: 'db', cache: 'db+cache' });
    const closing = server.close();
    expect(server.close()).toBe(closing);
    await closing;
    expect(log).toEqual(['close cache', 'close db']);
    expect((await server.fetch(req('/e'))).status).toBe(503);
  });

  test('onStart on an unused value does not run', async () => {
    let ran = false;
    const app = createKori({ logger: quiet(), unattached: 'warn' });
    // oxlint-disable-next-line korix/no-discarded-value -- the dropped value is what this test is about
    app.onStart(() => {
      ran = true;
    });
    app.get('/a', (ctx) => ctx.res.text('a'));
    await app.ready();
    expect(ran).toBe(false);
  });

  test('a failing onStart closes what already opened and rejects', async () => {
    const log: string[] = [];
    const app = createKori({ logger: quiet() })
      .onStart((ctx) => {
        ctx.defer(() => void log.push('closed first'));
      })
      .onStart(() => {
        throw new Error('no db');
      });
    app.get('/a', (ctx) => ctx.res.text('a'));
    await expect(app.ready()).rejects.toThrow('no db');
    expect(log).toEqual(['closed first']);
  });

  test('close() runs every callback and throws an AggregateError for the failures', async () => {
    const log: string[] = [];
    const app = createKori({ logger: quiet() }).onStart((ctx) => {
      ctx.defer(() => void log.push('a'));
      ctx.defer(() => {
        throw new Error('b');
      });
    });
    app.get('/a', (ctx) => ctx.res.text('a'));
    const server = await app.ready();
    await expect(server.close()).rejects.toBeInstanceOf(AggregateError);
    expect(log).toEqual(['a']);
  });

  test('close() waits for in-flight requests', async () => {
    const log: string[] = [];
    const app = createKori({ logger: quiet() });
    app.get('/slow', async (ctx) => {
      await new Promise((r) => setTimeout(r, 30));
      log.push('handled');
      return ctx.res.text('ok');
    });
    const server = await app.ready();
    const pending = server.fetch(req('/slow'));
    await server.close();
    log.push('closed');
    expect((await pending).status).toBe(200);
    expect(log).toEqual(['handled', 'closed']);
  });

  test('routes() lists steps, schemas, request hooks and where', async () => {
    const app = createKori({ logger: quiet() });
    const authed = app.onRequest(function auth(ctx) {
      return ctx.withReq({ user: 'u' });
    });
    authed.get('/me', (ctx) => ctx.res.json({ user: ctx.req.user }));
    const server = await app.ready();
    const [route] = server.routes();
    expect(route?.steps).toEqual(['onRequest(auth)']);
    expect(route?.requestHooks.map((f) => f.name)).toEqual(['auth']);
    expect(route?.where).toMatch(/ready\.test\.ts:\d+:\d+/);
    expect(route?.meta).toEqual({});
  });

  test('routes() carries the route definition meta unchanged', async () => {
    const app = createKori({ logger: quiet() });
    const meta = { openapi: { summary: 'Who am I' }, owner: 'team-a' };
    app.get('/me', { meta, handler: (ctx) => ctx.res.json({}) });
    const server = await app.ready();
    expect(server.routes()[0]?.meta).toBe(meta);
  });

  test('wrapRequest wraps each request; waitUntil gets the after-response work', async () => {
    const seen: string[] = [];
    const app = createKori({
      logger: quiet(),
      wrapRequest: async (request, run) => {
        seen.push(new URL(request.url).pathname);
        return run();
      },
    });
    app.get('/w', (ctx) => {
      ctx.defer(() => void seen.push('deferred'));
      return ctx.res.text('w');
    });
    const server = await app.ready();
    const waits: Promise<unknown>[] = [];
    await server.fetch(req('/w'), { waitUntil: (p) => void waits.push(p) });
    await Promise.all(waits);
    expect(seen).toEqual(['/w', 'deferred']);
  });
});
