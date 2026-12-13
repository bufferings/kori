import { describe, expect, test } from 'vitest';

import { serializeError } from '../src/index.js';

describe('serializeError()', () => {
  test('name, message, stack and own enumerable props', () => {
    const e = Object.assign(new RangeError('bad'), { code: 'E_BAD', status: 400 });
    expect(serializeError(e)).toEqual({
      name: 'RangeError',
      message: 'bad',
      stack: e.stack,
      code: 'E_BAD',
      status: 400,
    });
  });

  test('custom subclass name', () => {
    class DbError extends Error {
      override name = 'DbError';
    }
    expect(serializeError(new DbError('x'))).toMatchObject({ name: 'DbError', message: 'x' });
  });

  test('cause is serialized recursively; non-Error causes are kept', () => {
    const root = new Error('root');
    const e = new Error('top', { cause: new Error('mid', { cause: root }) });
    expect(serializeError(e)).toMatchObject({
      message: 'top',
      cause: { name: 'Error', message: 'mid', cause: { message: 'root', stack: root.stack } },
    });
    expect(serializeError(new Error('x', { cause: { code: 1 } }))).toMatchObject({ cause: { code: 1 } });
  });

  test('cause cycles do not loop', () => {
    const a = new Error('a');
    const b = new Error('b', { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(serializeError(a)).toMatchObject({ message: 'a', cause: { message: 'b', cause: '[Circular]' } });
    const self = new Error('self');
    (self as { cause?: unknown }).cause = self;
    expect(serializeError(self)).toMatchObject({ message: 'self', cause: '[Circular]' });
  });

  test('non-Error values pass through', () => {
    const obj = { code: 404 };
    expect(serializeError('s')).toBe('s');
    expect(serializeError(obj)).toBe(obj);
    expect(serializeError(null)).toBeNull();
    expect(serializeError(undefined)).toBeUndefined();
  });

  test('the result is JSON-safe', () => {
    const json = JSON.stringify(serializeError(new Error('x', { cause: new Error('y') })));
    expect(JSON.parse(json)).toMatchObject({ message: 'x', cause: { message: 'y' } });
  });
});
