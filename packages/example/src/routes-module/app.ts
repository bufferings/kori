/**
 * Kori routes in modules: the values of the app. Route modules import their TYPES from here (`typeof api`), and
 * main.ts wires them up, so no module imports a module that imports it back.
 */
import { createKori, withResponses } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

export const ErrorBody = z.object({ error: z.string() });

export const app = createKori({ validator: stdSchemaValidator() });

/** Every route under /api gets a request id. */
export const api = app.prefix('/api').onRequest((ctx) => ctx.withReq({ requestId: crypto.randomUUID() }));

/** Routes that need a user: the x-user-id header, else 401. */
export const requireUser = withResponses(
  (ctx) => {
    // demo only: verify a real token or session here
    const userId = ctx.req.header('x-user-id');
    if (!userId) {
      return ctx.res.reply(401, { error: 'Sign in first' });
    }
    return ctx.withReq({ userId });
  },
  { '401': ErrorBody },
);
export const authed = api.onRequest(requireUser);
