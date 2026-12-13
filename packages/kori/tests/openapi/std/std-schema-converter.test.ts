import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { createKoriSchema } from '../../../src/index.js';

import { createStdSchemaConverter } from '../../../src/openapi/std/std-schema-converter.js';

const converter = createStdSchemaConverter();
const toKoriSchema = (definition: unknown) => createKoriSchema({ provider: 'standard-schema', definition }) as any;

describe('createStdSchemaConverter', () => {
  test('describes the input side when asked, so defaulted fields are optional', () => {
    const schema = toKoriSchema(z.object({ title: z.string(), done: z.boolean().default(false) }));

    expect(converter.convert({ schema, io: 'input' })?.required).toEqual(['title']);
    expect(converter.convert({ schema, io: 'output' })?.required).toEqual(['title', 'done']);
  });

  test('defaults to the output side', () => {
    const schema = toKoriSchema(z.object({ done: z.boolean().default(false) }));

    expect(converter.convert({ schema })?.required).toEqual(['done']);
  });

  test('converts a transform on the input side', () => {
    const schema = toKoriSchema(z.object({ limit: z.string().transform(Number) }));

    expect(converter.convert({ schema, io: 'input' })?.properties).toEqual({ limit: { type: 'string' } });
    expect(converter.convert({ schema, io: 'output' })).toBeUndefined();
  });
});
