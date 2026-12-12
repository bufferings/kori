import { describe, test, expect, vi } from 'vitest';

import { createKori, createKoriLoggerFactory, type KoriLogEntry } from '../../src/index.js';
import { createKoriResponseSchema } from '../../src/response-schema/index.js';
import { createKoriSchema } from '../../src/schema/index.js';
import { fail, succeed } from '../../src/util/index.js';
import { createKoriValidator } from '../../src/validator/index.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const provider = 'keys';

/** Schema: an object with exactly these string keys (others are stripped). */
function keysSchema(...keys: string[]) {
  return createKoriSchema({ provider, definition: { keys } }) as any;
}

const responseValidator = createKoriValidator({
  provider,
  validate: ({ schema, value }) => {
    const { keys } = (schema as any).definition as { keys: string[] };
    if (typeof value !== 'object' || value === null) {
      return fail({ message: 'not an object' } as any);
    }
    const picked: Record<string, unknown> = {};
    for (const key of keys) {
      const v = (value as Record<string, unknown>)[key];
      if (typeof v !== 'string') {
        return fail({ message: `${key} is required` } as any);
      }
      picked[key] = v;
    }
    return succeed(picked as any);
  },
});

function captureLogs() {
  const entries: KoriLogEntry[] = [];
  const loggerFactory = createKoriLoggerFactory({
    level: 'debug',
    reporter: {
      sinks: [
        {
          formatter: (entry) => {
            entries.push(entry);
            return '';
          },
          write: () => undefined,
        },
      ],
    },
  });
  return { entries, loggerFactory };
}

const userSchema = createKoriResponseSchema({
  provider,
  responses: { '200': keysSchema('id', 'name') },
});

const failedBody = { error: { type: 'INTERNAL_SERVER_ERROR', message: 'Response validation failed' } };

describe('response validation default (strict)', () => {
  test('a body that does not match answers 500 and logs at error level', async () => {
    const { entries, loggerFactory } = captureLogs();
    const app = createKori({ responseValidator, loggerFactory });
    app.get('/users/:id', {
      responseSchema: userSchema,
      handler: (ctx) => ctx.res.json({ id: '1' } as any),
    });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/users/1'));

    expect(res.status).toBe(500);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await res.json()).toEqual(failedBody);

    const errors = entries.filter((e) => e.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('GET /users/:id');
    expect(errors[0]?.message).toContain('200');
    expect(errors[0]?.meta).toMatchObject({
      type: 'response-validation',
      method: 'GET',
      path: '/users/:id',
      status: 200,
      err: { body: { stage: 'validation', reason: { message: 'name is required' } } },
    });
  });

  test('does not depend on NODE_ENV', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const app = createKori({ responseValidator, loggerOptions: { level: 'fatal' } });
      app.get('/x', { responseSchema: userSchema, handler: (ctx) => ctx.res.json({} as any) });

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/x'));

      expect(res.status).toBe(500);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('an undeclared status without a default entry answers 500', async () => {
    const app = createKori({ responseValidator, loggerOptions: { level: 'fatal' } });
    app.get('/x', { responseSchema: userSchema, handler: (ctx) => ctx.res.notFound() });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/x'));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual(failedBody);
  });

  test('an undeclared status is validated against the default entry when there is one', async () => {
    const app = createKori({ responseValidator, loggerOptions: { level: 'fatal' } });
    app.get('/x', {
      responseSchema: createKoriResponseSchema({
        provider,
        responses: { '200': keysSchema('id'), default: keysSchema('error') },
      }),
      handler: (ctx) => ctx.res.status(409).json({ error: 'conflict' }),
    });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/x'));

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict' });
  });

  test('the 500 carries none of the headers the handler set', async () => {
    const app = createKori({ responseValidator, loggerOptions: { level: 'fatal' } });
    app.get('/x', {
      responseSchema: userSchema,
      handler: (ctx) =>
        ctx.res
          .setCookie('session', 'secret')
          .setHeader('cache-control', 'public, max-age=3600')
          .setHeader('location', '/elsewhere')
          .setHeader('x-custom', 'yes')
          .setHeader('content-type', 'application/vnd.custom+json')
          .json({ id: '1' } as any),
    });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/x'));

    expect(res.status).toBe(500);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('cache-control')).toBeNull();
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-custom')).toBeNull();
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await res.json()).toEqual(failedBody);
  });

  test('the 500 is shaped by errorBody', async () => {
    const app = createKori({
      responseValidator,
      errorBody: ({ type, message, status }) => ({ problem: { type, message, status } }),
      loggerOptions: { level: 'fatal' },
    });
    app.get('/x', { responseSchema: userSchema, handler: (ctx) => ctx.res.json({} as any) });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/x'));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      problem: { type: 'INTERNAL_SERVER_ERROR', message: 'Response validation failed', status: 500 },
    });
  });

  test('applies to routes of child instances', async () => {
    const app = createKori({ responseValidator, loggerOptions: { level: 'fatal' } });
    app
      .createChild({ prefix: '/api' })
      .get('/x', { responseSchema: userSchema, handler: (ctx) => ctx.res.json({} as any) });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/api/x'));

    expect(res.status).toBe(500);
  });

  test('a matching response is sent as the validated output', async () => {
    const app = createKori({ responseValidator });
    app.get('/x', {
      responseSchema: userSchema,
      handler: (ctx) => ctx.res.setHeader('x-custom', 'yes').json({ id: '1', name: 'a', secret: 's' } as any),
    });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/x'));

    expect(res.status).toBe(200);
    expect(res.headers.get('x-custom')).toBe('yes');
    expect(await res.json()).toEqual({ id: '1', name: 'a' });
  });

  test('a 204 declared with an empty content mapping passes with ctx.res.status(204).empty()', async () => {
    const app = createKori({ responseValidator });
    app.delete('/x', {
      responseSchema: createKoriResponseSchema({
        provider,
        responses: { '204': { description: 'Deleted', content: {} } as any },
      }),
      handler: (ctx) => ctx.res.status(204).empty(),
    });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/x', { method: 'DELETE' }));

    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });
});

describe("responseValidation: 'log'", () => {
  test("sends the handler's original response unchanged and logs at warn level", async () => {
    const { entries, loggerFactory } = captureLogs();
    const app = createKori({ responseValidator, responseValidation: 'log', loggerFactory });
    app.get('/users/:id', {
      responseSchema: userSchema,
      handler: (ctx) =>
        ctx.res
          .status(201)
          .setHeader('x-custom', 'yes')
          .json({ id: '1', extra: 'kept' } as any),
    });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/users/1'));

    expect(res.status).toBe(201);
    expect(res.headers.get('x-custom')).toBe('yes');
    expect(await res.json()).toEqual({ id: '1', extra: 'kept' });

    expect(entries.filter((e) => e.level === 'error')).toHaveLength(0);
    const warns = entries.filter((e) => e.level === 'warn');
    expect(warns).toHaveLength(1);
    expect(warns[0]?.message).toContain('GET /users/:id');
    expect(warns[0]?.meta).toMatchObject({ type: 'response-validation', method: 'GET', status: 201 });
  });

  test('rejects an unknown mode', () => {
    expect(() => createKori({ responseValidation: 'off' as any })).toThrow(/responseValidation/);
  });
});

describe('onResponseValidationFailure precedence', () => {
  for (const mode of ['strict', 'log'] as const) {
    describe(`in '${mode}' mode`, () => {
      test('a route handler that returns a response wins', async () => {
        const instanceHandler = vi.fn();
        const app = createKori({
          responseValidator,
          responseValidation: mode,
          onResponseValidationFailure: instanceHandler,
        });
        app.get('/x', {
          responseSchema: userSchema,
          handler: (ctx) => ctx.res.json({} as any),
          onResponseValidationFailure: (ctx) => ctx.res.status(502).json({ route: true }),
        });

        const { fetchHandler } = await app.start();
        const res = await fetchHandler(new Request('http://localhost/x'));

        expect(res.status).toBe(502);
        expect(await res.json()).toEqual({ route: true });
        expect(instanceHandler).not.toHaveBeenCalled();
      });

      test('an instance handler that returns a response wins when the route handler returns nothing', async () => {
        const routeHandler = vi.fn();
        const app = createKori({
          responseValidator,
          responseValidation: mode,
          onResponseValidationFailure: (ctx) => ctx.res.status(503).json({ instance: true }),
        });
        app.get('/x', {
          responseSchema: userSchema,
          handler: (ctx) => ctx.res.json({} as any),
          onResponseValidationFailure: routeHandler,
        });

        const { fetchHandler } = await app.start();
        const res = await fetchHandler(new Request('http://localhost/x'));

        expect(routeHandler).toHaveBeenCalledTimes(1);
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ instance: true });
      });
    });
  }

  test('handlers that return nothing fall through to the default', async () => {
    const routeHandler = vi.fn();
    const instanceHandler = vi.fn();
    const app = createKori({
      responseValidator,
      onResponseValidationFailure: instanceHandler,
      loggerOptions: { level: 'fatal' },
    });
    app.get('/x', {
      responseSchema: userSchema,
      handler: (ctx) => ctx.res.json({} as any),
      onResponseValidationFailure: routeHandler,
    });

    const { fetchHandler } = await app.start();
    const res = await fetchHandler(new Request('http://localhost/x'));

    expect(routeHandler).toHaveBeenCalledTimes(1);
    expect(instanceHandler).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual(failedBody);
  });
});
