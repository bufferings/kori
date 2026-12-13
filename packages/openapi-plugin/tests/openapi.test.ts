import { createKori, type Logger, type RouteInfo, type StandardSchema, withResponses } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { Validator } from '@seriousme/openapi-schema-validator';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { buildOpenApiDocument, openApi, type OpenApiOptions, type SchemaConverter } from '../src/index.js';

import { toOpenApiPath } from '../src/openapi.js';

type JsonSchemaCapable = {
  '~standard': { jsonSchema?: Record<'input' | 'output', (o: { target: string }) => object> };
};
/** A converter for the tests (the real one is @korix/std-schema-openapi-plugin, which depends on this package). */
function zodConverter(): SchemaConverter & { calls: number } {
  const c = {
    calls: 0,
    toJsonSchema(schema: StandardSchema, io: 'input' | 'output') {
      c.calls++;
      try {
        return (schema as unknown as JsonSchemaCapable)['~standard'].jsonSchema?.[io]({ target: 'draft-2020-12' });
      } catch {
        return undefined;
      }
    },
  };
  return c;
}

function memoryLogger() {
  const lines: { level: string; msg: string; data?: object }[] = [];
  const logger: Logger = {
    debug: (msg, data) => void lines.push({ level: 'debug', msg, ...(data && { data }) }),
    info: (msg, data) => void lines.push({ level: 'info', msg, ...(data && { data }) }),
    warn: (msg, data) => void lines.push({ level: 'warn', msg, ...(data && { data }) }),
    error: (msg, data) => void lines.push({ level: 'error', msg, ...(data && { data }) }),
    child: () => logger,
  };
  return { lines, factory: () => logger };
}

const info = { title: 'Test API', version: '1.2.3' };
type Doc = {
  openapi: string;
  info: object;
  servers?: object[];
  paths: Record<string, Record<string, Record<string, unknown> & { responses: Record<string, unknown> }>>;
  components?: Record<string, Record<string, unknown>>;
};

/** An app with the plugin and the given routes; returns the served document and the log. */
async function serve(
  register: (app: ReturnType<typeof createKori>) => void,
  options: Partial<OpenApiOptions> = {},
): Promise<{ doc: Doc; lines: ReturnType<typeof memoryLogger>['lines']; fetch: (p: string) => Promise<Response> }> {
  const { lines, factory } = memoryLogger();
  const app = createKori({ validator: stdSchemaValidator(), logger: factory });
  app.applyPlugin(openApi({ info, converter: zodConverter(), ...options }));
  register(app);
  const server = await app.ready();
  const fetch = (p: string) => server.fetch(new Request(`http://localhost${p}`));
  const res = await fetch(options.path ?? '/openapi.json');
  expect(res.status).toBe(200);
  return { doc: (await res.json()) as Doc, lines, fetch };
}

describe('the served document', () => {
  test('an app.options route is emitted as an options operation with its schemas', async () => {
    const { doc } = await serve((app) => {
      app.get('/items', (ctx) => ctx.res.json([]));
      app.options('/items', {
        meta: { openapi: { summary: 'Allowed methods' } },
        responseSchema: { '204': z.undefined() },
        handler: (ctx) => ctx.res.empty(204, { allow: 'GET, OPTIONS' }),
      });
    });
    expect(Object.keys(doc.paths['/items'] ?? {})).toEqual(['get', 'options']);
    const op = doc.paths['/items']?.options;
    expect(op?.summary).toBe('Allowed methods');
    expect(Object.keys(op?.responses ?? {})).toEqual(['204']);
  });

  test('is OpenAPI 3.1 at /openapi.json with info and servers; its own route is not listed', async () => {
    const servers = [{ url: 'https://api.example.com' }];
    const { doc } = await serve((app) => app.get('/ping', (ctx) => ctx.res.text('pong')), { servers });
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(doc.info).toEqual(info);
    expect(doc.servers).toEqual(servers);
    expect(Object.keys(doc.paths)).toEqual(['/ping']);
  });

  test('options.path moves it; routes from every scope are listed, also those registered after the plugin', async () => {
    const { doc, fetch } = await serve(
      (app) => {
        app.get('/a', (ctx) => ctx.res.text('a'));
        app.prefix('/v1').post('/b', (ctx) => ctx.res.text('b'));
      },
      { path: '/docs/spec.json' },
    );
    expect((await fetch('/openapi.json')).status).toBe(404);
    expect(Object.keys(doc.paths)).toEqual(['/a', '/v1/b']);
    expect(Object.keys(doc.paths['/v1/b'] ?? {})).toEqual(['post']);
  });

  test('a route of the same path with another method is listed', async () => {
    const { doc } = await serve((app) => app.post('/openapi.json', (ctx) => ctx.res.text('x')));
    expect(Object.keys(doc.paths['/openapi.json'] ?? {})).toEqual(['post']);
  });

  test('exclude leaves routes out', async () => {
    const { doc } = await serve(
      (app) => {
        app.get('/public', (ctx) => ctx.res.text('a'));
        app.get('/internal/x', { meta: { internal: true }, handler: (ctx) => ctx.res.text('b') });
      },
      { exclude: (r) => r.meta.internal === true },
    );
    expect(Object.keys(doc.paths)).toEqual(['/public']);
  });

  test('meta.openapi === false leaves a route out; other falsy values do not', async () => {
    const { doc } = await serve((app) => {
      app.get('/docs', { meta: { openapi: false }, handler: (ctx) => ctx.res.text('ui') });
      app.post('/docs', (ctx) => ctx.res.text('kept'));
      app.get('/null', { meta: { openapi: null }, handler: (ctx) => ctx.res.text('n') });
      app.get('/zero', { meta: { openapi: 0 }, handler: (ctx) => ctx.res.text('z') });
    });
    expect(Object.keys(doc.paths)).toEqual(['/docs', '/null', '/zero']);
    expect(Object.keys(doc.paths['/docs'] ?? {})).toEqual(['post']);
  });

  test('is built once, at the first request, and cached', async () => {
    const converter = zodConverter();
    const app = createKori({ validator: stdSchemaValidator(), logger: memoryLogger().factory });
    app.applyPlugin(openApi({ info, converter }));
    app.post('/x', { requestSchema: { body: z.object({ a: z.string() }) }, handler: (ctx) => ctx.res.text('x') });
    const server = await app.ready();
    expect(converter.calls).toBe(0);
    const first = await (await server.fetch(new Request('http://localhost/openapi.json'))).text();
    const calls = converter.calls;
    expect(calls).toBeGreaterThan(0);
    const second = await (await server.fetch(new Request('http://localhost/openapi.json'))).text();
    expect(second).toBe(first);
    expect(converter.calls).toBe(calls);
  });

  test('one plugin value applied to two apps documents each app', async () => {
    const plugin = openApi({ info, converter: zodConverter() });
    const docOf = async (path: string) => {
      const app = createKori({ logger: memoryLogger().factory });
      app.applyPlugin(plugin);
      app.get(path, (ctx) => ctx.res.text('x'));
      const server = await app.ready();
      return (await (await server.fetch(new Request('http://localhost/openapi.json'))).json()) as Doc;
    };
    expect(Object.keys((await docOf('/one')).paths)).toEqual(['/one']);
    expect(Object.keys((await docOf('/two')).paths)).toEqual(['/two']);
  });

  test('is a valid OpenAPI 3.1 document', async () => {
    const Item = z.object({ id: z.string(), tags: z.array(z.string()) }).meta({ id: 'Item' });
    const { doc } = await serve(
      (app) => {
        const authed = app.onRequest(withResponses(function auth() {}, { '401': z.object({ message: z.string() }) }));
        authed.get('/items/:id', {
          meta: { openapi: { summary: 'Get', tags: ['items'], operationId: 'getItem', security: [{ bearer: [] }] } },
          requestSchema: { params: z.object({ id: z.string() }), query: z.object({ full: z.string().optional() }) },
          responseSchema: { '200': Item, '404': z.object({ message: z.string() }) },
          handler: (ctx) => ctx.res.json({ id: 'x', tags: [] }),
        });
        app.post('/items', {
          requestSchema: { body: Item },
          responseSchema: { '201': Item, '204': z.undefined() },
          handler: (ctx) => ctx.res.json({ id: 'x', tags: [] }, 201),
        });
        app.delete('/items/:id', (ctx) => ctx.res.empty());
      },
      { components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } } },
    );
    const result = await new Validator().validate(doc);
    expect(result.errors).toBeUndefined();
    expect(result.valid).toBe(true);
  });
});

describe('paths and parameters', () => {
  test('toOpenApiPath: names only, for plain, regex and optional params', () => {
    expect(toOpenApiPath('/users/:id')).toEqual({ path: '/users/{id}', params: ['id'] });
    expect(toOpenApiPath('/posts/:date{[0-9]+}/:slug?')).toEqual({
      path: '/posts/{date}/{slug}',
      params: ['date', 'slug'],
    });
    expect(toOpenApiPath('/f/:name{.+\\.png}')).toEqual({ path: '/f/{name}', params: ['name'] });
    expect(toOpenApiPath('/x/:a{\\d{2}}/y')).toEqual({ path: '/x/{a}/y', params: ['a'] });
    expect(toOpenApiPath('/')).toEqual({ path: '/', params: [] });
  });

  test('path params (required) from requestSchema.params; one without a schema is a string', async () => {
    const { doc } = await serve((app) =>
      app.prefix('/org/:org').get('/users/:id{[0-9]+}', {
        requestSchema: { params: z.object({ id: z.string().regex(/^\d+$/) }) },
        handler: (ctx) => ctx.res.text('x'),
      }),
    );
    expect(doc.paths['/org/{org}/users/{id}']?.get?.parameters).toEqual([
      { name: 'org', in: 'path', required: true, schema: { type: 'string' } },
      { name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^\\d+$' } },
    ]);
  });

  test('query params: required from the JSON Schema required list', async () => {
    const { doc } = await serve((app) =>
      app.get('/search', {
        requestSchema: { query: z.object({ q: z.string(), page: z.string().optional() }) },
        handler: (ctx) => ctx.res.text('x'),
      }),
    );
    expect(doc.paths['/search']?.get?.parameters).toEqual([
      { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
      { name: 'page', in: 'query', required: false, schema: { type: 'string' } },
    ]);
  });

  test('a query schema that is a named (hoisted) object still gives its properties', async () => {
    const { doc } = await serve((app) =>
      app.get('/s', {
        requestSchema: { query: z.object({ q: z.string() }).meta({ id: 'SearchQuery' }) },
        handler: (ctx) => ctx.res.text('x'),
      }),
    );
    expect(doc.paths['/s']?.get?.parameters).toEqual([
      { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
    ]);
  });

  test('a route with no parameters has no parameters key', async () => {
    const { doc } = await serve((app) => app.get('/x', (ctx) => ctx.res.text('x')));
    expect(doc.paths['/x']?.get).not.toHaveProperty('parameters');
  });
});

describe('request body and responses', () => {
  test('requestBody: application/json, required, the schema INPUT form', async () => {
    const { doc } = await serve((app) =>
      app.post('/todos', {
        requestSchema: { body: z.object({ title: z.string(), done: z.boolean().default(false) }) },
        handler: (ctx) => ctx.res.text('x'),
      }),
    );
    expect(doc.paths['/todos']?.post?.requestBody).toEqual({
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: { title: { type: 'string' }, done: { type: 'boolean', default: false } },
            required: ['title'],
          },
        },
      },
    });
  });

  test('responses: the OUTPUT form, application/json, with the reason phrase as description', async () => {
    const { doc } = await serve((app) =>
      app.get('/t', {
        responseSchema: { '200': z.object({ done: z.boolean().default(false) }) },
        handler: (ctx) => ctx.res.json({ done: true }),
      }),
    );
    expect(doc.paths['/t']?.get?.responses).toEqual({
      '200': {
        description: 'OK',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: { done: { type: 'boolean', default: false } },
              required: ['done'],
              additionalProperties: false,
            },
          },
        },
      },
    });
  });

  test('step statuses and the route statuses are merged; the route wins on a clash', async () => {
    const stepBody = z.object({ step: z.string() });
    const { doc } = await serve((app) =>
      app.onRequest(withResponses(function auth() {}, { '401': stepBody, '403': stepBody })).get('/r', {
        responseSchema: { '200': z.string(), '403': z.object({ route: z.number() }) },
        handler: (ctx) => ctx.res.json('x'),
      }),
    );
    const responses = doc.paths['/r']?.get?.responses ?? {};
    expect(Object.keys(responses).sort()).toEqual(['200', '401', '403']);
    expect(responses['401']).toMatchObject({
      description: 'Unauthorized',
      content: { 'application/json': { schema: { properties: { step: { type: 'string' } } } } },
    });
    expect(responses['403']).toMatchObject({
      description: 'Forbidden',
      content: { 'application/json': { schema: { properties: { route: { type: 'number' } } } } },
    });
  });

  test('a step-declared status alone documents the route', async () => {
    const { doc } = await serve((app) =>
      app
        .onRequest(withResponses(function auth() {}, { '401': z.object({ message: z.string() }) }))
        .get('/s', (ctx) => ctx.res.text('x')),
    );
    expect(Object.keys(doc.paths['/s']?.get?.responses ?? {})).toEqual(['401']);
  });

  test('204, or a schema accepting only undefined: description only, no content', async () => {
    const { doc, lines } = await serve((app) =>
      app.delete('/d', {
        responseSchema: { '204': z.object({ never: z.string() }), '202': z.undefined() },
        handler: (ctx) => ctx.res.empty(204),
      }),
    );
    expect(doc.paths['/d']?.delete?.responses).toEqual({
      '202': { description: 'Accepted' },
      '204': { description: 'No Content' },
    });
    expect(lines.filter((l) => l.level === 'warn')).toEqual([]);
  });

  test('an optional body is not "only undefined": it keeps its content', async () => {
    const { doc } = await serve((app) =>
      app.get('/o', {
        responseSchema: { '200': z.object({ a: z.string() }).optional() },
        handler: (ctx) => ctx.res.json({ a: 'x' }),
      }),
    );
    expect(doc.paths['/o']?.get?.responses['200']).toHaveProperty('content');
  });

  test('a route with no declared status: default Undocumented', async () => {
    const { doc } = await serve((app) => app.get('/u', (ctx) => ctx.res.text('x')));
    expect(doc.paths['/u']?.get?.responses).toEqual({ default: { description: 'Undocumented' } });
  });

  test('an unknown status code gets a generic description', async () => {
    const { doc } = await serve((app) =>
      app.get('/w', { responseSchema: { '299': z.string() }, handler: (ctx) => ctx.res.json('x', 299) }),
    );
    expect(doc.paths['/w']?.get?.responses['299']).toMatchObject({ description: 'Response' });
  });

  test('a schema the converter cannot convert: {} and one warn naming the route', async () => {
    const { doc, lines } = await serve((app) =>
      app.post('/c', {
        requestSchema: { body: z.object({ at: z.date() }) },
        responseSchema: { '200': z.date() },
        handler: (ctx) => ctx.res.json('x'),
      }),
    );
    const op = doc.paths['/c']?.post;
    expect(op?.requestBody).toEqual({ required: true, content: { 'application/json': { schema: {} } } });
    expect(op?.responses['200']).toEqual({ description: 'OK', content: { 'application/json': { schema: {} } } });
    const warns = lines.filter((l) => l.level === 'warn');
    expect(warns).toHaveLength(1);
    expect(warns[0]?.msg).toContain('POST /c');
    expect(warns[0]?.msg).toContain('body, response 200');
  });

  test('a converter that throws counts as cannot convert', async () => {
    const throwing: SchemaConverter = {
      toJsonSchema() {
        throw new Error('nope');
      },
    };
    const { doc, lines } = await serve(
      (app) => app.post('/t', { requestSchema: { body: z.string() }, handler: (ctx) => ctx.res.text('x') }),
      { converter: throwing },
    );
    expect(doc.paths['/t']?.post?.requestBody).toMatchObject({ content: { 'application/json': { schema: {} } } });
    expect(lines.filter((l) => l.level === 'warn')).toHaveLength(1);
  });
});

describe('meta.openapi', () => {
  test('summary, description, tags, operationId, deprecated, security are copied; nothing else', async () => {
    const openapi = {
      summary: 'S',
      description: 'D',
      tags: ['a', 'b'],
      operationId: 'op',
      deprecated: true,
      security: [{ bearer: [] }],
      'x-other': 1,
      responses: { '500': { description: 'no' } },
    };
    const { doc } = await serve((app) =>
      app.get('/m', { meta: { openapi, unrelated: 1 }, handler: (ctx) => ctx.res.text('x') }),
    );
    expect(doc.paths['/m']?.get).toEqual({
      summary: 'S',
      description: 'D',
      tags: ['a', 'b'],
      operationId: 'op',
      deprecated: true,
      security: [{ bearer: [] }],
      responses: { default: { description: 'Undocumented' } },
    });
  });

  test('no operationId by default', async () => {
    const { doc } = await serve((app) => app.get('/n', (ctx) => ctx.res.text('x')));
    expect(doc.paths['/n']?.get).not.toHaveProperty('operationId');
  });

  test('options.components is merged into the document as given', async () => {
    const securitySchemes = { bearer: { type: 'http', scheme: 'bearer' } } as const;
    const { doc } = await serve(
      (app) =>
        app.get('/i', {
          responseSchema: { '200': z.object({ id: z.string() }).meta({ id: 'Thing' }) },
          handler: (ctx) => ctx.res.json({ id: 'x' }),
        }),
      { components: { securitySchemes, schemas: { Extra: { type: 'string' } } } },
    );
    expect(doc.components?.securitySchemes).toEqual(securitySchemes);
    expect(Object.keys(doc.components?.schemas ?? {})).toEqual(['Extra', 'Thing']);
  });
});

describe('components.schemas', () => {
  test('zod id metadata: hoisted with $ref, identical definitions merged', async () => {
    const Todo = z.object({ id: z.string() }).meta({ id: 'Todo' });
    const { doc } = await serve((app) => {
      app.get('/todos', { responseSchema: { '200': z.array(Todo) }, handler: (ctx) => ctx.res.json([]) });
      app.get('/todos/:id', { responseSchema: { '200': Todo }, handler: (ctx) => ctx.res.json({ id: 'x' }) });
    });
    const ref = { $ref: '#/components/schemas/Todo' };
    expect(doc.paths['/todos']?.get?.responses['200']).toMatchObject({
      content: { 'application/json': { schema: { type: 'array', items: ref } } },
    });
    expect(doc.paths['/todos/{id}']?.get?.responses['200']).toMatchObject({
      content: { 'application/json': { schema: ref } },
    });
    expect(doc.components?.schemas).toEqual({
      Todo: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
        additionalProperties: false,
      },
    });
    expect(JSON.stringify(doc)).not.toContain('$defs');
    expect(JSON.stringify(doc)).not.toContain('$schema');
  });

  test('different definitions with the same name: Name_2, Name_3', async () => {
    const make = (t: z.ZodType) => z.object({ v: t }).meta({ id: 'Box' });
    const { doc } = await serve((app) => {
      app.get('/a', { responseSchema: { '200': make(z.string()) }, handler: (ctx) => ctx.res.json({}) });
      app.get('/b', { responseSchema: { '200': make(z.number()) }, handler: (ctx) => ctx.res.json({}) });
      app.get('/c', { responseSchema: { '200': make(z.boolean()) }, handler: (ctx) => ctx.res.json({}) });
      app.get('/d', { responseSchema: { '200': make(z.number()) }, handler: (ctx) => ctx.res.json({}) });
    });
    type Content = { content: { 'application/json': { schema: object } } };
    const refOf = (p: string) =>
      (doc.paths[p]?.get?.responses['200'] as Content | undefined)?.content['application/json'].schema;
    expect(refOf('/a')).toEqual({ $ref: '#/components/schemas/Box' });
    expect(refOf('/b')).toEqual({ $ref: '#/components/schemas/Box_2' });
    expect(refOf('/c')).toEqual({ $ref: '#/components/schemas/Box_3' });
    expect(refOf('/d')).toEqual({ $ref: '#/components/schemas/Box_2' });
    expect(Object.keys(doc.components?.schemas ?? {})).toEqual(['Box', 'Box_2', 'Box_3']);
  });

  test('the input and output forms of one named schema, when they differ, get two names', async () => {
    const Todo = z.object({ title: z.string(), done: z.boolean().default(false) }).meta({ id: 'Todo' });
    const { doc } = await serve((app) =>
      app.post('/todos', {
        requestSchema: { body: Todo },
        responseSchema: { '201': Todo },
        handler: (ctx) => ctx.res.json({}, 201),
      }),
    );
    const schemas = doc.components?.schemas ?? {};
    expect(Object.keys(schemas)).toEqual(['Todo', 'Todo_2']);
    expect(schemas.Todo).toMatchObject({ required: ['title'] });
    expect(schemas.Todo_2).toMatchObject({ required: ['title', 'done'] });
  });
});

describe('buildOpenApiDocument', () => {
  const route = (method: string, path: string): RouteInfo => ({
    method,
    path,
    steps: [],
    where: 'x',
    requestHooks: [],
    stepResponses: {},
    meta: {},
  });

  test('HEAD is not listed; OPTIONS is an options operation', async () => {
    const doc = await buildOpenApiDocument([route('GET', '/a'), route('HEAD', '/a'), route('OPTIONS', '/a')], {
      info,
      converter: zodConverter(),
    });
    expect(Object.keys(doc.paths?.['/a'] ?? {})).toEqual(['get', 'options']);
  });

  test('no components and no servers keys when there are none', async () => {
    const doc = await buildOpenApiDocument([route('GET', '/a')], { info, converter: zodConverter() });
    expect(Object.keys(doc)).toEqual(['openapi', 'info', 'paths']);
  });
});
