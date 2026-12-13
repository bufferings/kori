# @korix/cors

CORS for Kori, as a `wrapRequest` function: it answers preflight requests itself and adds the CORS headers to every
other response for an allowed origin, including Kori's own 404 and 500 answers.

```typescript
import { cors } from '@korix/cors';
import { createKori } from '@korix/kori';

const app = createKori({
  wrapRequest: cors({ origin: ['https://app.example.com'], credentials: true, maxAge: 600 }),
});

app.get('/me', (ctx) => ctx.res.json({ id: 1 }));
```

Options (all optional):

- `origin`: `'*'` (default: any origin), one origin, a list of origins (exact match) or a predicate
  `(origin) => boolean`.
- `methods`: Access-Control-Allow-Methods of a preflight. Default `GET, HEAD, PUT, PATCH, POST, DELETE`.
- `allowHeaders`: Access-Control-Allow-Headers of a preflight. Default: the request's Access-Control-Request-Headers,
  sent back (with `Vary: Access-Control-Request-Headers`).
- `exposeHeaders`: Access-Control-Expose-Headers of the other responses.
- `credentials`: sends `Access-Control-Allow-Credentials: true`. With `origin: '*'` the request's origin is sent back,
  never `*`.
- `maxAge`: Access-Control-Max-Age of a preflight, in seconds.

What it does:

- A preflight (`OPTIONS` with `Origin` and `Access-Control-Request-Method`) is answered `204` by the wrapper. No route
  runs, not even an `app.options` route for that path. A disallowed origin gets a `204` without CORS headers.
- Any other request with an `Origin` runs as usual. For an allowed origin the response gets
  Access-Control-Allow-Origin (`*` with the defaults; the request's origin with `credentials` or any `origin` other than
  `'*'`), Allow-Credentials and Expose-Headers. When the answer depends on the origin, `Vary: Origin` is appended to
  the response's own Vary (also for a disallowed origin, so caches keep the two answers apart). The response is
  copied, so this works on responses whose headers are immutable.
- A request without `Origin` is passed through untouched.

To combine it with another wrapper, such as `alsLogging()` from `@korix/nodejs-server`, pass an array. Wrappers run
outer first: here `cors` answers preflights before `timing` sees them, and adds its headers to what `timing` returns.

```typescript
import { cors } from '@korix/cors';
import { createKori, type WrapRequest } from '@korix/kori';

const timing: WrapRequest = async (request, run) => {
  const started = Date.now();
  const response = await run();
  console.log(request.method, new URL(request.url).pathname, Date.now() - started);
  return response;
};

const app = createKori({ wrapRequest: [cors({ origin: (o) => o.endsWith('.example.com') }), timing] });
app.get('/', (ctx) => ctx.res.text('ok'));
```

Kori itself never answers `OPTIONS` automatically: without `cors()`, an `OPTIONS` request runs an `app.options(path,
handler)` route or gets a 404.

## License

MIT
