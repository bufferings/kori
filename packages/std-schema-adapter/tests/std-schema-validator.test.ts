import { type StandardSchema } from '@korix/kori';
import { type } from 'arktype';
import * as v from 'valibot';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { stdSchemaValidator } from '../src/index.js';

const validator = stdSchemaValidator();

/** A hand-written Standard Schema whose validate returns `result` (sync, or async when `async`). */
const custom = (result: unknown, async = false): StandardSchema =>
  ({
    '~standard': { version: 1, vendor: 'custom', validate: () => (async ? Promise.resolve(result) : result) },
  }) as StandardSchema;

describe('stdSchemaValidator', () => {
  test.each([
    ['zod', z.object({ name: z.string(), tags: z.array(z.string()) })],
    ['valibot', v.object({ name: v.string(), tags: v.array(v.string()) })],
    ['arktype', type({ name: 'string', tags: 'string[]' })],
  ])('%s: a valid value is ok with the schema output', async (_, schema) => {
    const value = { name: 'a', tags: ['x'] };
    expect(await validator.validate(schema, value)).toEqual({ ok: true, value });
  });

  test.each([
    ['zod', z.object({ items: z.array(z.object({ id: z.number() })) })],
    ['valibot', v.object({ items: v.array(v.object({ id: v.number() })) })],
    ['arktype', type({ items: type({ id: 'number' }).array() })],
  ])('%s: issues carry a message and a path of plain keys', async (_, schema) => {
    const r = await validator.validate(schema, { items: [{ id: 1 }, { id: 'x' }] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues).toHaveLength(1);
      expect(r.issues[0]?.message).toEqual(expect.any(String));
      expect(r.issues[0]?.path).toEqual(['items', 1, 'id']);
    }
  });

  test('the output is the schema output (transforms, defaults, stripped keys)', async () => {
    const zs = z.object({ n: z.string().transform(Number), d: z.number().default(5) });
    expect(await validator.validate(zs, { n: '3', extra: true })).toEqual({ ok: true, value: { n: 3, d: 5 } });
    const vs = v.object({ n: v.pipe(v.string(), v.transform(Number)), d: v.optional(v.number(), 5) });
    expect(await validator.validate(vs, { n: '3', extra: true })).toEqual({ ok: true, value: { n: 3, d: 5 } });
  });

  test('async schemas', async () => {
    const zs = z.string().refine(async (s) => Promise.resolve(s === 'ok'), 'not ok');
    expect(await validator.validate(zs, 'ok')).toEqual({ ok: true, value: 'ok' });
    expect(await validator.validate(zs, 'no')).toEqual({ ok: false, issues: [{ message: 'not ok', path: [] }] });
    const vs = v.pipeAsync(
      v.string(),
      v.checkAsync(async (s) => Promise.resolve(s === 'ok'), 'not ok'),
    );
    expect(await validator.validate(vs, 'ok')).toEqual({ ok: true, value: 'ok' });
    expect(await validator.validate(vs, 'no')).toEqual({ ok: false, issues: [{ message: 'not ok' }] });
  });

  test.each([false, true])('a sync or async validate result is accepted (async: %s)', async (async) => {
    expect(await validator.validate(custom({ value: 1 }, async), 0)).toEqual({ ok: true, value: 1 });
    const failed = custom({ issues: [{ message: 'm' }] }, async);
    expect(await validator.validate(failed, 0)).toEqual({ ok: false, issues: [{ message: 'm' }] });
  });

  test('path segments: keys, { key } objects and symbols become plain keys; other issue fields are dropped', async () => {
    const sym = Symbol('s');
    const schema = custom({
      issues: [
        { message: 'a', path: ['x', 0, { key: 'y' }, { key: 2 }], extra: 1 },
        { message: 'b', path: [sym, { key: sym }] },
        { message: 'c' },
      ],
    });
    expect(await validator.validate(schema, null)).toEqual({
      ok: false,
      issues: [
        { message: 'a', path: ['x', 0, 'y', 2] },
        { message: 'b', path: ['Symbol(s)', 'Symbol(s)'] },
        { message: 'c' },
      ],
    });
  });

  test('a thenable (e.g. a Promise from another realm) is awaited, not taken as a sync result', async () => {
    // A Promise from another realm (vm, iframe) is not `instanceof Promise`; a plain thenable stands in for it.
    const schemas = [
      {
        '~standard': {
          version: 1,
          vendor: 'c',
          validate: () => ({ then: (ok: (r: unknown) => void) => ok({ issues: [{ message: 'bad' }] }) }),
        },
      },
    ] as unknown as StandardSchema[];
    for (const schema of schemas) {
      expect(await validator.validate(schema, 0)).toEqual({ ok: false, issues: [{ message: 'bad' }] });
    }
  });

  test('an empty issues array is still a failure', async () => {
    expect(await validator.validate(custom({ issues: [] }), 0)).toEqual({ ok: false, issues: [] });
  });

  test('an error thrown by the schema propagates', async () => {
    const schema = {
      '~standard': {
        version: 1,
        vendor: 'x',
        validate: () => {
          throw new Error('boom');
        },
      },
    } as const satisfies StandardSchema;
    await expect(validator.validate(schema, 0)).rejects.toThrow('boom');
  });
});
