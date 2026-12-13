import { describe, test, expect, vi } from 'vitest';
import { z } from 'zod';

import { createKori } from '../../../../src/index.js';
import { enableStdResponseValidation } from '../../../../src/std-schema/std-enable-validation/index.js';
import { stdResponseSchema } from '../../../../src/std-schema/std-response-schema/index.js';

describe('Response validation integration (Zod)', () => {
  test('answers 500 by default when the response does not match', async () => {
    const onResponseValidationFailure = vi.fn();

    const app = createKori({
      ...enableStdResponseValidation({ onResponseValidationFailure }),
    }).get('/users/:id', {
      responseSchema: stdResponseSchema({
        '200': z.object({
          id: z.string(),
          name: z.string(),
          email: z.email(),
        }),
      }),
      handler: (ctx) => {
        // Intentionally return data that doesn't match the schema
        return ctx.res.json({
          id: 'user-123',
          name: 'John',
          // missing: email
        } as any);
      },
    });
    const { fetchHandler } = await app.start();

    const response = await fetchHandler(new Request('http://localhost/users/user-123', { method: 'GET' }));

    // The hook returns nothing, so the default (strict) answers 500
    expect(onResponseValidationFailure).toHaveBeenCalled();
    expect(response.status).toBe(500);

    const body = await response.json();
    expect(body).toEqual({ error: { type: 'INTERNAL_SERVER_ERROR', message: 'Response validation failed' } });
  });

  test("sends the original response in 'log' mode", async () => {
    const onResponseValidationFailure = vi.fn();

    const app = createKori({
      ...enableStdResponseValidation({ onResponseValidationFailure }),
      responseValidation: 'log',
    }).get('/users/:id', {
      responseSchema: stdResponseSchema({
        '200': z.object({
          id: z.string(),
          name: z.string(),
          email: z.email(),
        }),
      }),
      handler: (ctx) => {
        // Intentionally return data that doesn't match the schema
        return ctx.res.json({
          id: 'user-123',
          name: 'John',
          // missing: email
        } as any);
      },
    });
    const { fetchHandler } = await app.start();

    const response = await fetchHandler(new Request('http://localhost/users/user-123', { method: 'GET' }));

    // In 'log' mode the failure is logged and the response is still returned
    expect(onResponseValidationFailure).toHaveBeenCalled();
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toEqual({ id: 'user-123', name: 'John' });
  });

  test('works with default response validation (no custom handler)', async () => {
    const app = createKori({
      ...enableStdResponseValidation(),
    }).get('/health', {
      responseSchema: stdResponseSchema({
        '200': z.object({ status: z.string() }),
      }),
      handler: (ctx) => {
        return ctx.res.json({ status: 'ok' });
      },
    });
    const { fetchHandler } = await app.start();

    const response = await fetchHandler(new Request('http://localhost/health', { method: 'GET' }));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ status: 'ok' });
  });

  test('sends the validated output, so undeclared fields are not leaked', async () => {
    const app = createKori({
      ...enableStdResponseValidation(),
    }).get('/users/:id', {
      responseSchema: stdResponseSchema({
        '200': z.object({ id: z.string() }),
      }),
      handler: (ctx) => {
        return ctx.res.json({ id: 'user-123', internalNote: 'secret' });
      },
    });
    const { fetchHandler } = await app.start();

    const response = await fetchHandler(new Request('http://localhost/users/user-123', { method: 'GET' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 'user-123' });
  });

  test('accepts an empty 204 declared with an empty content mapping', async () => {
    const onResponseValidationFailure = vi.fn();
    const app = createKori({
      ...enableStdResponseValidation({ onResponseValidationFailure }),
    }).delete('/users/:id', {
      responseSchema: stdResponseSchema({
        '204': { description: 'Deleted', content: {} },
      }),
      handler: (ctx) => {
        return ctx.res.status(204).empty();
      },
    });
    const { fetchHandler } = await app.start();

    const response = await fetchHandler(new Request('http://localhost/users/user-123', { method: 'DELETE' }));

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(onResponseValidationFailure).not.toHaveBeenCalled();
  });

  test('configures response validator correctly', () => {
    const config = enableStdResponseValidation();

    expect(config.responseValidator).toBeDefined();
    expect(config.responseValidator.provider).toBe('standard-schema');
    expect(config.onResponseValidationFailure).toBeUndefined();
  });
});
