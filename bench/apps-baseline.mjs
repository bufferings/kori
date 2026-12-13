// Bench apps written against the baseline Kori API (main at b63085c, before the rewrite).
// Frozen: do not change this file when Kori's API changes. Change apps.mjs instead.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** @param {string} root repository root holding a built baseline checkout */
export async function createApps(root) {
  const load = (p) => import(pathToFileURL(join(root, p)).href);
  const { createKori } = await load('packages/kori/dist/index.js');
  const { enableStdRequestAndResponseValidation, stdRequestSchema, stdResponseSchema } = await load(
    'packages/std-schema-adapter/dist/index.js',
  );
  const require = createRequire(join(root, 'packages/std-schema-adapter/package.json'));
  const zod = await import(pathToFileURL(require.resolve('zod')).href);
  const z = zod.z ?? zod.default;

  const hello = createKori().get('/hello', { handler: (ctx) => ctx.res.text('Hello') });

  const user = z.object({ name: z.string().min(1), age: z.number().int() });
  const post = createKori({ ...enableStdRequestAndResponseValidation() }).post('/users', {
    requestSchema: stdRequestSchema({ body: user }),
    responseSchema: stdResponseSchema({ 201: user.extend({ id: z.string() }) }),
    handler: (ctx) => ctx.res.status(201).json({ id: 'u1', ...ctx.req.validatedBody() }),
  });

  let gen60 = createKori();
  for (let i = 0; i < 60; i++) {
    gen60 = gen60.get(`/r${i}/:id`, { handler: (ctx) => ctx.res.json({ route: i, id: ctx.req.param('id') }) });
  }

  return {
    get: (await hello.start()).fetchHandler,
    post: (await post.start()).fetchHandler,
    get60: (await gen60.start()).fetchHandler,
  };
}
