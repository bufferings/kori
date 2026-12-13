/**
 * Kori advanced usage: more of the guide in one app.
 *
 * - onStart with ctx.withEnv and a cleanup (ctx.defer), run once at ready()
 * - a plugin that adds request context and a response header
 * - a guard declared with withResponses, ctx.can.fail from a helper, and requireOneOf (deny by default)
 * - prefixes with typed parameters, onError for a domain error, the errors option, notFound
 * - request wrappers: CORS and request-scoped logging (AsyncLocalStorage), and the route table
 *
 * Run: pnpm dev:advanced-usage, then for example:
 *   curl localhost:3001/orgs/acme/projects -H 'x-user-id: u1'
 */
import { cors } from '@korix/cors';
import { createKori, defineKoriPlugin, HttpError, type KoriCan, requireOneOf, withResponses } from '@korix/kori';
import { prettyReporter, toSink } from '@korix/logger';
import { alsLogging } from '@korix/nodejs-server';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

// ---- schemas
const ErrorBody = z.object({ error: z.string() });
const Project = z.object({ id: z.string(), org: z.string(), name: z.string() });
const CreateProject = z.object({ name: z.string().min(1).max(50) });
type Project = z.infer<typeof Project>;

// ---- a tiny in-memory store, opened at start and closed on close()
type Store = { projects: Map<string, Project>; close(): void };
function openStore(): Store {
  const projects = new Map<string, Project>([['p1', { id: 'p1', org: 'acme', name: 'Kori' }]]);
  return { projects, close: () => projects.clear() };
}

class ProjectLimitError extends Error {}

// ---- a plugin: a request id in ctx.req and in the response headers
const requestId = defineKoriPlugin('request-id')
  .onRequest((ctx) => ctx.withReq({ requestId: ctx.req.header('x-request-id') ?? crypto.randomUUID() }))
  .onResponse((ctx, response) => ctx.res.withHeaders(response, { 'x-request-id': ctx.req.requestId }));

// ---- a guard: declares its 401, so it is typed, checked and documented on every route that runs it
const requireUser = withResponses(
  function requireUser(ctx) {
    // demo only: verify a real token or session here
    const userId = ctx.req.header('x-user-id');
    if (!userId) {
      return ctx.res.reply(401, { error: 'Sign in first' });
    }
    return ctx.withReq({ userId });
  },
  { '401': ErrorBody },
);

// ctx.can.fail from a helper: any route that declares 404 can pass its ctx.can
function findProject(store: Store, can: KoriCan<404>, org: string, id: string): Project {
  const project = store.projects.get(id);
  if (!project || project.org !== org) {
    can.fail(404, { error: `No project ${id} in ${org}` });
  }
  return project;
}

const logging = alsLogging({ sink: toSink(prettyReporter()) });

export const app = createKori({
  validator: stdSchemaValidator(),
  logger: logging.options.logger,
  wrapRequest: [cors({ origin: ['http://localhost:5173'] }), logging.options.wrapRequest],
  routeTable: true,
  errors: {
    400: (error) => Response.json({ error: error.message, in: error.in, issues: error.issues }, { status: 400 }),
    500: () => Response.json({ error: 'Something went wrong. Please try again.' }, { status: 500 }),
  },
})
  .onStart(requireOneOf([requireUser], { public: ['GET /health'] }))
  .onStart((ctx) => {
    const store = openStore();
    ctx.defer(() => store.close());
    ctx.log().info('store opened', { projects: store.projects.size });
    return ctx.withEnv({ store });
  })
  .applyPlugin(requestId)
  .onError((ctx, error) => {
    if (error instanceof ProjectLimitError) {
      return ctx.res.json({ error: error.message }, 409);
    }
  })
  .onRequest((ctx) => {
    const started = Date.now();
    ctx.defer((response) => {
      ctx.log().info('request done', { status: response.status, ms: Date.now() - started });
    });
  });

app.get('/health', (ctx) => ctx.res.json({ status: 'ok', requestId: ctx.req.requestId }));

app.notFound((ctx) => ctx.res.json({ error: `No route for ${ctx.req.method()} ${ctx.req.path()}` }, 404));

// ---- /orgs/:org/projects: every route here runs requireUser, and sees :org typed
const projects = app.prefix('/orgs/:org/projects').onRequest(requireUser);

projects.get('', {
  responseSchema: { '200': z.array(Project) },
  handler: (ctx) => {
    const org = ctx.req.param('org');
    return ctx.res.reply(
      200,
      [...ctx.env.store.projects.values()].filter((p) => p.org === org),
    );
  },
});

projects.get('/:id', {
  responseSchema: { '200': Project, '404': ErrorBody },
  handler: (ctx) => ctx.res.reply(200, findProject(ctx.env.store, ctx.can, ctx.req.param('org'), ctx.req.param('id'))),
});

projects.post('', {
  requestSchema: { body: CreateProject },
  responseSchema: { '201': Project },
  handler: (ctx) => {
    const { store } = ctx.env;
    if (store.projects.size >= 10) {
      throw new ProjectLimitError('This demo keeps at most 10 projects');
    }
    const project = { id: crypto.randomUUID(), org: ctx.req.param('org'), name: ctx.req.validatedBody().name };
    store.projects.set(project.id, project);
    ctx.log().info('project created', { id: project.id, by: ctx.req.userId });
    return ctx.res.reply(201, project);
  },
});

projects.delete('/:id', (ctx) => {
  if (ctx.req.userId !== 'admin') {
    throw new HttpError(403, 'Only admin can delete projects', { userId: ctx.req.userId });
  }
  ctx.env.store.projects.delete(ctx.req.param('id'));
  return ctx.res.empty();
});

projects.options('', (ctx) => ctx.res.empty(204, { allow: 'GET, POST, OPTIONS' }));
