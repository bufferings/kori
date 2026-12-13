import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { createKori, type KoriServer } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { stdSchemaOpenApi } from '@korix/std-schema-openapi-plugin';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import {
  SWAGGER_UI_CSS,
  SWAGGER_UI_CSS_HASH,
  SWAGGER_UI_JS,
  SWAGGER_UI_JS_HASH,
  SWAGGER_UI_STANDALONE_PRESET_JS,
  SWAGGER_UI_STANDALONE_PRESET_JS_HASH,
} from '../src/assets/index.js';
import { swaggerUi, type SwaggerUiOptions } from '../src/index.js';

const info = { title: 'Pets', version: '1.0.0' };
const silent = () => {
  const l = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => l };
  return l;
};

/** An app with openApi + swaggerUi at the root, or both under `prefix`, and one API route. */
async function serve(options?: SwaggerUiOptions, prefix?: string): Promise<KoriServer> {
  const app = createKori({ validator: stdSchemaValidator(), logger: silent });
  app.get('/pets/:id', {
    requestSchema: { params: z.object({ id: z.string() }) },
    responseSchema: { '200': z.object({ name: z.string() }) },
    handler: (ctx) => ctx.res.reply(200, { name: 'Tama' }),
  });
  const at = prefix ? app.prefix(prefix) : app;
  return at
    .applyPlugin(stdSchemaOpenApi({ info, path: options?.openApiPath }))
    .applyPlugin(swaggerUi(options))
    .ready();
}
const get = (server: KoriServer, path: string, init?: RequestInit) =>
  server.fetch(new Request(`http://localhost${path}`, init));

const ASSETS = [
  ['swagger-ui.css', 'text/css; charset=utf-8', SWAGGER_UI_CSS, SWAGGER_UI_CSS_HASH],
  ['swagger-ui-bundle.js', 'text/javascript; charset=utf-8', SWAGGER_UI_JS, SWAGGER_UI_JS_HASH],
  [
    'swagger-ui-standalone-preset.js',
    'text/javascript; charset=utf-8',
    SWAGGER_UI_STANDALONE_PRESET_JS,
    SWAGGER_UI_STANDALONE_PRESET_JS_HASH,
  ],
] as const;

/** The `src`/`href` of the page's scripts and stylesheet, and the url given to SwaggerUIBundle. */
function links(html: string) {
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => (m[1] ?? '').replace(/&amp;/g, '&'));
  const url = /url: ("[^"]*")/.exec(html)?.[1];
  return { refs, url: url && (JSON.parse(url) as string) };
}

describe('the page', () => {
  test('defaults: GET /docs is uncached HTML loading the plugin assets (no CDN) and /openapi.json', async () => {
    const server = await serve();
    const res = await get(server, '/docs');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toMatch(/no-store/);
    const html = await res.text();
    expect(html).toContain('<title>API Docs</title>');
    expect(html).not.toMatch(/https?:\/\//);
    const { refs, url } = links(html);
    expect(refs).toEqual([
      `/docs/swagger-ui.css?v=${SWAGGER_UI_CSS_HASH}`,
      `/docs/swagger-ui-bundle.js?v=${SWAGGER_UI_JS_HASH}`,
      `/docs/swagger-ui-standalone-preset.js?v=${SWAGGER_UI_STANDALONE_PRESET_JS_HASH}`,
    ]);
    expect(url).toBe('/openapi.json');
    for (const ref of refs) {
      expect((await get(server, ref)).status).toBe(200);
    }
    expect((await get(server, url ?? '')).status).toBe(200);
  });

  test('path, openApiPath and title options', async () => {
    const server = await serve({ path: '/ui/', openApiPath: 'spec/v1.json', title: 'Pet API' });
    expect((await get(server, '/docs')).status).toBe(404);
    const html = await (await get(server, '/ui')).text();
    expect(html).toContain('<title>Pet API</title>');
    const { refs, url } = links(html);
    expect(refs.every((r) => r.startsWith('/ui/swagger-ui'))).toBe(true);
    expect(url).toBe('/spec/v1.json');
    expect((await get(server, '/spec/v1.json')).status).toBe(200);
  });

  test('the title is HTML-escaped; the document url cannot close the script', async () => {
    const server = await serve({ title: `<script>alert("x")</script> & 'q'`, openApiPath: '/a</script>b.json' });
    const html = await (await get(server, '/docs')).text();
    expect(html).toContain('<title>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;</title>');
    expect(html.match(/<\/script>/g)).toHaveLength(3); // the three script tags of the page only
    expect(links(html).url).toBe('/a</script>b.json');
  });

  test('applied under a prefix, the assets and the document url include it', async () => {
    const server = await serve(undefined, '/api/v1');
    expect((await get(server, '/docs')).status).toBe(404);
    const { refs, url } = links(await (await get(server, '/api/v1/docs')).text());
    expect(refs.every((r) => r.startsWith('/api/v1/docs/swagger-ui'))).toBe(true);
    expect(url).toBe('/api/v1/openapi.json');
    for (const ref of [...refs, url ?? '']) {
      expect((await get(server, ref)).status).toBe(200);
    }
  });

  test('a prefix with a parameter uses the requested value', async () => {
    const server = await serve(undefined, '/t/:tenant');
    const { refs, url } = links(await (await get(server, '/t/acme/docs')).text());
    expect(refs[0]).toBe(`/t/acme/docs/swagger-ui.css?v=${SWAGGER_UI_CSS_HASH}`);
    expect(url).toBe('/t/acme/openapi.json');
  });

  test("path '/' serves the page at the plugin's root and the assets next to it", async () => {
    const root = links(await (await get(await serve({ path: '/' }), '/')).text());
    expect(root.refs[0]).toBe(`/swagger-ui.css?v=${SWAGGER_UI_CSS_HASH}`);
    const prefixed = await serve({ path: '/' }, '/api');
    const { refs, url } = links(await (await get(prefixed, '/api')).text());
    expect(refs[1]).toBe(`/api/swagger-ui-bundle.js?v=${SWAGGER_UI_JS_HASH}`);
    expect(url).toBe('/api/openapi.json');
    expect((await get(prefixed, refs[1] ?? '')).status).toBe(200);
  });
});

describe('the assets', () => {
  test.each(ASSETS)(
    '%s: content type, long-lived cache-control, ETag = content hash',
    async (file, type, body, hash) => {
      const server = await serve();
      const res = await get(server, `/docs/${file}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe(type);
      expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(res.headers.get('etag')).toBe(`"${hash}"`);
      expect(await res.text()).toBe(body);
      expect(createHash('sha256').update(body).digest('hex').slice(0, 8)).toBe(hash);
    },
  );

  test('If-None-Match with the ETag answers 304 without a body', async () => {
    const server = await serve();
    for (const inm of [`"${SWAGGER_UI_CSS_HASH}"`, `W/"x", W/"${SWAGGER_UI_CSS_HASH}"`, '*']) {
      const res = await get(server, '/docs/swagger-ui.css', { headers: { 'if-none-match': inm } });
      expect(res.status).toBe(304);
      expect(res.headers.get('etag')).toBe(`"${SWAGGER_UI_CSS_HASH}"`);
      expect(await res.text()).toBe('');
    }
    const stale = await get(server, '/docs/swagger-ui.css', { headers: { 'if-none-match': '"old"' } });
    expect(stale.status).toBe(200);
  });

  test('are the files of the installed swagger-ui-dist (run `pnpm build` to regenerate)', () => {
    const dist = dirname(createRequire(import.meta.url).resolve('swagger-ui-dist/package.json'));
    expect(SWAGGER_UI_CSS).toBe(readFileSync(join(dist, 'swagger-ui.css'), 'utf8'));
    expect(SWAGGER_UI_JS).toBe(readFileSync(join(dist, 'swagger-ui-bundle.js'), 'utf8'));
    expect(SWAGGER_UI_STANDALONE_PRESET_JS).toBe(readFileSync(join(dist, 'swagger-ui-standalone-preset.js'), 'utf8'));
  });
});

test('HEAD works on every route of the plugin: same status and headers, no body', async () => {
  const server = await serve();
  for (const path of ['/docs', ...ASSETS.map(([file]) => `/docs/${file}`)]) {
    const getRes = await get(server, path);
    const head = await get(server, path, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe(getRes.headers.get('content-type'));
    expect(head.headers.get('cache-control')).toBe(getRes.headers.get('cache-control'));
    expect(await head.text()).toBe('');
  }
});

test('its routes set meta.openapi = false and are left out of the OpenAPI document', async () => {
  const server = await serve(undefined, '/api');
  const ui = server.routes().filter((r) => r.path.startsWith('/api/docs'));
  expect(ui.map((r) => r.path)).toEqual([
    '/api/docs',
    '/api/docs/swagger-ui.css',
    '/api/docs/swagger-ui-bundle.js',
    '/api/docs/swagger-ui-standalone-preset.js',
  ]);
  expect(ui.every((r) => r.meta.openapi === false)).toBe(true);
  const doc = (await (await get(server, '/api/openapi.json')).json()) as { paths: object };
  expect(Object.keys(doc.paths)).toEqual(['/pets/{id}']);
});

// Renders the page in headless Chromium (Playwright). Opt-in: KORI_BROWSER_TEST=1 (needs `playwright` and its
// Chromium installed; not a dependency of this repository, so CI skips it).
describe.skipIf(!process.env.KORI_BROWSER_TEST)('in a browser', () => {
  type Browser = {
    newPage(): Promise<{
      goto(url: string): Promise<unknown>;
      waitForSelector(selector: string, options: { timeout: number }): Promise<unknown>;
      textContent(selector: string): Promise<string | null>;
      on(event: 'pageerror', fn: (e: Error) => void): void;
    }>;
    close(): Promise<void>;
  };
  type Playwright = { chromium: { launch(): Promise<Browser> } };

  test('Swagger UI renders the API from the served document', { timeout: 60_000 }, async () => {
    const server = await serve(undefined, '/api');
    const http = createServer((req, res) => {
      void (async () => {
        const response = await server.fetch(new Request(`http://localhost${req.url ?? '/'}`, { method: req.method }));
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      })();
    });
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const { port } = http.address() as { port: number };
    const { chromium } = createRequire(import.meta.url)('playwright') as Playwright;
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const errors: Error[] = [];
      page.on('pageerror', (e) => errors.push(e));
      await page.goto(`http://127.0.0.1:${port}/api/docs`);
      await page.waitForSelector('.swagger-ui .info', { timeout: 30_000 });
      expect(await page.textContent('.swagger-ui .info .title')).toContain('Pets');
      await page.waitForSelector('.opblock-summary-path', { timeout: 30_000 });
      expect(await page.textContent('.opblock-summary-path')).toContain('/pets/{id}');
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await new Promise((resolve) => http.close(resolve));
    }
  });
});
