import { defineKoriPlugin, type KoriPlugin, type Logger, type RouteInfo, type StandardSchema } from '@korix/kori';
import {
  type ComponentsObject,
  type InfoObject,
  type OpenAPIObject,
  type OperationObject,
  type ParameterObject,
  type ResponsesObject,
  type SchemaObject,
  type SecurityRequirementObject,
  type ServerObject,
} from 'openapi3-ts/oas31';

import { createDefsRegistry, sanitize } from './hoist.js';

/** Turns a schema into JSON Schema (draft 2020-12). `undefined`: this schema cannot be converted. */
export type SchemaConverter = {
  toJsonSchema(schema: StandardSchema, io: 'input' | 'output'): object | undefined;
};

export type OpenApiOptions = {
  info: InfoObject;
  servers?: ServerObject[];
  /** Where the document is served. Default `/openapi.json`. */
  path?: string;
  converter: SchemaConverter;
  /** A route for which this returns true is left out of the document. */
  exclude?: (route: RouteInfo) => boolean;
  /** Merged into the document's `components` as given (e.g. `securitySchemes`). */
  components?: ComponentsObject;
};

/** What a route may put under `meta.openapi`; copied onto its operation. */
export type OpenApiRouteMeta = {
  summary?: string;
  description?: string;
  tags?: string[];
  operationId?: string;
  deprecated?: boolean;
  security?: SecurityRequirementObject[];
};

const META_KEYS = ['summary', 'description', 'tags', 'operationId', 'deprecated', 'security'] as const;
const OPENAPI_METHODS = new Set(['get', 'put', 'post', 'delete', 'patch', 'trace']); // not HEAD or OPTIONS

// prettier-ignore
const REASONS: Record<string, string> = {
  100: 'Continue', 101: 'Switching Protocols', 200: 'OK', 201: 'Created', 202: 'Accepted',
  203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content',
  300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified',
  307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized',
  402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable',
  408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed',
  413: 'Content Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type', 416: 'Range Not Satisfiable',
  417: 'Expectation Failed', 418: "I'm a teapot", 421: 'Misdirected Request', 422: 'Unprocessable Content',
  423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required',
  429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable',
  504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 507: 'Insufficient Storage', 511: 'Network Authentication Required',
};

/** `/users/:id{[0-9]+}/:tab?` -> `/users/{id}/{tab}`, plus the parameter names in order. */
export function toOpenApiPath(path: string): { path: string; params: string[] } {
  const params: string[] = [];
  const out = path.replace(/:([^/{?]+)(\{(?:[^{}]|\{[^{}]*\})*\})?\??/g, (_, name: string) => {
    params.push(name);
    return `{${name}}`;
  });
  return { path: out, params };
}

/** True when the schema accepts undefined and none of a few JSON values. */
async function acceptsOnlyUndefined(schema: StandardSchema): Promise<boolean> {
  const ok = async (v: unknown) => {
    try {
      return !(await schema['~standard'].validate(v)).issues;
    } catch {
      return false;
    }
  };
  if (!(await ok(undefined))) {
    return false;
  }
  for (const v of [null, {}, [], '', 0, false]) {
    if (await ok(v)) {
      return false;
    }
  }
  return true;
}

/** True when the schema accepts `undefined` (validation of `undefined` only; a throw counts as no). */
async function acceptsUndefined(schema: StandardSchema): Promise<boolean> {
  try {
    return !(await schema['~standard'].validate(undefined)).issues;
  } catch {
    return false;
  }
}

/** A key OpenAPI allows under `responses`: a status (100-599), a range (`2XX`) or `default`. */
const RESPONSE_KEY = /^(?:[1-5](?:\d\d|XX)|default)$/;
/** Set on the routes an openApi() plugin serves (in their meta), so that no document lists them. */
const DOCUMENT_ROUTE = Symbol.for('@korix/openapi-plugin/document');

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Builds the OpenAPI 3.1 document for `routes`. Schemas a converter cannot convert become `{}` (one warn per route). */
export async function buildOpenApiDocument(
  routes: readonly RouteInfo[],
  options: Omit<OpenApiOptions, 'path'>,
  log?: Logger,
): Promise<OpenAPIObject> {
  const defs = createDefsRegistry(Object.keys(options.components?.schemas ?? {}));
  const paths: Record<string, Record<string, OperationObject>> = {};

  for (const route of routes) {
    const method = route.method.toLowerCase();
    if (
      !OPENAPI_METHODS.has(method) ||
      (route.meta as Record<symbol, unknown>)[DOCUMENT_ROUTE] ||
      options.exclude?.(route)
    ) {
      continue;
    }
    const failed: string[] = [];
    /** The JSON Schema, $defs hoisted; `undefined` when the converter cannot convert it (or throws). */
    const tryConvert = (schema: StandardSchema, io: 'input' | 'output', what: string): SchemaObject | undefined => {
      let json: object | undefined;
      try {
        json = options.converter.toJsonSchema(schema, io);
      } catch {
        return undefined;
      }
      if (!isObject(json)) {
        return undefined;
      }
      const { $schema: _drop, ...rest } = json;
      return defs.hoist(rest, sanitize(`${route.method}${route.path}_${what}`.replace(/[^a-zA-Z0-9]+/g, '_')));
    };
    const convert = (schema: StandardSchema, io: 'input' | 'output', what: string): SchemaObject =>
      tryConvert(schema, io, what) ?? (failed.push(what), {});
    /** An object schema's properties (following a top-level $ref into components) and required list. */
    const fields = (schema: StandardSchema | undefined, what: string) => {
      const json = schema ? convert(schema, 'input', what) : {};
      const obj = defs.resolve(json.$ref) ?? json;
      const props = isObject(obj.properties) ? (obj.properties as Record<string, SchemaObject>) : {};
      return { props, required: new Set(Array.isArray(obj.required) ? (obj.required as string[]) : []) };
    };

    const { path, params } = toOpenApiPath(route.path);
    const req = route.requestSchema;
    const pathFields = fields(req?.params, 'params');
    const queryFields = fields(req?.query, 'query');
    const parameters: ParameterObject[] = [
      ...params.map((name) => ({
        name,
        in: 'path' as const,
        required: true,
        schema: pathFields.props[name] ?? { type: 'string' },
      })),
      ...Object.entries(queryFields.props).map(([name, schema]) => {
        return { name, in: 'query' as const, required: queryFields.required.has(name), schema };
      }),
    ];

    const body = req?.body && convert(req.body, 'input', 'body');
    const responses: ResponsesObject = {};
    const skipped: string[] = [];
    for (const [status, schema] of Object.entries({ ...route.stepResponses, ...route.responseSchema })) {
      if (!RESPONSE_KEY.test(status)) {
        skipped.push(status);
        continue;
      }
      const description = REASONS[status] ?? 'Response';
      // no body: 204, or a schema the converter cannot convert that accepts only undefined (e.g. z.undefined())
      const json = status === '204' ? undefined : tryConvert(schema, 'output', `response ${status}`);
      if (!json && (status === '204' || (await acceptsOnlyUndefined(schema)))) {
        responses[status] = { description };
        continue;
      }
      if (!json) {
        failed.push(`response ${status}`);
      }
      responses[status] = { description, content: { 'application/json': { schema: json ?? {} } } };
    }

    const meta = isObject(route.meta.openapi) ? route.meta.openapi : {};
    const operation: OperationObject = {
      ...Object.fromEntries(META_KEYS.filter((k) => meta[k] !== undefined).map((k) => [k, meta[k]])),
      ...(parameters.length > 0 && { parameters }),
      // required unless the body schema accepts undefined (e.g. `.optional()`)
      ...(body && {
        requestBody: {
          required: !(req?.body && (await acceptsUndefined(req.body))),
          content: { 'application/json': { schema: body } },
        },
      }),
      responses: Object.keys(responses).length > 0 ? responses : { default: { description: 'Undocumented' } },
    };
    (paths[path] ??= {})[method] = operation;
    if (skipped.length > 0) {
      const name = `${route.method} ${route.path}`;
      log?.warn(
        `openapi: ${name}: skipped response keys that are not a status, NXX or default (${skipped.join(', ')})`,
        {
          route: name,
          keys: skipped,
        },
      );
    }
    if (failed.length > 0) {
      log?.warn(
        `openapi: ${route.method} ${route.path}: could not convert schema (${failed.join(', ')}); documented as {}`,
        {
          route: `${route.method} ${route.path}`,
          schemas: failed,
        },
      );
    }
  }

  const schemas = defs.components(); // never a name of options.components.schemas (those were reserved)
  const components = {
    ...options.components,
    ...(Object.keys(schemas).length > 0 && { schemas: { ...options.components?.schemas, ...schemas } }),
  };
  return {
    openapi: '3.1.0',
    info: options.info,
    ...(options.servers && { servers: options.servers }),
    paths,
    ...(Object.keys(components).length > 0 && { components }),
  };
}

const ROUTES = Symbol('openapi routes');

/**
 * A plugin serving `GET options.path` (default `/openapi.json`): the OpenAPI 3.1 document of every route of the app
 * (but those of any openApi() plugin), built at the first request and cached. Apply it with `app.applyPlugin(openApi({ ... }))`.
 */
// eslint-disable-next-line typescript/no-empty-object-type -- needs nothing, adds nothing visible
export function openApi(options: OpenApiOptions): KoriPlugin<{}, {}, {}, {}> {
  const docs = new WeakMap<readonly RouteInfo[], Promise<OpenAPIObject>>(); // per app, if applied to several
  return defineKoriPlugin('openapi')
    .onStart(function collectRoutes(ctx) {
      // under a private symbol key; the plugin's type (above) adds nothing, so it can be applied more than once
      return ctx.withEnv({ [ROUTES]: ctx.routes() });
    })
    .get(options.path ?? '/openapi.json', {
      meta: { [DOCUMENT_ROUTE]: true },
      handler: async function openApiDocument(ctx) {
        const all = ctx.env[ROUTES];
        let doc = docs.get(all);
        if (!doc) {
          doc = buildOpenApiDocument(all, options, ctx.log());
          docs.set(all, doc);
          doc.catch(() => docs.delete(all)); // a failed build is retried at the next request
        }
        return ctx.res.json(await doc);
      },
    });
}
