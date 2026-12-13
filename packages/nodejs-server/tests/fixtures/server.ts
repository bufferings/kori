// Child process for the SIGTERM test: prints its port, serves /slow (300 ms), prints when the app closes.
import { createKori } from '@korix/kori';

import { serve } from '../../src/index.js';

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet };
const app = createKori({ logger: () => quiet }).onStart((ctx) => {
  ctx.defer(() => void process.stdout.write('app closed\n'));
});
app.get('/slow', async (ctx) => {
  process.stdout.write('slow started\n');
  await new Promise((r) => setTimeout(r, 300));
  return ctx.res.text('slow done');
});
await serve(app, {
  port: 0,
  hostname: '127.0.0.1',
  onListen: ({ port }) => process.stdout.write(`listening ${port}\n`),
});
