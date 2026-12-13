// Bench apps written against the current Kori API in this checkout.
// Keep the same three scenarios as apps-baseline.mjs when the API changes.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** @param {string} root repository root holding a built checkout */
export async function createApps(root) {
  const { createKori } = await import(pathToFileURL(join(root, 'packages/kori/dist/index.js')).href);
  const { stdSchemaValidator } = await import(
    pathToFileURL(join(root, 'packages/std-schema-adapter/dist/index.js')).href
  );
  const require = createRequire(join(root, 'packages/kori/package.json'));
  const zod = await import(pathToFileURL(require.resolve('zod')).href);
  const z = zod.z ?? zod.default;

  const hello = createKori().get('/hello', (ctx) => ctx.res.text('Hello'));

  const user = z.object({ name: z.string().min(1), age: z.number().int() });
  const post = createKori({ validator: stdSchemaValidator() }).post('/users', {
    requestSchema: { body: user },
    responseSchema: { 201: user.extend({ id: z.string() }) },
    handler: (ctx) => ctx.res.reply(201, { id: 'u1', ...ctx.req.validatedBody() }),
  });

  const gen60 = createKori();
  for (let i = 0; i < 60; i++) {
    gen60.get(`/r${i}/:id`, (ctx) => ctx.res.json({ route: i, id: ctx.req.param('id') }));
  }

  return {
    get: (await hello.ready()).fetch,
    post: (await post.ready()).fetch,
    get60: (await gen60.ready()).fetch,
  };
}
