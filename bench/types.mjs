// Type-check fixtures for the current Kori API in this checkout.
// Keep the same fixtures (same sizes) as types-baseline.mjs when the API changes.

/** 60 routes, each with a zod request and response schema, in one chain. */
export function gen60() {
  const routes = Array.from(
    { length: 60 },
    (_, i) => `  .post('/r${i}/:id', {
    requestSchema: { params: z.object({ id: z.string() }), body: z.object({ n${i}: z.number(), s: z.string() }) },
    responseSchema: { '200': z.object({ id: z.string(), n: z.number() }) },
    handler: (ctx) => ctx.res.json({ id: ctx.req.validatedParams().id, n: ctx.req.validatedBody().n${i} }),
  })`,
  ).join('\n');
  return `import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

export const app = createKori({ validator: stdSchemaValidator() })
${routes};
`;
}

/** 40 onRequest steps that each add a field, then a route that reads the first and last. */
export function chain40() {
  const steps = Array.from({ length: 40 }, (_, i) => `  .onRequest((ctx) => ctx.withReq({ f${i}: ${i} }))`).join('\n');
  return `import { createKori } from '@korix/kori';

export const app = createKori()
${steps}
  .get('/', { handler: (ctx) => ctx.res.json({ a: ctx.req.f0, b: ctx.req.f39 }) });
`;
}
