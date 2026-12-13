// Smoke tests: each example's app runs through (await app.ready()).fetch, without a server.
import { describe, expect, test } from 'vitest';

const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
const get = (path: string, headers: Record<string, string> = {}) => new Request(`http://localhost${path}`, { headers });

describe('getting-started', async () => {
  const { app } = await import('../src/getting-started.js');
  const server = await app.ready();

  test('GET /hello', async () => {
    const res = await server.fetch(get('/hello'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: 'Hello, Kori!' });
  });

  test('POST /users: 201 with a valid body, 400 with an invalid one', async () => {
    const created = await server.fetch(json('/users', { name: 'Kori', age: 1 }));
    expect(created.status).toBe(201);
    const user = (await created.json()) as { id: string; name: string };
    expect(user).toMatchObject({ name: 'Kori', age: 1 });
    expect(await (await server.fetch(get(`/users/${user.id}`))).json()).toEqual(user);

    const invalid = await server.fetch(json('/users', { name: '', age: 'x' }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: 'Invalid body', in: 'body' });
  });

  test('GET /users/:id answers 404 for an unknown user; the OpenAPI document lists the routes', async () => {
    expect((await server.fetch(get('/users/nobody'))).status).toBe(404);
    const doc = (await (await server.fetch(get('/openapi.json'))).json()) as { paths: Record<string, unknown> };
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/hello', '/users', '/users/{id}']));
    expect((await server.fetch(get('/docs'))).status).toBe(200);
  });
});

describe('routes-module', async () => {
  const { app } = await import('../src/routes-module/main.js');
  const server = await app.ready();

  test('routes from each module run the chain of the value they were attached to', async () => {
    expect(await (await server.fetch(get('/api/users/u1'))).json()).toEqual({ id: 'u1', name: 'Mitz' });
    expect((await server.fetch(get('/api/me'))).status).toBe(401);
    const me = await server.fetch(get('/api/me', { 'x-user-id': 'u1' }));
    expect(await me.json()).toMatchObject({ userId: 'u1', requestId: expect.any(String) });
  });
});

describe('advanced-usage', async () => {
  const { app } = await import('../src/advanced-usage.js');
  const server = await app.ready();
  const user = { 'x-user-id': 'u1' };

  test('public health, guarded projects, can.fail, onError, HttpError, notFound', async () => {
    const health = await server.fetch(get('/health', { 'x-request-id': 'r1' }));
    expect(health.headers.get('x-request-id')).toBe('r1');
    expect(await health.json()).toEqual({ status: 'ok', requestId: 'r1' });

    expect((await server.fetch(get('/orgs/acme/projects'))).status).toBe(401);
    expect(await (await server.fetch(get('/orgs/acme/projects', user))).json()).toEqual([
      { id: 'p1', org: 'acme', name: 'Kori' },
    ]);
    const missing = await server.fetch(get('/orgs/other/projects/p1', user));
    expect([missing.status, await missing.json()]).toEqual([404, { error: 'No project p1 in other' }]);

    const created = await server.fetch(json('/orgs/acme/projects', { name: 'Docs' }, user));
    expect(created.status).toBe(201);
    const invalid = await server.fetch(json('/orgs/acme/projects', { name: '' }, user));
    expect(await invalid.json()).toMatchObject({ error: 'Invalid body', in: 'body' });

    const forbidden = await server.fetch(
      new Request('http://localhost/orgs/acme/projects/p1', { method: 'DELETE', headers: user }),
    );
    expect([forbidden.status, await forbidden.json()]).toEqual([
      403,
      { error: 'Only admin can delete projects', userId: 'u1' },
    ]);

    for (let i = 0; i < 10; i++) {
      await server.fetch(json('/orgs/acme/projects', { name: `p${i}` }, user));
    }
    const full = await server.fetch(json('/orgs/acme/projects', { name: 'one more' }, user));
    expect([full.status, await full.json()]).toEqual([409, { error: 'This demo keeps at most 10 projects' }]);

    const notFound = await server.fetch(get('/nope'));
    expect([notFound.status, await notFound.json()]).toEqual([404, { error: 'No route for GET /nope' }]);
  });

  test('CORS preflight is answered by the wrapper', async () => {
    const preflight = await server.fetch(
      new Request('http://localhost/orgs/acme/projects', {
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'POST' },
      }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });
});
