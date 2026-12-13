import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import {
  type Ctx,
  createKori,
  defineKoriPlugin,
  KoriError,
  type Logger,
  type LoggerFactory,
  requireOneOf,
  withResponses,
  type WrapRequest,
} from '../src/index.js';

import { memoryLogger, quiet, req, testValidator } from './test-utils.js';

type Equal<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;

/** A logger factory that records each line with the fields its logger was made with. */
function fieldLogger() {
  const lines: { fields: object; level: string; msg: string; data?: object }[] = [];
  const factory: LoggerFactory = (fields) => {
    const at =
      (level: string) =>
      (msg: string, data?: object): void =>
        void lines.push({ fields, level, msg, ...(data && { data }) });
    const logger: Logger = {
      debug: at('debug'),
      info: at('info'),
      warn: at('warn'),
      error: at('error'),
      child: (f) => factory({ ...fields, ...f }),
    };
    return logger;
  };
  return { lines, factory };
}

describe('options routes', () => {
  test('app.options registers an OPTIONS route, with a handler or a spec', async () => {
    const app = createKori({ logger: quiet(), validator: testValidator });
    app.options('/a', (ctx) => ctx.res.empty(204, { allow: 'GET, OPTIONS' }));
    app.options('/b/:id', {
      requestSchema: { query: z.object({ x: z.string() }) },
      handler: (ctx) => {
        const id: string = ctx.req.param('id');
        return ctx.res.json({ id, x: ctx.req.validatedQuery().x });
      },
    });
    const server = await app.ready();
    const a = await server.fetch(req('/a', { method: 'OPTIONS' }));
    expect(a.status).toBe(204);
    expect(a.headers.get('allow')).toBe('GET, OPTIONS');
    const b = await server.fetch(req('/b/7?x=y', { method: 'OPTIONS' }));
    expect(await b.json()).toEqual({ id: '7', x: 'y' });
    expect(server.routes().map((r) => `${r.method} ${r.path}`)).toEqual(['OPTIONS /a', 'OPTIONS /b/:id']);
  });

  test('no automatic OPTIONS answer: a path with only a GET route is a 404 for OPTIONS', async () => {
    const app = createKori({ logger: quiet() });
    app.get('/a', (ctx) => ctx.res.text('a'));
    const server = await app.ready();
    expect((await server.fetch(req('/a', { method: 'OPTIONS' }))).status).toBe(404);
  });

  test('an OPTIONS route does not answer GET or HEAD; it runs its chain and prefix', async () => {
    const seen: string[] = [];
    const app = createKori({ logger: quiet() });
    const api = app.prefix('/api').onRequest((ctx) => void seen.push(ctx.req.method()));
    api.options('/x', (ctx) => ctx.res.text('opt'));
    const server = await app.ready();
    expect(await (await server.fetch(req('/api/x', { method: 'OPTIONS' }))).text()).toBe('opt');
    expect((await server.fetch(req('/api/x'))).status).toBe(404);
    expect((await server.fetch(req('/api/x', { method: 'HEAD' }))).status).toBe(404);
    expect(seen).toEqual(['OPTIONS']);
  });

  test('plugins register options routes too', async () => {
    const plugin = defineKoriPlugin('p').options('/p', (ctx) => ctx.res.empty());
    const app = createKori({ logger: quiet() });
    const server = await app.prefix('/v1').applyPlugin(plugin).ready();
    expect(server.routes()[0]?.method).toBe('OPTIONS');
    expect(server.routes()[0]?.path).toBe('/v1/p');
    expect((await server.fetch(req('/v1/p', { method: 'OPTIONS' }))).status).toBe(204);
  });

  test('options returns the same value, like the other route methods', () => {
    const app = createKori({ logger: quiet() });
    const same = app.options('/a', (ctx) => ctx.res.empty());
    expect(same).toBe(app);
  });
});

describe('wrapRequest as an array', () => {
  const tag =
    (name: string, seen: string[]): WrapRequest =>
    async (_request, run) => {
      seen.push(`${name}>`);
      const r = await run();
      seen.push(`<${name}`);
      return new Response(r.body, { status: r.status, headers: { 'x-by': `${name},${r.headers.get('x-by') ?? ''}` } });
    };

  test('composes outer first: [a, b] = a wraps b wraps the request', async () => {
    const seen: string[] = [];
    const app = createKori({ logger: quiet(), wrapRequest: [tag('a', seen), tag('b', seen)] });
    app.get('/', (ctx) => {
      seen.push('handler');
      return ctx.res.text('ok', 200, { 'x-by': 'h' });
    });
    const server = await app.ready();
    const r = await server.fetch(req('/'));
    expect(seen).toEqual(['a>', 'b>', 'handler', '<b', '<a']);
    expect(r.headers.get('x-by')).toBe('a,b,h');
    expect(await r.text()).toBe('ok');
  });

  test('an empty array means no wrapper', async () => {
    const app = createKori({ logger: quiet(), wrapRequest: [] });
    app.get('/', (ctx) => ctx.res.text('ok'));
    const server = await app.ready();
    expect(await (await server.fetch(req('/'))).text()).toBe('ok');
  });

  test('a single function still works; each wrapper sees the same request', async () => {
    const urls: string[] = [];
    const see: WrapRequest = (request, run) => (urls.push(request.url), run());
    const app = createKori({ logger: quiet(), wrapRequest: [see, see] });
    app.get('/x', (ctx) => ctx.res.text('x'));
    const server = await app.ready();
    await server.fetch(req('/x?q=1'));
    expect(urls).toEqual(['http://localhost/x?q=1', 'http://localhost/x?q=1']);
    const one = createKori({ logger: quiet(), wrapRequest: see });
    one.get('/y', (ctx) => ctx.res.text('y'));
    expect(await (await (await one.ready()).fetch(req('/y'))).text()).toBe('y');
  });

  test('an outer wrapper may answer without running the inner ones or the route', async () => {
    const seen: string[] = [];
    const deny: WrapRequest = () => Promise.resolve(new Response('no', { status: 403 }));
    const app = createKori({ logger: quiet(), wrapRequest: [deny, tag('b', seen)] });
    app.get('/', (ctx) => {
      seen.push('handler');
      return ctx.res.text('ok');
    });
    const server = await app.ready();
    const r = await server.fetch(req('/'));
    expect(r.status).toBe(403);
    expect(seen).toEqual([]);
  });

  test('defers still reach waitUntil and close() waits for wrapped requests', async () => {
    const seen: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: WrapRequest = async (_request, run) => {
      const r = await run();
      await gate;
      seen.push('slow done');
      return r;
    };
    const app = createKori({ logger: quiet(), wrapRequest: [slow, (_r, run) => run()] });
    app.get('/', (ctx) => {
      ctx.defer(() => void seen.push('deferred'));
      return ctx.res.text('ok');
    });
    const server = await app.ready();
    const waits: Promise<unknown>[] = [];
    const p = server.fetch(req('/'), { waitUntil: (w) => void waits.push(w) });
    const closed = server.close().then(() => seen.push('closed'));
    await Promise.resolve();
    release();
    await p;
    await Promise.all(waits);
    await closed;
    expect(seen).toEqual(['deferred', 'slow done', 'closed']);
  });

  test('a readonly array of wrappers is accepted; elements have the single-wrapper signature', () => {
    const list: readonly WrapRequest[] = [(_r, run) => run()];
    createKori({ wrapRequest: list });
    // @ts-expect-error a wrapper must return a Promise<Response>
    createKori({ wrapRequest: [() => 'x'] });
    type Opt = NonNullable<Parameters<typeof createKori>[0]>['wrapRequest'];
    const ok: Equal<Opt, WrapRequest | readonly WrapRequest[] | undefined> = true;
    expect(ok).toBe(true);
  });
});

describe('routeTable', () => {
  test('logs one info line per route at ready(), in registration order, through the app logger', async () => {
    const { lines, factory } = fieldLogger();
    const app = createKori({ logger: factory, routeTable: true });
    const authed = app.onRequest(function auth() {});
    authed.post('/b', (ctx) => ctx.res.text('b'));
    app.prefix('/v1').get('/a/:id', (ctx) => ctx.res.text('a'));
    app.options('/c', (ctx) => ctx.res.empty());
    const server = await app.ready();
    const table = lines.filter((l) => l.msg === 'route');
    expect(table.map((l) => [l.level, l.fields])).toEqual([
      ['info', { phase: 'app' }],
      ['info', { phase: 'app' }],
      ['info', { phase: 'app' }],
    ]);
    const routes = server.routes();
    expect(table.map((l) => l.data)).toEqual(
      routes.map(({ method, path, steps, where }) => ({ method, path, steps, where })),
    );
    expect(table.map((l) => l.data)).toMatchObject([
      { method: 'POST', path: '/b', steps: ['onRequest(auth)'], where: expect.stringContaining('http.test.ts') },
      { method: 'GET', path: '/v1/a/:id', steps: [] },
      { method: 'OPTIONS', path: '/c', steps: [] },
    ]);
  });

  test('is off by default', async () => {
    const { lines, factory } = memoryLogger();
    const app = createKori({ logger: factory });
    app.get('/a', (ctx) => ctx.res.text('a'));
    await app.ready();
    expect(lines.filter((l) => l.msg === 'route')).toEqual([]);
  });

  test('is logged after onStart steps ran, and not when ready() fails', async () => {
    const { lines, factory } = memoryLogger();
    const app = createKori({ logger: factory, routeTable: true }).onStart((ctx) => ctx.log().info('started'));
    app.get('/a', (ctx) => ctx.res.text('a'));
    await app.ready();
    expect(lines.map((l) => l.msg)).toEqual(['started', 'route']);

    const failing = createKori({ logger: factory, routeTable: true }).onStart(() => {
      throw new Error('boom');
    });
    failing.get('/a', (ctx) => ctx.res.text('a'));
    lines.length = 0;
    await expect(failing.ready()).rejects.toThrow('boom');
    expect(lines.filter((l) => l.msg === 'route')).toEqual([]);
  });

  test('an app with no routes logs nothing', async () => {
    const { lines, factory } = memoryLogger();
    await createKori({ logger: factory, routeTable: true }).ready();
    expect(lines).toEqual([]);
  });
});

describe('requireOneOf', () => {
  const auth = (ctx: Ctx<object, object>) => (ctx.req.header('authorization') ? undefined : ctx.res.unauthorized());
  const apiKey = (ctx: Ctx<object, object>) => (ctx.req.header('x-key') ? undefined : ctx.res.unauthorized());

  test('passes when every route runs one of the steps or is public', async () => {
    const app = createKori({ logger: quiet() }).onStart(requireOneOf([auth, apiKey], { public: ['GET /health'] }));
    app.get('/health', (ctx) => ctx.res.text('ok'));
    app.onRequest(auth).get('/me', (ctx) => ctx.res.text('me'));
    app.onRequest(apiKey).post('/hook', (ctx) => ctx.res.text('hook'));
    const server = await app.ready();
    expect((await server.fetch(req('/me'))).status).toBe(401);
    expect((await server.fetch(req('/me', { headers: { authorization: 'x' } }))).status).toBe(200);
    expect(server.routes()[0]?.steps).toEqual(['onStart(requireOneOfCheck)']);
  });

  test('fails ready() with a KoriError naming every unprotected route as METHOD path (where)', async () => {
    const app = createKori({ logger: quiet() }).onStart(requireOneOf([auth]));
    app.get('/open', (ctx) => ctx.res.text('open'));
    app.prefix('/admin').delete('/users/:id', (ctx) => ctx.res.empty());
    app.onRequest(auth).get('/ok', (ctx) => ctx.res.text('ok'));
    const err = (await app.ready().catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(KoriError);
    expect(err.message).toContain('requireOneOf(auth)');
    expect(err.message).toMatch(/GET \/open \(http\.test\.ts:\d+:\d+\)/);
    expect(err.message).toMatch(/DELETE \/admin\/users\/:id \(http\.test\.ts:\d+:\d+\)/);
    expect(err.message).not.toContain('/ok');
  });

  test('public entries match method (any case) and path exactly', async () => {
    const pass = createKori({ logger: quiet() }).onStart(requireOneOf([auth], { public: ['get /health'] }));
    pass.get('/health', (ctx) => ctx.res.text('ok'));
    await expect(pass.ready()).resolves.toBeDefined();

    const wrongMethod = createKori({ logger: quiet() }).onStart(requireOneOf([auth], { public: ['GET /health'] }));
    wrongMethod.post('/health', (ctx) => ctx.res.text('ok'));
    await expect(wrongMethod.ready()).rejects.toThrow('POST /health');

    const param = createKori({ logger: quiet() }).onStart(requireOneOf([auth], { public: ['GET /users/:id'] }));
    param.prefix('/users').get('/:id', (ctx) => ctx.res.text('u'));
    await expect(param.ready()).resolves.toBeDefined();
  });

  test('a public entry that matches no route fails ready() (stale allow-list)', async () => {
    const app = createKori({ logger: quiet() }).onStart(requireOneOf([auth], { public: ['GET /health', 'GET /gone'] }));
    app.get('/health', (ctx) => ctx.res.text('ok'));
    const err = (await app.ready().catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(KoriError);
    expect(err.message).toContain('"GET /gone" matches no route');
    expect(err.message).not.toContain('"GET /health"');
  });

  test('a public entry that does not match exactly is stale, and the route stays unprotected', async () => {
    const app = createKori({ logger: quiet() }).onStart(requireOneOf([auth], { public: ['GET /health/'] }));
    app.get('/health', (ctx) => ctx.res.text('ok'));
    const message = String(await app.ready().catch((e: unknown) => e));
    expect(message).toContain('"GET /health/" matches no route');
    expect(message).toMatch(/GET \/health \(/);
  });

  test('sees every route of the app, wherever the onStart is in the tree', async () => {
    const app = createKori({ logger: quiet() });
    const checked = app.prefix('/api').onStart(requireOneOf([auth]));
    checked.onRequest(auth).get('/x', (ctx) => ctx.res.text('x'));
    app.get('/elsewhere', (ctx) => ctx.res.text('e'));
    await expect(app.ready()).rejects.toThrow(/GET \/elsewhere \(/);
  });

  test('counts a plugin onRequest step by function identity; a withResponses copy counts as its original', async () => {
    const plugin = defineKoriPlugin('auth').onRequest(auth);
    const app = createKori({ logger: quiet() }).onStart(requireOneOf([auth]));
    app.applyPlugin(plugin).get('/p', (ctx) => ctx.res.text('p'));
    await expect(app.ready()).resolves.toBeDefined();

    const declared = withResponses(withResponses(auth, {}), {});
    const other = createKori({ logger: quiet() }).onStart(requireOneOf([auth]));
    other.onRequest(declared).get('/d', (ctx) => ctx.res.text('d'));
    await expect(other.ready()).resolves.toBeDefined();

    const byCopy = createKori({ logger: quiet() }).onStart(requireOneOf([declared]));
    byCopy.onRequest(declared).get('/d', (ctx) => ctx.res.text('d'));
    byCopy.onRequest(auth).get('/a', (ctx) => ctx.res.text('a'));
    await expect(byCopy.ready()).resolves.toBeDefined();

    const unrelated = withResponses(() => undefined, {});
    const none = createKori({ logger: quiet() }).onStart(requireOneOf([auth]));
    none.onRequest(unrelated).get('/u', (ctx) => ctx.res.text('u'));
    await expect(none.ready()).rejects.toThrow('GET /u');
  });

  test('onResponse and onError functions do not count; only onRequest steps do', async () => {
    const hook = () => undefined;
    const app = createKori({ logger: quiet() }).onStart(requireOneOf([hook]));
    app
      .onResponse(hook)
      .onError(hook)
      .get('/x', (ctx) => ctx.res.text('x'));
    await expect(app.ready()).rejects.toThrow('GET /x');
  });

  test('an empty steps array fails ready() even when every route is public', async () => {
    const app = createKori({ logger: quiet() }).onStart(requireOneOf([], { public: ['GET /a'] }));
    app.get('/a', (ctx) => ctx.res.text('a'));
    await expect(app.ready()).rejects.toThrow('no steps given');
  });

  test('a failing check closes what earlier onStart steps opened', async () => {
    const closed: string[] = [];
    const app = createKori({ logger: quiet() })
      .onStart((ctx) => ctx.defer(() => void closed.push('db')))
      .onStart(requireOneOf([auth]));
    app.get('/x', (ctx) => ctx.res.text('x'));
    await expect(app.ready()).rejects.toBeInstanceOf(KoriError);
    expect(closed).toEqual(['db']);
  });

  test('fits plugin onStart and leaves the env type unchanged', () => {
    const plugin = defineKoriPlugin('guard').onStart(requireOneOf([auth]));
    const app = createKori().onStart((ctx) => ctx.withEnv({ db: 1 }));
    const next = app.onStart(requireOneOf([auth]));
    next.get('/', (ctx) => {
      const db: number = ctx.env.db;
      return ctx.res.text(String(db));
    });
    // oxlint-disable-next-line korix/no-discarded-value -- only checks that the plugin type-checks here
    app.applyPlugin(plugin);
    expect(typeof requireOneOf([auth])).toBe('function');
  });
});
