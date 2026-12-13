/** User routes. The parameter is typed with `typeof` of the value they attach to. */
import { z } from 'zod';

import { type api, ErrorBody } from './app.js';

const User = z.object({ id: z.string(), name: z.string() });
const users = new Map([['u1', { id: 'u1', name: 'Mitz' }]]);

export function userRoutes(r: typeof api): void {
  r.get('/users/:id', {
    responseSchema: { '200': User, '404': ErrorBody },
    handler: (ctx) => {
      ctx.log().info('get user', { requestId: ctx.req.requestId });
      const user = users.get(ctx.req.param('id'));
      return user ? ctx.res.reply(200, user) : ctx.res.reply(404, { error: 'User not found' });
    },
  });
}
