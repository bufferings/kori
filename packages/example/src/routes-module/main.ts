/** Wires the route modules onto the values of app.ts. Run: pnpm dev:routes-module */
import { api, app, authed } from './app.js';
import { meRoutes } from './me.js';
import { userRoutes } from './users.js';

userRoutes(api);
meRoutes(authed);

export { app };
