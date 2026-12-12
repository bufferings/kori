import { describe, test, expect } from 'vitest';

import { createKoriResponse, resetKoriResponse } from '../../src/context/response.js';

describe('resetKoriResponse', () => {
  test('discards status, headers, cookies and body', async () => {
    const res = createKoriResponse()
      .status(201)
      .setHeader('x-custom', '1')
      .setHeader('content-type', 'text/csv')
      .setCookie('session', 'abc')
      .text('a,b');

    resetKoriResponse(res);

    expect(res.isReady()).toBe(false);
    expect(res.getBody()).toBeUndefined();
    expect(res.getHeader('x-custom')).toBeUndefined();

    const built = res.internalError().build();
    expect(built.status).toBe(500);
    expect([...built.headers.keys()]).toEqual(['content-type']);
    expect(built.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await built.json()).toEqual({ error: { type: 'INTERNAL_SERVER_ERROR', message: 'Internal Server Error' } });
  });

  test('returns to the default status', () => {
    const res = createKoriResponse().status(418).json({});
    resetKoriResponse(res);
    expect(res.json({}).getStatus()).toBe(200);
  });

  test('cancels a discarded stream body', async () => {
    let cancelled = false;
    const stream = new ReadableStream({
      cancel() {
        cancelled = true;
      },
    });
    const res = createKoriResponse().stream(stream);

    resetKoriResponse(res);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(cancelled).toBe(true);
    expect(res.isStream()).toBe(false);
  });

  test('throws after the response has been built', () => {
    const res = createKoriResponse().text('x');
    res.build();
    expect(() => resetKoriResponse(res)).toThrow(/built/);
  });
});
