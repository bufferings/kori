import { describe, test, expect, expectTypeOf, vi } from 'vitest';

import {
  createKori,
  createKoriLoggerFactory,
  type KoriErrorBodyFormatter,
  type KoriErrorBodyInfo,
  type KoriErrorType,
  type KoriLogEntry,
} from '../../src/index.js';
import { createKoriRequestSchema } from '../../src/request-schema/index.js';
import { createKoriSchema } from '../../src/schema/index.js';
import { fail, succeed } from '../../src/util/index.js';
import { createKoriValidator } from '../../src/validator/index.js';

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

const codeErrorBody: KoriErrorBodyFormatter = ({ type, message, code }) => ({
  error: { code: code ?? type, message },
});

const quietLogger = { loggerOptions: { level: 'fatal' as const } };

const provider = 'test';

const requestValidator = createKoriValidator({
  provider,
  validate: ({ value }) =>
    value === 'invalid' ? fail({ stage: 'validation', reason: 'invalid' } as any) : succeed(value as any),
});

const requestSchema = createKoriRequestSchema({
  provider,
  body: createKoriSchema({ provider, definition: {} }),
});

describe('createKori({ errorBody })', () => {
  describe('ctx.res error helpers', () => {
    const helpers = [
      ['badRequest', 400, 'BAD_REQUEST', 'Bad Request'],
      ['unauthorized', 401, 'UNAUTHORIZED', 'Unauthorized'],
      ['forbidden', 403, 'FORBIDDEN', 'Forbidden'],
      ['notFound', 404, 'NOT_FOUND', 'Not Found'],
      ['methodNotAllowed', 405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed'],
      ['unsupportedMediaType', 415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported Media Type'],
      ['timeout', 408, 'TIMEOUT', 'Request Timeout'],
      ['internalError', 500, 'INTERNAL_SERVER_ERROR', 'Internal Server Error'],
    ] as const;

    test.each(helpers)('%s passes status, type and message to the formatter', async (helper, status, type, message) => {
      const errorBody = vi.fn((info: KoriErrorBodyInfo) => ({ custom: info }));
      const app = createKori({ errorBody });
      app.get('/x', (ctx) => ctx.res[helper]());

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/x'));

      expect(res.status).toBe(status);
      expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(await res.json()).toEqual({ custom: { status, type, message } });
      expect(errorBody).toHaveBeenCalledTimes(1);
    });

    test('passes the message and every extra field to the formatter', async () => {
      const errorBody = vi.fn((info: KoriErrorBodyInfo) => info);
      const app = createKori({ errorBody });
      app.get('/x', (ctx) =>
        ctx.res.notFound({ message: 'Todo 1 not found', code: 'TODO_NOT_FOUND', details: { id: 1 }, hint: 'h' }),
      );

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/x'));

      expect(await res.json()).toEqual({
        status: 404,
        type: 'NOT_FOUND',
        message: 'Todo 1 not found',
        code: 'TODO_NOT_FOUND',
        details: { id: 1 },
        hint: 'h',
      });
    });

    test('a type passed to the helper replaces the default type; status is always the sent status', async () => {
      const app = createKori({ errorBody: (info) => info });
      app.get('/x', (ctx) => ctx.res.badRequest({ type: 'CUSTOM', status: 999 }));

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/x'));

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ status: 400, type: 'CUSTOM', message: 'Bad Request' });
    });

    test('applies to routes of child instances', async () => {
      const app = createKori({ errorBody: codeErrorBody });
      const api = app.createChild({ prefix: '/api' });
      api.get('/y', (ctx) => ctx.res.unauthorized());
      api.createChild({ prefix: '/v1' }).get('/x', (ctx) => ctx.res.forbidden({ code: 'NOPE' }));

      const { fetchHandler } = await app.start();
      const x = await fetchHandler(new Request('http://localhost/api/v1/x'));
      const y = await fetchHandler(new Request('http://localhost/api/y'));

      expect(x.status).toBe(403);
      expect(await x.json()).toEqual({ error: { code: 'NOPE', message: 'Forbidden' } });
      expect(y.status).toBe(401);
      expect(await y.json()).toEqual({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } });
    });

    test('keeps headers the handler set', async () => {
      const app = createKori({ errorBody: codeErrorBody });
      app.get('/x', (ctx) => ctx.res.setHeader('www-authenticate', 'Bearer').unauthorized());

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/x'));

      expect(res.headers.get('www-authenticate')).toBe('Bearer');
    });
  });

  describe('built-in error responses', () => {
    test('request validation failure (400)', async () => {
      const app = createKori({ errorBody: codeErrorBody, requestValidator, ...quietLogger });
      app.post('/x', { requestSchema, handler: (ctx) => ctx.res.empty() });

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(
        new Request('http://localhost/x', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify('invalid'),
        }),
      );

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { code: 'BAD_REQUEST', message: 'Request validation failed' } });
    });

    test('request with a missing or unsupported content type (415)', async () => {
      const app = createKori({ errorBody: codeErrorBody, requestValidator, ...quietLogger });
      app.post('/x', { requestSchema, handler: (ctx) => ctx.res.empty() });

      const { fetchHandler } = await app.start();
      const missing = await fetchHandler(new Request('http://localhost/x', { method: 'POST', body: 'x' }));
      const unsupported = await fetchHandler(
        new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'text/csv' }, body: 'x' }),
      );

      expect(missing.status).toBe(415);
      expect(await missing.json()).toEqual({
        error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported Media Type' },
      });
      expect(unsupported.status).toBe(415);
      expect(await unsupported.json()).toEqual({
        error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported Media Type' },
      });
    });

    test('unhandled handler error (500)', async () => {
      const app = createKori({ errorBody: codeErrorBody, ...quietLogger });
      app.get('/boom', () => {
        throw new Error('secret detail');
      });

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/boom'));

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal Server Error' } });
    });

    test('unhandled onRequest hook error (500)', async () => {
      const app = createKori({ errorBody: codeErrorBody, ...quietLogger });
      app.onRequest(() => {
        throw new Error('hook failed');
      });
      app.get('/x', (ctx) => ctx.res.text('ok'));

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/x'));

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal Server Error' } });
    });

    test('unmatched route (404)', async () => {
      const app = createKori({ errorBody: codeErrorBody });

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/missing'));

      expect(res.status).toBe(404);
      expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(await res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not Found' } });
    });
  });

  describe('unmatched routes', () => {
    test('answer a JSON 404 in the default shape without errorBody', async () => {
      const { fetchHandler } = await createKori().start();
      const res = await fetchHandler(new Request('http://localhost/missing'));

      expect(res.status).toBe(404);
      expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(await res.json()).toEqual({ error: { type: 'NOT_FOUND', message: 'Not Found' } });
    });

    test('answer HEAD with a 404 without body', async () => {
      const { fetchHandler } = await createKori().start();
      const res = await fetchHandler(new Request('http://localhost/missing', { method: 'HEAD' }));

      expect(res.status).toBe(404);
      expect(await res.text()).toBe('');
    });

    test('a custom onRouteNotFound wins over errorBody', async () => {
      const errorBody = vi.fn(codeErrorBody);
      const app = createKori({
        errorBody,
        onRouteNotFound: () => new Response('nothing here', { status: 404 }),
      });

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/missing'));

      expect(res.status).toBe(404);
      expect(await res.text()).toBe('nothing here');
      expect(errorBody).not.toHaveBeenCalled();
    });
  });

  describe('a broken formatter falls back to the default body', () => {
    const cases: [string, KoriErrorBodyFormatter, RegExp][] = [
      [
        'throws',
        () => {
          throw new Error('formatter bug');
        },
        /threw/,
      ],
      ['returns undefined', () => undefined, /undefined/],
      ['returns a Promise', () => Promise.resolve({ error: 'async' }), /Promise/],
      ['returns a rejected Promise', () => Promise.reject(new Error('async bug')), /Promise/],
      // eslint-disable-next-line unicorn/no-thenable
      ['returns a thenable', () => ({ then: () => undefined }), /Promise/],
    ];

    test.each(cases)('when it %s, and logs at error level', async (_name, errorBody, messagePattern) => {
      const { entries, loggerFactory } = captureLogs();
      const app = createKori({ errorBody, loggerFactory });
      app.get('/x', (ctx) => ctx.res.notFound({ code: 'C' }));

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/x'));
      const missing = await fetchHandler(new Request('http://localhost/missing'));

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: { type: 'NOT_FOUND', message: 'Not Found', code: 'C' } });
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ error: { type: 'NOT_FOUND', message: 'Not Found' } });

      const errors = entries.filter((e) => e.level === 'error');
      expect(errors).toHaveLength(2);
      expect(errors[0]?.message).toMatch(messagePattern);
      expect(errors[0]?.meta).toMatchObject({ type: 'error-body', status: 404 });
    });

    test('a formatter that throws while answering an unhandled error still answers 500', async () => {
      const app = createKori({
        errorBody: () => {
          throw new Error('formatter bug');
        },
        ...quietLogger,
      });
      app.get('/boom', () => {
        throw new Error('boom');
      });

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/boom'));

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: { type: 'INTERNAL_SERVER_ERROR', message: 'Internal Server Error' } });
    });

    test('null is a valid body and is sent as is', async () => {
      const app = createKori({ errorBody: () => null });
      app.get('/x', (ctx) => ctx.res.badRequest());

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/x'));

      expect(await res.json()).toBeNull();
    });
  });

  describe('without errorBody', () => {
    test('bodies keep the { error: { type, message, ...extra } } shape', async () => {
      const app = createKori();
      app.get('/x', (ctx) => ctx.res.badRequest({ message: 'bad', code: 'C', details: [1] }));

      const { fetchHandler } = await app.start();
      const res = await fetchHandler(new Request('http://localhost/x'));

      expect(await res.json()).toEqual({ error: { type: 'BAD_REQUEST', message: 'bad', code: 'C', details: [1] } });
    });
  });

  test('exports the formatter types', () => {
    expectTypeOf<KoriErrorBodyFormatter>().parameter(0).toEqualTypeOf<KoriErrorBodyInfo>();
    expectTypeOf<KoriErrorBodyInfo['status']>().toBeNumber();
    expectTypeOf<KoriErrorBodyInfo['message']>().toBeString();
    expectTypeOf<'NOT_FOUND'>().toExtend<KoriErrorType>();
    expectTypeOf<KoriErrorBodyInfo['type']>().toExtend<string>();
  });
});
