/** Routes for the signed-in user: they see `ctx.req.userId` (added by requireUser) and `ctx.req.requestId`. */
import { z } from 'zod';

import { type authed } from './app.js';

export function meRoutes(r: typeof authed): void {
  r.get('/me', {
    responseSchema: { '200': z.object({ userId: z.string(), requestId: z.string() }) },
    handler: (ctx) => ctx.res.reply(200, { userId: ctx.req.userId, requestId: ctx.req.requestId }),
  });
}
