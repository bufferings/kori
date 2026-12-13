import * as tsParser from '@typescript-eslint/parser';
import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import { noDiscardedValue } from '../src/no-discarded-value.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({ languageOptions: { ecmaVersion: 'latest', sourceType: 'module' } });

const error = (method: string) => ({ messageId: 'discarded', data: { method } });

ruleTester.run('no-discarded-value', noDiscardedValue, {
  valid: [
    // Assigned, returned, passed as an argument, exported.
    'const api = app.prefix("/api");',
    'let v; v = app.onRequest(auth);',
    'function f() { return app.onError(handler); }',
    'register(app.applyPlugin(plugin));',
    'export const api = app.prefix("/api");',
    'export default app.onStart(start);',
    // Used in a further member access or call: the route uses the value.
    'app.onRequest(auth).get("/me", handler);',
    'app.prefix("/a").onRequest(auth).post("/b", handler);',
    'app.prefix("/a").ready;',
    // Arrow function expression bodies return the value.
    'const f = () => app.prefix("/x");',
    'items.map((p) => app.applyPlugin(p));',
    // The last expression of a sequence that is used.
    'const api = (log(), app.prefix("/api"));',
    // Route methods register on the tree and are not reported.
    'app.get("/", handler);',
    'app.post("/", handler); app.options("/", handler);',
    // Not a member call, or a computed member.
    'onRequest(auth);',
    'app["prefix"]("/x");',
    // Not in the list.
    'app.listen(3000);',
    // The methods option replaces the default list.
    { code: 'app.prefix("/x");', options: [{ methods: ['use'] }] },
    // TypeScript sources are handled the same way.
    {
      code: 'const api: Api = app.prefix("/api"); app.onRequest(auth).get("/me", (ctx: Ctx) => ctx.res.empty());',
      languageOptions: { parser: tsParser },
    },
  ],
  invalid: [
    { code: 'app.onStart(start);', errors: [error('onStart')] },
    { code: 'app.onRequest(auth);', errors: [error('onRequest')] },
    { code: 'app.onResponse(log);', errors: [error('onResponse')] },
    { code: 'app.onError(handler);', errors: [error('onError')] },
    { code: 'app.prefix("/api");', errors: [error('prefix')] },
    { code: 'app.applyPlugin(plugin);', errors: [error('applyPlugin')] },
    // The outermost call of a chain is reported once, with its own name.
    { code: 'app.prefix("/a").onRequest(auth);', errors: [error('onRequest')] },
    { code: 'app.get("/", h).onError(handler);', errors: [error('onError')] },
    { code: 'app?.prefix("/a");', errors: [error('prefix')] },
    // Behind void, await, or in a sequence.
    { code: 'void app.prefix("/api");', errors: [error('prefix')] },
    { code: 'const f = () => void app.prefix("/api");', errors: [error('prefix')] },
    { code: 'async function f() { await app.applyPlugin(plugin); }', errors: [error('applyPlugin')] },
    { code: 'app.onRequest(auth), app.get("/", h);', errors: [error('onRequest')] },
    { code: 'log(), app.prefix("/api");', errors: [error('prefix')] },
    // Inside a block arrow or a function body.
    { code: 'const f = () => { app.onRequest(auth); };', errors: [error('onRequest')] },
    // The message names the method.
    {
      code: 'app.prefix("/x");',
      errors: [
        {
          message:
            'The value returned by prefix() is discarded: steps and prefixes apply only to routes registered on the ' +
            'returned value. Assign it (const api = app.prefix(...)) or chain the routes onto it.',
        },
      ],
    },
    // The methods option replaces the default list.
    { code: 'app.use(mw); app.prefix("/x");', options: [{ methods: ['use'] }], errors: [error('use')] },
    {
      code: 'app.onRequest((ctx: Ctx) => ctx.withReq({ user: 1 }));',
      languageOptions: { parser: tsParser },
      errors: [error('onRequest')],
    },
  ],
});
