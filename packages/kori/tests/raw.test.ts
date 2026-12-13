import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { createKori } from '../src/index.js';

import { post, quiet, req, testValidator } from './test-utils.js';

describe('ctx.req.raw()', () => {
  test('after body validation, raw().json() reads the body again', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.post('/v', {
      requestSchema: { body: z.object({ a: z.number() }) },
      handler: async (ctx) => {
        const raw = ctx.req.raw();
        return ctx.res.json({ v: ctx.req.validatedBody(), raw: await raw.json(), again: await ctx.req.raw().text() });
      },
    });
    const server = await app.ready();
    const res = await server.fetch(post('/v', '{"a":1}'));
    expect(await res.json()).toEqual({ v: { a: 1 }, raw: { a: 1 }, again: '{"a":1}' });
  });

  test('after bodyJson(), raw() keeps method, url and headers', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.post('/b', async (ctx) => {
      await ctx.req.bodyJson();
      const raw = ctx.req.raw();
      return ctx.res.json({ m: raw.method, u: raw.url, ct: raw.headers.get('content-type'), t: await raw.text() });
    });
    const server = await app.ready();
    const res = await server.fetch(post('/b', '{"b":2}'));
    expect(await res.json()).toEqual({ m: 'POST', u: 'http://localhost/b', ct: 'application/json', t: '{"b":2}' });
  });

  test('before any read, raw() is the incoming Request', async () => {
    let seen: Request | undefined;
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.post('/r', async (ctx) => {
      seen = ctx.req.raw();
      return ctx.res.text(await seen.text());
    });
    const server = await app.ready();
    const incoming = post('/r', 'hello');
    expect(await (await server.fetch(incoming)).text()).toBe('hello');
    expect(seen).toBe(incoming);
  });

  test('GET: bodyText() is empty and raw() is still usable', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/g', async (ctx) => ctx.res.json({ t: await ctx.req.bodyText(), m: ctx.req.raw().method }));
    const server = await app.ready();
    expect(await (await server.fetch(req('/g'))).json()).toEqual({ t: '', m: 'GET' });
  });
});
