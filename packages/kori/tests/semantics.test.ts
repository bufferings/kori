// Request and response semantics: the body is read once and shared; stripped response keys; close waits.
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { createKori } from '../src/index.js';

import { post, quiet, req, testValidator } from './test-utils.js';

describe('request and response semantics', () => {
  test('bodyJson twice and bodyText share one read', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.post('/b', async (ctx) =>
      ctx.res.json({ j: await ctx.req.bodyJson(), j2: await ctx.req.bodyJson(), t: await ctx.req.bodyText() }),
    );
    const server = await app.ready();
    const res = await server.fetch(post('/b', '{"a":1}'));
    expect(await res.json()).toEqual({ j: { a: 1 }, j2: { a: 1 }, t: '{"a":1}' });
  });

  test('validatedBody, then bodyText', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.post('/v', {
      requestSchema: { body: z.object({ a: z.number() }) },
      handler: async (ctx) => ctx.res.json({ v: ctx.req.validatedBody(), t: await ctx.req.bodyText() }),
    });
    const server = await app.ready();
    const res = await server.fetch(post('/v', '{"a":2}'));
    expect(await res.json()).toEqual({ v: { a: 2 }, t: '{"a":2}' });
  });

  test('a key the response schema strips is not sent', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.post('/s', {
      responseSchema: { '200': z.object({ a: z.number() }) },
      handler: (ctx) => {
        const body = { a: 1, extra: 2 };
        return ctx.res.reply(200, body);
      },
    });
    const server = await app.ready();
    const res = await server.fetch(post('/s', '{}'));
    expect(await res.text()).toBe('{"a":1}');
  });

  test('a reply whose schema output is unchanged is sent as is', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/same', {
      responseSchema: { '200': z.object({ a: z.number() }) },
      handler: (ctx) => ctx.res.reply(200, { a: 1 }, { 'x-kept': 'yes' }),
    });
    const server = await app.ready();
    const res = await server.fetch(req('/same'));
    expect(res.headers.get('x-kept')).toBe('yes');
    expect(await res.json()).toEqual({ a: 1 });
  });

  test('a reply whose schema output differs only in key order is sent as is', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/order', {
      responseSchema: { '200': z.object({ a: z.number(), b: z.object({ c: z.array(z.string()) }) }) },
      handler: (ctx) => ctx.res.reply(200, { b: { c: ['x'] }, a: 1 }, { 'x-kept': 'yes' }),
    });
    const server = await app.ready();
    const res = await server.fetch(req('/order'));
    expect(res.headers.get('x-kept')).toBe('yes');
    expect(await res.text()).toBe('{"b":{"c":["x"]},"a":1}');
  });

  test('close() waits for a pending defer', async () => {
    const log: string[] = [];
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/d', (ctx) => {
      ctx.defer(async () => {
        await new Promise((r) => setTimeout(r, 50));
        log.push('defer');
      });
      return ctx.res.json({});
    });
    const server = await app.ready();
    await server.fetch(req('/d'));
    await server.close();
    log.push('closed');
    expect(log).toEqual(['defer', 'closed']);
  });
});
