import { createKori, type RouteInfo, type StandardSchema } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { Validator } from '@seriousme/openapi-schema-validator';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { buildOpenApiDocument, openApi, type SchemaConverter } from '../src/index.js';

const converter: SchemaConverter = {
  toJsonSchema: (s, io) =>
    (s as unknown as { '~standard': { jsonSchema: Record<string, (o: object) => object> } })['~standard'].jsonSchema[
      io
    ]?.({ target: 'draft-2020-12' }),
};
const info = { title: 't', version: '1' };
const route = (o: Partial<RouteInfo>): RouteInfo => ({
  method: 'GET',
  path: '/',
  steps: [],
  where: 'x',
  requestHooks: [],
  stepResponses: {},
  meta: {},
  ...o,
});
const valid = async (doc: object) => {
  const r = await new Validator().validate(structuredClone(doc) as never);
  expect(r.errors).toBeUndefined();
  return r.valid;
};

describe('document validity and naming', () => {
  test('a recursive schema without an id ($ref "#") is hoisted under a generated name', async () => {
    type N = { name: string; children: N[] };
    const Node: z.ZodType<N> = z.object({
      name: z.string(),
      get children() {
        return z.array(Node);
      },
    });
    const doc = await buildOpenApiDocument(
      [route({ path: '/r/:id', responseSchema: { '200': Node as unknown as StandardSchema } })],
      { info, converter },
    );
    const text = JSON.stringify(doc);
    expect(text).not.toContain('"$ref":"#"');
    expect(doc.paths?.['/r/{id}']?.get?.responses?.['200']).toHaveProperty('content', {
      'application/json': { schema: { $ref: '#/components/schemas/GET_r_id_response_200' } },
    });
    expect(doc.components?.schemas?.GET_r_id_response_200).toMatchObject({
      properties: { children: { items: { $ref: '#/components/schemas/GET_r_id_response_200' } } },
    });
    expect(await valid(doc)).toBe(true);
  });

  test('component names are sanitized to [a-zA-Z0-9._-]; collisions still get a suffix', async () => {
    const A = z.object({ a: z.string() }).meta({ id: 'a/b' });
    const B = z.object({ a: z.number() }).meta({ id: 'a b' });
    const S = z.object({ a: z.boolean() }).meta({ id: 'My Schema' });
    const doc = await buildOpenApiDocument(
      [route({ path: '/n', responseSchema: { '200': z.object({ x: A, y: B, w: S }) } })],
      { info, converter },
    );
    expect(Object.keys(doc.components?.schemas ?? {})).toEqual(['a_b', 'a_b_2', 'My_Schema']);
    expect(await valid(doc)).toBe(true);
  });

  test('a hoisted schema does not overwrite one of options.components.schemas with that name', async () => {
    const User = z.object({ q: z.string() }).meta({ id: 'User' });
    const doc = await buildOpenApiDocument([route({ path: '/u', responseSchema: { '200': User } })], {
      info,
      converter,
      components: { schemas: { User: { type: 'integer' } } },
    });
    expect(doc.components?.schemas?.User).toEqual({ type: 'integer' });
    expect(doc.components?.schemas?.User_2).toMatchObject({ properties: { q: { type: 'string' } } });
    expect(JSON.stringify(doc.paths)).toContain('#/components/schemas/User_2');
  });

  test('a response key that is not a status, a range or default is skipped with one warn naming the route', async () => {
    const warns: string[] = [];
    const log = { warn: (m: string) => void warns.push(m) } as never;
    const doc = await buildOpenApiDocument(
      [
        route({
          path: '/s',
          responseSchema: {
            '2XX': z.string(),
            default: z.string(),
            foo: z.string(),
            '600': z.string(),
            '200': z.string(),
          },
        }),
      ],
      { info, converter },
      log,
    );
    expect(Object.keys(doc.paths?.['/s']?.get?.responses ?? {}).sort()).toEqual(['200', '2XX', 'default']);
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain('GET /s');
    expect(warns[0]).toContain('foo');
    expect(await valid(doc)).toBe(true);
  });

  test('requestBody.required is true even for an optional body schema (the core needs a JSON body)', async () => {
    const doc = await buildOpenApiDocument(
      [
        route({ method: 'POST', path: '/opt', requestSchema: { body: z.object({ a: z.string() }).optional() } }),
        route({ method: 'POST', path: '/req', requestSchema: { body: z.object({ a: z.string() }) } }),
      ],
      { info, converter },
    );
    expect(doc.paths?.['/opt']?.post?.requestBody).toMatchObject({ required: true });
    expect(doc.paths?.['/req']?.post?.requestBody).toMatchObject({ required: true });
  });

  test('routes served by any openApi() instance are left out of every document', async () => {
    const app = createKori({ validator: stdSchemaValidator() });
    app.applyPlugin(openApi({ info, converter }));
    app.applyPlugin(openApi({ info, converter, path: '/v2/openapi.json' }));
    app.get('/ping', (ctx) => ctx.res.text('pong'));
    const server = await app.ready();
    for (const p of ['/openapi.json', '/v2/openapi.json']) {
      const res = await server.fetch(new Request(`http://localhost${p}`));
      const doc = (await res.json()) as { paths: object };
      expect(Object.keys(doc.paths)).toEqual(['/ping']);
    }
  });
});
