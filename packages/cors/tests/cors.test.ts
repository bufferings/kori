import { createKori, type KoriOptions, type Logger, type WrapRequest } from '@korix/kori';
import { describe, expect, test } from 'vitest';

import { cors, type CorsOptions } from '../src/index.js';

const silent: Logger = { debug() {}, info() {}, warn() {}, error() {}, child: () => silent };
const ORIGIN = 'https://app.example.com';

/** An app with cors() and a few routes; returns its fetch and the paths whose handlers ran. */
async function serve(options?: CorsOptions, extra: Partial<KoriOptions> = {}) {
  const ran: string[] = [];
  const app = createKori({ logger: () => silent, wrapRequest: cors(options), ...extra });
  app.get('/items', (ctx) => {
    ran.push('GET /items');
    return ctx.res.json([], 200, { vary: 'Accept-Encoding', 'x-total': '0' });
  });
  app.options('/items', (ctx) => {
    ran.push('OPTIONS /items');
    return ctx.res.empty(204, { allow: 'GET, OPTIONS' });
  });
  app.get('/boom', () => {
    throw new Error('boom');
  });
  app.get('/immutable', () => {
    ran.push('GET /immutable');
    return immutable();
  });
  const server = await app.ready();
  const fetch = (path: string, init?: RequestInit) => server.fetch(new Request(`http://localhost${path}`, init));
  return { fetch, ran };
}

/** A Response whose headers cannot be changed (like one returned by fetch()). */
function immutable(): Response {
  const r = Response.redirect('https://example.com/elsewhere', 302);
  expect(() => r.headers.set('x', '1')).toThrow();
  return r;
}

const preflight = (origin: string, headers: Record<string, string> = {}): RequestInit => ({
  method: 'OPTIONS',
  headers: { origin, 'access-control-request-method': 'POST', ...headers },
});
const corsHeaders = (r: Response) => [...r.headers.keys()].filter((k) => k.startsWith('access-control-'));

describe('preflight', () => {
  test('defaults: 204, any origin, default methods, requested headers echoed; no route runs', async () => {
    const { fetch, ran } = await serve();
    const r = await fetch('/items', preflight(ORIGIN, { 'access-control-request-headers': 'content-type, x-id' }));
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(r.headers.get('access-control-allow-methods')).toBe('GET, HEAD, PUT, PATCH, POST, DELETE');
    expect(r.headers.get('access-control-allow-headers')).toBe('content-type, x-id');
    expect(r.headers.get('vary')).toBe('Access-Control-Request-Headers');
    expect(r.headers.has('access-control-allow-credentials')).toBe(false);
    expect(r.headers.has('access-control-max-age')).toBe(false);
    expect(r.headers.has('allow')).toBe(false);
    expect(await r.text()).toBe('');
    expect(ran).toEqual([]);
  });

  test('no Access-Control-Request-Headers and no allowHeaders: no Allow-Headers', async () => {
    const { fetch } = await serve();
    const r = await fetch('/items', preflight(ORIGIN));
    expect(r.headers.has('access-control-allow-headers')).toBe(false);
    expect(r.headers.has('vary')).toBe(false);
  });

  test('is answered also for a path no route matches', async () => {
    const { fetch } = await serve();
    const r = await fetch('/nowhere', preflight(ORIGIN));
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
  });

  test('options: methods, allowHeaders, maxAge, credentials', async () => {
    const { fetch } = await serve({
      origin: ORIGIN,
      methods: ['GET', 'POST'],
      allowHeaders: ['content-type', 'authorization'],
      credentials: true,
      maxAge: 600,
    });
    const r = await fetch('/items', preflight(ORIGIN, { 'access-control-request-headers': 'x-other' }));
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(r.headers.get('access-control-allow-methods')).toBe('GET, POST');
    expect(r.headers.get('access-control-allow-headers')).toBe('content-type, authorization');
    expect(r.headers.get('access-control-allow-credentials')).toBe('true');
    expect(r.headers.get('access-control-max-age')).toBe('600');
    expect(r.headers.get('vary')).toBe('Origin');
  });

  test('maxAge 0 is sent', async () => {
    const { fetch } = await serve({ maxAge: 0 });
    expect((await fetch('/items', preflight(ORIGIN))).headers.get('access-control-max-age')).toBe('0');
  });

  test('a disallowed origin gets 204 without CORS headers, and no route runs', async () => {
    const { fetch, ran } = await serve({ origin: ORIGIN, credentials: true, maxAge: 5 });
    const r = await fetch('/items', preflight('https://evil.example'));
    expect(r.status).toBe(204);
    expect(corsHeaders(r)).toEqual([]);
    expect(r.headers.get('vary')).toBe('Origin');
    expect(ran).toEqual([]);
  });

  test('an OPTIONS request that is not a preflight runs the options route (and gets the CORS headers)', async () => {
    const { fetch, ran } = await serve();
    const r = await fetch('/items', { method: 'OPTIONS', headers: { origin: ORIGIN } });
    expect(r.status).toBe(204);
    expect(r.headers.get('allow')).toBe('GET, OPTIONS');
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(r.headers.has('access-control-allow-methods')).toBe(false);
    expect(ran).toEqual(['OPTIONS /items']);
  });

  test('an OPTIONS request with Access-Control-Request-Method but no Origin is not a preflight', async () => {
    const { fetch, ran } = await serve();
    const r = await fetch('/items', { method: 'OPTIONS', headers: { 'access-control-request-method': 'POST' } });
    expect(r.headers.get('allow')).toBe('GET, OPTIONS');
    expect(corsHeaders(r)).toEqual([]);
    expect(ran).toEqual(['OPTIONS /items']);
  });
});

describe('other requests', () => {
  test("without Origin and with origin '*': the response is passed through untouched (same object)", async () => {
    const inner: WrapRequest = () => Promise.resolve(sent);
    const sent = new Response('x', { headers: { vary: 'Accept' } });
    const app = createKori({ logger: () => silent, wrapRequest: [cors(), inner] });
    app.get('/', (ctx) => ctx.res.text('unused'));
    const server = await app.ready();
    const r = await server.fetch(new Request('http://localhost/'));
    expect(r).toBe(sent);
    expect(r.headers.get('vary')).toBe('Accept');
  });

  test('without Origin, when the answer depends on the origin: only Vary: Origin is added', async () => {
    const options: CorsOptions[] = [
      { origin: ORIGIN },
      { origin: [ORIGIN] },
      { origin: () => true },
      { origin: ORIGIN, credentials: true },
    ];
    for (const o of options) {
      const { fetch, ran } = await serve({ ...o, exposeHeaders: ['x-total'] });
      const r = await fetch('/items');
      expect(r.status).toBe(200);
      expect(r.headers.get('vary')).toBe('Accept-Encoding, Origin');
      expect(corsHeaders(r)).toEqual([]);
      expect(await r.json()).toEqual([]);
      expect(ran).toEqual(['GET /items']);
      const immutableResponse = await fetch('/immutable');
      expect(immutableResponse.headers.get('vary')).toBe('Origin');
    }
  });

  test('a response with a status below 200 (e.g. 101) is passed through unchanged', async () => {
    const upgrade = { status: 101, headers: new Headers({ upgrade: 'websocket' }) } as unknown as Response;
    const inner: WrapRequest = () => Promise.resolve(upgrade);
    for (const options of [{}, { origin: ORIGIN, credentials: true }]) {
      const app = createKori({ logger: () => silent, wrapRequest: [cors(options), inner] });
      app.get('/ws', (ctx) => ctx.res.text('unused'));
      const server = await app.ready();
      for (const headers of [{ origin: ORIGIN }, {}] as Record<string, string>[]) {
        const r = await server.fetch(new Request('http://localhost/ws', { headers }));
        expect(r).toBe(upgrade);
        expect([...r.headers.keys()]).toEqual(['upgrade']);
      }
    }
  });

  test("defaults: Allow-Origin '*', no Vary: Origin, the route's headers and body kept", async () => {
    const { fetch, ran } = await serve();
    const r = await fetch('/items', { headers: { origin: ORIGIN } });
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(r.headers.get('vary')).toBe('Accept-Encoding');
    expect(r.headers.get('x-total')).toBe('0');
    expect(r.headers.has('access-control-allow-credentials')).toBe(false);
    expect(r.headers.has('access-control-expose-headers')).toBe(false);
    expect(r.headers.has('access-control-allow-methods')).toBe(false);
    expect(await r.json()).toEqual([]);
    expect(ran).toEqual(['GET /items']);
  });

  test('a specific origin is sent back, and Vary: Origin is appended to the existing Vary', async () => {
    const { fetch } = await serve({ origin: ORIGIN, exposeHeaders: ['x-total', 'x-page'] });
    const r = await fetch('/items', { headers: { origin: ORIGIN } });
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(r.headers.get('access-control-expose-headers')).toBe('x-total, x-page');
    expect(r.headers.get('vary')).toBe('Accept-Encoding, Origin');
  });

  test('Vary: Origin is not added twice, nor next to Vary: *', async () => {
    for (const existing of ['origin', 'Accept, Origin', '*']) {
      const app = createKori({ logger: () => silent, wrapRequest: cors({ origin: ORIGIN }) });
      app.get('/', (ctx) => ctx.res.text('x', 200, { vary: existing }));
      const server = await app.ready();
      const r = await server.fetch(new Request('http://localhost/', { headers: { origin: ORIGIN } }));
      expect(r.headers.get('vary')).toBe(existing);
    }
  });

  test('a list of origins matches exactly', async () => {
    const { fetch } = await serve({ origin: [ORIGIN, 'https://admin.example.com'] });
    const admin = await fetch('/items', { headers: { origin: 'https://admin.example.com' } });
    expect(admin.headers.get('access-control-allow-origin')).toBe('https://admin.example.com');
    const other = await fetch('/items', { headers: { origin: 'https://app.example.com.evil' } });
    expect(other.status).toBe(200);
    expect(corsHeaders(other)).toEqual([]);
    expect(other.headers.get('vary')).toBe('Accept-Encoding, Origin');
  });

  test('a predicate decides, and its origin is sent back', async () => {
    const seen: string[] = [];
    const { fetch } = await serve({ origin: (o) => (seen.push(o), o.endsWith('.example.com')) });
    const ok = await fetch('/items', { headers: { origin: 'https://x.example.com' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://x.example.com');
    const no = await fetch('/items', { headers: { origin: 'https://x.example.org' } });
    expect(corsHeaders(no)).toEqual([]);
    expect(seen).toEqual(['https://x.example.com', 'https://x.example.org']);
  });

  test("credentials with origin '*' (also the default) throws when cors() is called", () => {
    expect(() => cors({ credentials: true })).toThrow(/credentials: true needs an explicit origin/);
    expect(() => cors({ origin: '*', credentials: true })).toThrow(TypeError);
    expect(() => cors({ origin: ORIGIN, credentials: true })).not.toThrow();
    expect(() => cors({ credentials: false })).not.toThrow();
  });

  test('credentials with an explicit origin: only that origin is sent back, with Allow-Credentials', async () => {
    const { fetch } = await serve({ origin: ORIGIN, credentials: true });
    const r = await fetch('/items', { headers: { origin: ORIGIN } });
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(r.headers.get('access-control-allow-credentials')).toBe('true');
    expect(r.headers.get('vary')).toBe('Accept-Encoding, Origin');
    for (const other of ['https://evil.example', 'null']) {
      expect(corsHeaders(await fetch('/items', { headers: { origin: other } }))).toEqual([]);
      expect(corsHeaders(await fetch('/items', preflight(other)))).toEqual([]);
    }
  });

  test("Origin 'null' matches only when listed; a predicate decides itself", async () => {
    for (const origin of ['null', [ORIGIN, 'null']]) {
      const { fetch } = await serve({ origin, credentials: true });
      const r = await fetch('/items', { headers: { origin: 'null' } });
      expect(r.headers.get('access-control-allow-origin')).toBe('null');
      expect(r.headers.get('access-control-allow-credentials')).toBe('true');
    }
    const { fetch: listed } = await serve({ origin: [ORIGIN] });
    expect(corsHeaders(await listed('/items', { headers: { origin: 'null' } }))).toEqual([]);
    const { fetch: decided } = await serve({ origin: (o) => o === 'null' });
    const r = await decided('/items', { headers: { origin: 'null' } });
    expect(r.headers.get('access-control-allow-origin')).toBe('null');
  });

  test('configured origins are normalized: scheme and host lowercased, trailing slash removed', async () => {
    for (const origin of ['HTTPS://App.Example.com/', ['https://other.example', 'https://app.example.COM/']]) {
      const { fetch } = await serve({ origin });
      const r = await fetch('/items', { headers: { origin: ORIGIN } });
      expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      const pre = await fetch('/items', preflight(ORIGIN));
      expect(pre.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    }
  });

  test("Kori's 404 and 500 answers get the headers too", async () => {
    const { fetch } = await serve({ origin: ORIGIN });
    const missing = await fetch('/missing', { headers: { origin: ORIGIN } });
    expect(missing.status).toBe(404);
    expect(missing.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const boom = await fetch('/boom', { headers: { origin: ORIGIN } });
    expect(boom.status).toBe(500);
    expect(boom.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await boom.json()).toEqual({ error: 'Internal Server Error' });
  });

  test('works on a response whose headers are immutable', async () => {
    const { fetch, ran } = await serve();
    const r = await fetch('/immutable', { headers: { origin: ORIGIN } });
    expect(ran).toEqual(['GET /immutable']);
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('https://example.com/elsewhere');
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
  });

  test('HEAD keeps its empty body and gets the headers', async () => {
    const { fetch } = await serve({ origin: ORIGIN });
    const r = await fetch('/items', { method: 'HEAD', headers: { origin: ORIGIN } });
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await r.text()).toBe('');
  });
});

describe('in a wrapRequest array', () => {
  test('as the outer wrapper it answers preflights before inner wrappers run, and decorates their answers', async () => {
    const seen: string[] = [];
    const inner: WrapRequest = async (request, run) => {
      seen.push(request.method);
      const r = await run();
      return new Response(r.body, { status: r.status, headers: { 'x-inner': '1' } });
    };
    const app = createKori({ logger: () => silent, wrapRequest: [cors({ origin: ORIGIN }), inner] });
    app.get('/', (ctx) => ctx.res.text('ok'));
    const server = await app.ready();
    const pre = await server.fetch(new Request('http://localhost/', preflight(ORIGIN)));
    expect(pre.status).toBe(204);
    const r = await server.fetch(new Request('http://localhost/', { headers: { origin: ORIGIN } }));
    expect(r.headers.get('x-inner')).toBe('1');
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(seen).toEqual(['GET']);
  });
});
