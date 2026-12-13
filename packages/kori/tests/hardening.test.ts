// Regression tests for the PR 2 review findings (release freeze, response check, body cache, 415, error handlers).
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { createKori, HttpError } from '../src/index.js';

import { memoryLogger, post, quiet, req, testValidator } from './test-utils.js';

describe('release freeze', () => {
  const frozen = [
    'kori',
    'std-schema-adapter',
    'openapi-plugin',
    'std-schema-openapi-plugin',
    'openapi-swagger-ui-plugin',
    'nodejs-server',
    'example',
  ];
  test.each(frozen)('packages/%s is private until the rewrite ends', async (dir) => {
    const pkg = (await import(new URL(`../../${dir}/package.json`, import.meta.url).href, {
      with: { type: 'json' },
    })) as {
      default: { private?: boolean };
    };
    expect(pkg.default.private).toBe(true);
  });
});

describe('response validation', () => {
  test('a rebuilt response drops content-length and keeps other headers', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/cl', {
      responseSchema: { '200': z.object({ id: z.number() }) },
      handler: (ctx) => ctx.res.json({ id: 1, password: 'x' }, 200, { 'content-length': '26', 'x-kept': 'yes' }),
    });
    const res = await (await app.ready()).fetch(req('/cl'));
    expect(res.headers.get('content-length')).toBeNull();
    expect(res.headers.get('x-kept')).toBe('yes');
    expect(await res.text()).toBe('{"id":1}');
  });

  test('a non-JSON body is not validated, only its status', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/txt', { responseSchema: { '200': z.string() }, handler: (ctx) => ctx.res.text('hello') });
    app.get('/bad', { responseSchema: { '200': z.string() }, handler: (ctx) => ctx.res.text('x', 201) });
    const server = await app.ready();
    const ok = await server.fetch(req('/txt'));
    expect([ok.status, await ok.text()]).toEqual([200, 'hello']);
    expect((await server.fetch(req('/bad'))).status).toBe(500);
  });

  test('a +json body is validated', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/p', {
      responseSchema: { '200': z.object({ a: z.number() }) },
      handler: (ctx) => ctx.res.json({ a: 'no' }, 200, { 'content-type': 'application/problem+json' }),
    });
    expect((await (await app.ready()).fetch(req('/p'))).status).toBe(500);
  });

  test('a bodiless response on a status whose schema needs a body fails, except 204/205/304 and HEAD', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    const schema = z.object({ ok: z.boolean() });
    app.get('/e', { responseSchema: { '200': schema }, handler: (ctx) => ctx.res.empty(200) });
    app.get('/opt', { responseSchema: { '200': schema.optional() }, handler: (ctx) => ctx.res.empty(200) });
    app.get('/n', { responseSchema: { '205': schema }, handler: (ctx) => ctx.res.empty(205) });
    const server = await app.ready();
    expect((await server.fetch(req('/e'))).status).toBe(500);
    expect((await server.fetch(req('/e', { method: 'HEAD' }))).status).toBe(200);
    expect((await server.fetch(req('/opt'))).status).toBe(200);
    expect((await server.fetch(req('/n'))).status).toBe(205);
  });
});

describe('request body cache', () => {
  test('raw() after a read returns the same bytes and no stale content-length', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.post('/raw', async (ctx) => {
      await ctx.req.bodyText();
      const raw = ctx.req.raw();
      const bytes = [...new Uint8Array(await raw.arrayBuffer())];
      return ctx.res.json({ bytes, cl: raw.headers.get('content-length'), ct: raw.headers.get('x-t') });
    });
    const body = new Uint8Array([0xff, 0xfe, 0x00, 0x80, 0xc3]);
    const res = await (
      await app.ready()
    ).fetch(req('/raw', { method: 'POST', body, headers: { 'content-length': '5', 'x-t': 'kept' } }));
    expect(await res.json()).toEqual({ bytes: [255, 254, 0, 128, 195], cl: null, ct: 'kept' });
  });
});

describe('JSON request bodies need a JSON content-type', () => {
  const make = () => {
    const app = createKori({
      validator: testValidator,
      logger: quiet(),
      errors: { 400: () => new Response('custom 400', { status: 400 }) },
    });
    app.post('/v', {
      requestSchema: { body: z.object({ x: z.number() }) },
      handler: (ctx) => ctx.res.json(ctx.req.validatedBody()),
    });
    app.post('/j', async (ctx) => ctx.res.json(await ctx.req.bodyJson()));
    return app.ready();
  };
  const send = (path: string, ct: string | undefined, body = '{"x":1}') =>
    req(path, { method: 'POST', body, headers: ct ? { 'content-type': ct } : {} });

  test.each(['text/plain', 'application/x-www-form-urlencoded', undefined])('%s -> 415', async (ct) => {
    const server = await make();
    for (const path of ['/v', '/j']) {
      const res = await server.fetch(send(path, ct));
      expect(res.status).toBe(415);
      expect(await res.json()).toEqual({ error: 'Unsupported Media Type' });
    }
  });

  test.each(['application/json; charset=utf-8', 'application/vnd.api+json', 'APPLICATION/JSON'])(
    '%s is accepted',
    async (ct) => {
      const server = await make();
      for (const path of ['/v', '/j']) {
        expect(await (await server.fetch(send(path, ct))).json()).toEqual({ x: 1 });
      }
    },
  );

  test('malformed JSON with a JSON content-type is still 400', async () => {
    const res = await (await make()).fetch(post('/v', '{'));
    expect([res.status, await res.text()]).toEqual([400, 'custom 400']);
  });

  test('malformed JSON through bodyJson() alone is 400, not 500', async () => {
    const res = await (await make()).fetch(post('/j', '{'));
    expect([res.status, await res.text()]).toEqual([400, 'custom 400']);
  });
});

describe('error handlers that throw', () => {
  const boom = () => {
    throw new Error('handler failed');
  };
  test.each([
    ['errors[400]', { errors: { 400: boom } }, '/u/%E0'],
    ['errors[404]', { errors: { 404: boom } }, '/nope'],
    ['options.notFound', { notFound: boom }, '/nope'],
    ['errors[500]', { errors: { 500: boom } }, '/err'],
    ['errors[400] (validation)', { errors: { 400: boom } }, '/q'],
  ])('%s throwing answers the default 500 and logs', async (_, opts, path) => {
    const mem = memoryLogger();
    const app = createKori({ validator: testValidator, logger: mem.factory, ...opts });
    app.get('/u/:id', (ctx) => ctx.res.text(ctx.req.param('id')));
    app.get('/err', () => {
      throw new Error('route failed');
    });
    app.get('/q', { requestSchema: { query: z.object({ n: z.string() }) }, handler: (ctx) => ctx.res.json({}) });
    const res = await (await app.ready()).fetch(req(path));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal Server Error' });
    expect(mem.lines.some((l) => l.level === 'error' && JSON.stringify(l.data).includes('handler failed'))).toBe(true);
  });
});

describe('own-property key checks', () => {
  test('withReq and withEnv may add keys named like Object.prototype members', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app
      .onStart((ctx) => ctx.withEnv({ constructor: 'env' }))
      .onRequest((ctx) => ctx.withReq({ toString: 'req' }))
      .get('/k', (ctx) => ctx.res.json({ r: ctx.req.toString, e: ctx.env.constructor }));
    const res = await (await app.ready()).fetch(req('/k'));
    expect(await res.json()).toEqual({ r: 'req', e: 'env' });
  });
});

describe('HEAD', () => {
  test('the 400 for a malformed path has no body', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/u/:id', (ctx) => ctx.res.text(ctx.req.param('id')));
    const res = await (await app.ready()).fetch(req('/u/%E0', { method: 'HEAD' }));
    expect(res.status).toBe(400);
    expect(await res.text()).toBe('');
  });

  test('HttpError statuses still pass through', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/h', () => {
      throw new HttpError(418, 'teapot');
    });
    expect((await (await app.ready()).fetch(req('/h'))).status).toBe(418);
  });
});
