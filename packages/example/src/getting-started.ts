/**
 * Kori getting started: the app from the Getting Started guide, plus an OpenAPI document and Swagger UI.
 *
 * - routes with and without schemas
 * - request validation (params, query, body) and typed responses
 * - OpenAPI document at /openapi.json, Swagger UI at /docs
 *
 * Run: pnpm dev:getting-started, then open http://localhost:3000/docs
 */
import { createKori } from '@korix/kori';
import { swaggerUi } from '@korix/openapi-swagger-ui-plugin';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { stdSchemaOpenApi } from '@korix/std-schema-openapi-plugin';
import { z } from 'zod';

const CreateUser = z.object({
  name: z.string().min(1),
  age: z.number().int().min(0),
});
const User = z.object({ id: z.string(), name: z.string(), age: z.number() }).meta({ id: 'User' });
const ErrorBody = z.object({ error: z.string() }).meta({ id: 'Error' });

type User = z.infer<typeof User>;
const users = new Map<string, User>([['u1', { id: 'u1', name: 'Mitz', age: 45 }]]);

export const app = createKori({ validator: stdSchemaValidator() });

app.applyPlugin(stdSchemaOpenApi({ info: { title: 'Kori getting started', version: '1.0.0' } }));
app.applyPlugin(swaggerUi({ title: 'Kori getting started' }));

// The short form: a path and a handler.
app.get('/hello', (ctx) => ctx.res.json({ message: 'Hello, Kori!' }));

// Path parameters are typed from the path.
app.get('/hello/:name', (ctx) => ctx.res.json({ message: `Hello, ${ctx.req.param('name')}!` }));

app.get('/users', {
  meta: { openapi: { summary: 'List users', tags: ['users'] } },
  requestSchema: { query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }) },
  responseSchema: { '200': z.array(User) },
  handler: (ctx) => ctx.res.reply(200, [...users.values()].slice(0, ctx.req.validatedQuery().limit)),
});

app.get('/users/:id', {
  meta: { openapi: { summary: 'Get a user', tags: ['users'] } },
  responseSchema: { '200': User, '404': ErrorBody },
  handler: (ctx) => {
    const user = users.get(ctx.req.param('id'));
    if (!user) {
      return ctx.res.reply(404, { error: 'User not found' });
    }
    return ctx.res.reply(200, user);
  },
});

app.post('/users', {
  meta: { openapi: { summary: 'Create a user', tags: ['users'] } },
  requestSchema: { body: CreateUser },
  responseSchema: { '201': User },
  handler: (ctx) => {
    const { name, age } = ctx.req.validatedBody();
    const user = { id: crypto.randomUUID(), name, age };
    users.set(user.id, user);
    return ctx.res.reply(201, user);
  },
});
