// Type-check fixtures written against the baseline Kori API (Kori 0.4, main at b63085c). Frozen, like apps-baseline.mjs.
// Each fixture is a source text; `@korix/*` and `zod` resolve to the checkout under test.

/** 60 routes, each with a zod request and response schema, in one chain. */
export function gen60() {
  const routes = Array.from(
    { length: 60 },
    (_, i) => `  .post('/r${i}/:id', {
    requestSchema: stdRequestSchema({ params: z.object({ id: z.string() }), body: z.object({ n${i}: z.number(), s: z.string() }) }),
    responseSchema: stdResponseSchema({ '200': z.object({ id: z.string(), n: z.number() }) }),
    handler: (ctx) => ctx.res.json({ id: ctx.req.validatedParams().id, n: ctx.req.validatedBody().n${i} }),
  })`,
  ).join('\n');
  return `import { createKori } from '@korix/kori';
import { enableStdRequestAndResponseValidation, stdRequestSchema, stdResponseSchema } from '@korix/std-schema-adapter';
import { z } from 'zod';

export const app = createKori({ ...enableStdRequestAndResponseValidation() })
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
