import { describe, test, expect, vi } from 'vitest';

import { buildDefaultErrorBody, createKoriErrorBodyBuilder } from '../../src/context/error-body.js';
import { createKoriResponse } from '../../src/context/response.js';
import { createLoggerStub } from '../test-utils.js';

const info = { status: 404, type: 'NOT_FOUND', message: 'Not Found', code: 'C' } as const;

describe('buildDefaultErrorBody', () => {
  test('builds { error: { type, message, ...extra } } without status', () => {
    expect(buildDefaultErrorBody(info)).toEqual({ error: { type: 'NOT_FOUND', message: 'Not Found', code: 'C' } });
  });
});

describe('createKoriErrorBodyBuilder', () => {
  test('uses the default body without a formatter', () => {
    const build = createKoriErrorBodyBuilder({});
    expect(build(info)).toEqual(buildDefaultErrorBody(info));
  });

  test('returns what the formatter returns', () => {
    const build = createKoriErrorBodyBuilder({ formatter: ({ code, message }) => ({ code, message }) });
    expect(build(info)).toEqual({ code: 'C', message: 'Not Found' });
  });

  test('falls back and logs when the formatter throws', () => {
    const logger = createLoggerStub();
    const build = createKoriErrorBodyBuilder({
      formatter: () => {
        throw new Error('bug');
      },
      logger,
    });
    expect(build(info)).toEqual(buildDefaultErrorBody(info));
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  test('falls back and logs when the formatter returns undefined', () => {
    const logger = createLoggerStub();
    const build = createKoriErrorBodyBuilder({ formatter: () => undefined, logger });
    expect(build(info)).toEqual(buildDefaultErrorBody(info));
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  test('falls back and logs when the formatter returns a Promise, without an unhandled rejection', async () => {
    const logger = createLoggerStub();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const build = createKoriErrorBodyBuilder({ formatter: () => Promise.reject(new Error('async bug')), logger });
      expect(build(info)).toEqual(buildDefaultErrorBody(info));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledTimes(1);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  test('falls back when the formatter returns a thenable whose then throws', () => {
    const build = createKoriErrorBodyBuilder({
      formatter: () => ({
        // eslint-disable-next-line unicorn/no-thenable
        then: () => {
          throw new Error('bad thenable');
        },
      }),
    });
    expect(build(info)).toEqual(buildDefaultErrorBody(info));
  });
});

describe('createKoriResponse({ buildErrorBody })', () => {
  test('error helpers use the builder', async () => {
    const buildErrorBody = vi.fn(() => ({ custom: true }));
    const res = createKoriResponse({ buildErrorBody }).timeout({ message: 'slow', details: 1 }).build();

    expect(res.status).toBe(408);
    expect(await res.json()).toEqual({ custom: true });
    expect(buildErrorBody).toHaveBeenCalledWith({ status: 408, type: 'TIMEOUT', message: 'slow', details: 1 });
  });
});
