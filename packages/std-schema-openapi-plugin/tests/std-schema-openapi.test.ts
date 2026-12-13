import { createKori, type Logger, type StandardSchema } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { type } from 'arktype';
import * as v from 'valibot';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { stdSchemaConverter, stdSchemaOpenApi } from '../src/index.js';

const info = { title: 'T', version: '1' };

describe('stdSchemaConverter', () => {
  const converter = stdSchemaConverter();

  test('zod: Standard JSON Schema draft 2020-12, input and output forms', () => {
    const schema = z.object({ a: z.string(), d: z.number().default(1) });
    expect(converter.toJsonSchema(schema, 'input')).toMatchObject({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      required: ['a'],
    });
    expect(converter.toJsonSchema(schema, 'output')).toMatchObject({ required: ['a', 'd'] });
  });

  test('arktype: Standard JSON Schema', () => {
    expect(converter.toJsonSchema(type({ a: 'string' }), 'output')).toMatchObject({
      type: 'object',
      properties: { a: { type: 'string' } },
      required: ['a'],
    });
  });

  test('valibot (no Standard JSON Schema): undefined', () => {
    expect(converter.toJsonSchema(v.object({ a: v.string() }), 'input')).toBeUndefined();
  });

  test('a conversion that throws: undefined', () => {
    expect(converter.toJsonSchema(z.date(), 'output')).toBeUndefined();
    const throwing = {
      '~standard': {
        version: 1 as const,
        vendor: 'x',
        validate: (value: unknown) => ({ value }),
        jsonSchema: {
          input: () => {
            throw new Error('no');
          },
          output: () => ({}),
        },
      },
    };
    expect(converter.toJsonSchema(throwing as StandardSchema, 'input')).toBeUndefined();
    expect(converter.toJsonSchema(throwing as StandardSchema, 'output')).toEqual({});
  });
});

describe('stdSchemaOpenApi', () => {
  test('serves the document with the Standard JSON Schema converter; valibot schemas become {} with a warn', async () => {
    const warns: string[] = [];
    const logger: Logger = {
      debug: () => {},
      info: () => {},
      warn: (msg) => void warns.push(msg),
      error: () => {},
      child: () => logger,
    };
    const app = createKori({ validator: stdSchemaValidator(), logger: () => logger }).applyPlugin(
      stdSchemaOpenApi({ info, path: '/spec.json' }),
    );
    app.post('/z', {
      requestSchema: { body: z.object({ name: z.string() }) },
      responseSchema: { '201': type({ id: 'string' }) },
      handler: (ctx) => ctx.res.json({ id: 'x' }, 201),
    });
    app.post('/v', { requestSchema: { body: v.object({ name: v.string() }) }, handler: (ctx) => ctx.res.text('x') });
    const server = await app.ready();
    const doc = (await (await server.fetch(new Request('http://localhost/spec.json'))).json()) as {
      paths: Record<string, Record<string, { requestBody?: unknown; responses: Record<string, unknown> }>>;
    };
    expect(doc.paths['/z']?.post?.requestBody).toEqual({
      required: true,
      content: {
        'application/json': {
          schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
        },
      },
    });
    expect(doc.paths['/z']?.post?.responses['201']).toMatchObject({
      description: 'Created',
      content: { 'application/json': { schema: { properties: { id: { type: 'string' } } } } },
    });
    expect(doc.paths['/v']?.post?.requestBody).toEqual({
      required: true,
      content: { 'application/json': { schema: {} } },
    });
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain('POST /v');
  });
});
