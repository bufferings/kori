/**
 * Serves one example on Node.js: `tsx src/serve.ts <example>` (see the dev:* scripts in package.json).
 * The examples only build their app, so tests can run them through `(await app.ready()).fetch` without a server.
 */
import { consoleLogger } from '@korix/kori';
import { serve } from '@korix/nodejs-server';

const examples = {
  'getting-started': { port: 3000, load: () => import('./getting-started.js') },
  'advanced-usage': { port: 3001, load: () => import('./advanced-usage.js') },
  'routes-module': { port: 3002, load: () => import('./routes-module/main.js') },
};

const name = process.argv[2] ?? '';
if (!(name in examples)) {
  throw new Error(`Usage: tsx src/serve.ts <${Object.keys(examples).join(' | ')}>`);
}
const example = examples[name as keyof typeof examples];
const { app } = await example.load();
await serve(app, {
  port: example.port,
  onListen: ({ port }) => consoleLogger({ example: name }).info('listening', { url: `http://localhost:${port}` }),
});
