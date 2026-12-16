// Hono router behaviour (regex and optional params, trailing slash, HEAD, first-wins),
// bad path encoding, and the errors option.
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { createKori } from '../src/index.js';

import { post, quiet, req, testValidator } from './test-utils.js';

function routingApp() {
  const app = createKori({ validator: testValidator, logger: quiet() });
  app.get('/u/:id{[0-9]+}', (ctx) => ctx.res.json({ id: ctx.req.param('id') }));
  app.get('/o/:a/:b?', (ctx) => ctx.res.json(ctx.req.params()));
  app.get('/w/new', (ctx) => ctx.res.json({ w: 'static' }));
  app.get('/w/:id', (ctx) => ctx.res.json({ w: ctx.req.param('id') }));
  app.get('/first/:x', (ctx) => ctx.res.json({ by: 'param', x: ctx.req.param('x') }));
  app.get('/first/fixed', (ctx) => ctx.res.json({ by: 'static' }));
  app.post('/m', (ctx) => ctx.res.text('posted'));
  return app.ready();
}

describe('routing', () => {
  test('regex params match only what the regex allows', async () => {
    const server = await routingApp();
    const ok = await server.fetch(req('/u/12'));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ id: '12' });
    expect((await server.fetch(req('/u/ab'))).status).toBe(404);
  });

  test('optional params match with and without the segment', async () => {
    const server = await routingApp();
    expect(await (await server.fetch(req('/o/1'))).json()).toEqual({ a: '1' });
    expect(await (await server.fetch(req('/o/1/2'))).json()).toEqual({ a: '1', b: '2' });
  });

  // Hono 5 router rules, pinned so a router upgrade that changes them shows up here.
  test('a trailing * matches zero or more segments; a * inside a segment is a literal', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/files/*', (ctx) => ctx.res.text('files'));
    app.get('/x*y', (ctx) => ctx.res.text('xy'));
    const server = await app.ready();
    for (const p of ['/files', '/files/a', '/files/a/b']) {
      expect((await server.fetch(req(p))).status).toBe(200);
    }
    expect((await server.fetch(req('/x*y'))).status).toBe(200);
    expect((await server.fetch(req('/xay'))).status).toBe(404);
  });

  test('an optional param after a wildcard is rejected when the app starts', async () => {
    let started = false;
    const app = createKori({ validator: testValidator, logger: quiet() }).onStart((ctx) => {
      started = true;
      return ctx.withEnv({ db: 1 });
    });
    app.get('/ok', (ctx) => ctx.res.json({ db: ctx.env.db }));
    app.get('/files/*/:name?', (ctx) => ctx.res.text('f'));
    await expect(app.ready()).rejects.toThrow("Kori: the router can't take GET /files/*/:name?");
    expect(started).toBe(false);
  });

  test('a trailing slash is ignored', async () => {
    const server = await routingApp();
    expect(await (await server.fetch(req('/w/7/'))).json()).toEqual({ w: '7' });
    expect(await (await server.fetch(req('/w/new/'))).json()).toEqual({ w: 'static' });
  });

  test('the first registered matching route wins', async () => {
    const server = await routingApp();
    expect(await (await server.fetch(req('/w/new'))).json()).toEqual({ w: 'static' });
    expect(await (await server.fetch(req('/first/fixed'))).json()).toEqual({ by: 'param', x: 'fixed' });
  });

  test('HEAD runs the GET route and drops the body', async () => {
    const server = await routingApp();
    const res = await server.fetch(req('/w/new', { method: 'HEAD' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.text()).toBe('');
  });

  test('a wrong method is a 404', async () => {
    const server = await routingApp();
    expect((await server.fetch(req('/m'))).status).toBe(404);
    expect((await server.fetch(req('/m', { method: 'POST' }))).status).toBe(200);
  });

  test('params are decoded; malformed encoding is a 400', async () => {
    const server = await routingApp();
    expect(await (await server.fetch(req('/w/a%20b'))).json()).toEqual({ w: 'a b' });
    const bad = await server.fetch(req('/w/%E0%A4%A'));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Malformed percent-encoding in path' });
  });

  test('the query string and fragment are not part of the path', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/q/:id', (ctx) =>
      ctx.res.json({ id: ctx.req.param('id'), path: ctx.req.path(), a: ctx.req.query('a'), u: ctx.req.url().search }),
    );
    const server = await app.ready();
    const res = await server.fetch(req('/q/1/?a=x/y#frag'));
    expect(await res.json()).toEqual({ id: '1', path: '/q/1/', a: 'x/y', u: '?a=x/y' });
  });

  test('prefixes join, and the path template is the full path', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    const v1 = app.prefix('/v1/').prefix('/org/:org');
    v1.get('/users/:id', (ctx) =>
      ctx.res.json({ org: ctx.req.param('org'), id: ctx.req.param('id'), t: ctx.req.pathTemplate() }),
    );
    const server = await app.ready();
    expect(await (await server.fetch(req('/v1/org/a/users/1'))).json()).toEqual({
      org: 'a',
      id: '1',
      t: '/v1/org/:org/users/:id',
    });
    expect(server.routes().map((r) => `${r.method} ${r.path}`)).toEqual(['GET /v1/org/:org/users/:id']);
  });
});

describe('errors option', () => {
  function errorsApp() {
    const app = createKori({
      validator: testValidator,
      logger: quiet(),
      errors: {
        400: (e) => Response.json({ code: 'bad', where: e.in }, { status: 400 }),
        404: () => Response.json({ code: 'nf' }, { status: 404 }),
        500: () => Response.json({ code: 'boom' }, { status: 500 }),
      },
    });
    app.post('/v', {
      requestSchema: { body: z.object({ n: z.number() }) },
      handler: (ctx) => ctx.res.json(ctx.req.validatedBody()),
    });
    app.get('/x', () => {
      throw new Error('x');
    });
    app.get('/w/:id', (ctx) => ctx.res.json({ w: ctx.req.param('id') }));
    return app.ready();
  }

  test('400 for validation and for bad path encoding', async () => {
    const server = await errorsApp();
    const v = await server.fetch(post('/v', '{"n":"x"}'));
    expect(v.status).toBe(400);
    expect(await v.json()).toEqual({ code: 'bad', where: 'body' });
    const enc = await server.fetch(req('/w/%E0%A4%A'));
    expect(await enc.json()).toEqual({ code: 'bad', where: 'params' });
  });

  test('404 for no route', async () => {
    const server = await errorsApp();
    const res = await server.fetch(req('/nope'));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ code: 'nf' });
  });

  test('500 for an unhandled error', async () => {
    const server = await errorsApp();
    const res = await server.fetch(req('/x'));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ code: 'boom' });
  });

  test('defaults without the option', async () => {
    const { lines, factory } = (await import('./test-utils.js')).memoryLogger();
    const app = createKori({ validator: testValidator, logger: factory });
    app.post('/v', {
      requestSchema: { body: z.object({ n: z.number() }) },
      handler: (ctx) => ctx.res.json(ctx.req.validatedBody()),
    });
    app.get('/x', () => {
      throw new Error('x');
    });
    const server = await app.ready();
    expect(await (await server.fetch(req('/nope'))).json()).toEqual({ error: 'Not Found' });
    const x = await server.fetch(req('/x'));
    expect(x.status).toBe(500);
    expect(await x.json()).toEqual({ error: 'Internal Server Error' });
    expect(lines.some((l) => l.level === 'error' && l.msg === 'unhandled error')).toBe(true);
    const v = await server.fetch(post('/v', 'not json'));
    expect(v.status).toBe(400);
    expect(await v.json()).toMatchObject({ error: 'Invalid body', in: 'body' });
  });

  test('errors[404] overrides the notFound option', async () => {
    const app = createKori({
      validator: testValidator,
      logger: quiet(),
      notFound: () => new Response('nf-option', { status: 404 }),
    });
    app.get('/a', (ctx) => ctx.res.text('a'));
    expect(await (await (await app.ready()).fetch(req('/b'))).text()).toBe('nf-option');
    const app2 = createKori({
      validator: testValidator,
      logger: quiet(),
      notFound: () => new Response('nf-option', { status: 404 }),
      errors: { 404: () => new Response('nf-errors', { status: 404 }) },
    });
    app2.get('/a', (ctx) => ctx.res.text('a'));
    expect(await (await (await app2.ready()).fetch(req('/b'))).text()).toBe('nf-errors');
  });
});
