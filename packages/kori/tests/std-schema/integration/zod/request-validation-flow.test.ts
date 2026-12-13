import { describe, test, expect, vi } from 'vitest';
import { z } from 'zod';

import { createKori } from '../../../../src/index.js';
import { enableStdRequestValidation } from '../../../../src/std-schema/std-enable-validation/index.js';
import { stdRequestSchema } from '../../../../src/std-schema/std-request-schema/index.js';

describe('Request validation integration (Zod)', () => {
  test('rejects invalid request data with custom error handler', async () => {
    const onRequestValidationFailure = vi.fn((ctx) => {
      return ctx.res.badRequest({ message: 'Custom validation error' });
    });

    const app = createKori({
      ...enableStdRequestValidation({ onRequestValidationFailure }),
    }).post('/users', {
      requestSchema: stdRequestSchema({
        body: z.object({
          name: z.string().min(1),
          email: z.email(),
          age: z.number().min(18),
        }),
      }),
      handler: (ctx) => {
        const { name, email, age } = ctx.req.validatedBody();
        return ctx.res.json({
          id: 'user-123',
          name,
          email,
          age,
          created: true,
        });
      },
    });
    const { fetchHandler } = await app.start();

    const response = await fetchHandler(
      new Request('http://localhost/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: '', // invalid: too short
          email: 'not-email', // invalid: not email format
          age: 16, // invalid: too young
        }),
      }),
    );

    expect(onRequestValidationFailure).toHaveBeenCalled();
    expect(response.status).toBe(400);

    const body = await response.json();
    expect(body).toEqual({
      error: {
        type: 'BAD_REQUEST',
        message: 'Custom validation error',
      },
    });
  });

  test('processes valid request data through complete workflow', async () => {
    const onRequestValidationFailure = vi.fn();

    const app = createKori({
      ...enableStdRequestValidation({ onRequestValidationFailure }),
    }).post('/users', {
      requestSchema: stdRequestSchema({
        body: z.object({ name: z.string(), email: z.email() }),
      }),
      handler: (ctx) => {
        const body = ctx.req.validatedBody();

        return ctx.res.json({
          success: true,
          user: body,
        });
      },
    });
    const { fetchHandler } = await app.start();

    const response = await fetchHandler(
      new Request('http://localhost/users', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'John Doe',
          email: 'john@example.com',
        }),
      }),
    );

    expect(onRequestValidationFailure).not.toHaveBeenCalled();
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toEqual({
      success: true,
      user: {
        name: 'John Doe',
        email: 'john@example.com',
      },
    });
  });

  test('uses default error handler when no custom handler provided', async () => {
    const app = createKori({
      ...enableStdRequestValidation(),
    }).post('/users', {
      requestSchema: stdRequestSchema({
        body: z.object({ name: z.string() }),
      }),
      handler: (ctx) => {
        return ctx.res.json({ success: true });
      },
    });
    const { fetchHandler } = await app.start();

    const response = await fetchHandler(
      new Request('http://localhost/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 123 }), // invalid type
      }),
    );

    expect(response.status).toBe(400);

    const body = await response.json();
    expect(body).toEqual({
      error: {
        type: 'BAD_REQUEST',
        message: 'Request validation failed',
      },
    });
  });

  test('validates content body with explicit parseType', async () => {
    const onRequestValidationFailure = vi.fn();

    const app = createKori({
      ...enableStdRequestValidation({ onRequestValidationFailure }),
    }).post('/raw', {
      requestSchema: stdRequestSchema({
        body: {
          content: {
            'application/json': {
              schema: z.string(),
              parseType: 'text',
            },
          },
        },
      }),
      handler: (ctx) => {
        const body = ctx.req.validatedBody();
        if (body.mediaType === 'application/json') {
          return ctx.res.json({
            success: true,
            rawBody: body.value,
          });
        } else {
          expect.fail('Invalid media type');
        }
      },
    });
    const { fetchHandler } = await app.start();

    const response = await fetchHandler(
      new Request('http://localhost/raw', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: '{"name":"John"}',
      }),
    );

    expect(onRequestValidationFailure).not.toHaveBeenCalled();
    expect(response.status).toBe(200);

    const body = await response.json();
    // parseType: 'text' means the body is parsed as string, not JSON object
    expect(body).toEqual({
      success: true,
      rawBody: '{"name":"John"}',
    });
  });
});
