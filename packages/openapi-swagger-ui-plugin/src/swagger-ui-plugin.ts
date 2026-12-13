import { defineKoriPlugin, type KoriPlugin } from '@korix/kori';

import {
  SWAGGER_UI_CSS,
  SWAGGER_UI_CSS_HASH,
  SWAGGER_UI_JS,
  SWAGGER_UI_JS_HASH,
  SWAGGER_UI_STANDALONE_PRESET_JS,
  SWAGGER_UI_STANDALONE_PRESET_JS_HASH,
} from './assets/index.js';

export type SwaggerUiOptions = {
  /** Where the page is served, relative to where the plugin is applied. Default `/docs`. */
  path?: string;
  /** The OpenAPI document's path, relative to where the plugin is applied. Default `/openapi.json`. */
  openApiPath?: string;
  /** The page title (HTML-escaped). Default `API Docs`. */
  title?: string;
};

const segments = (path: string) => path.split('/').filter(Boolean);
const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] ?? c);
/** A JS string literal that is safe inside an inline `<script>`. */
const jsString = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c');

const ASSETS = [
  { file: 'swagger-ui.css', type: 'text/css; charset=utf-8', body: SWAGGER_UI_CSS, hash: SWAGGER_UI_CSS_HASH },
  {
    file: 'swagger-ui-bundle.js',
    type: 'text/javascript; charset=utf-8',
    body: SWAGGER_UI_JS,
    hash: SWAGGER_UI_JS_HASH,
  },
  {
    file: 'swagger-ui-standalone-preset.js',
    type: 'text/javascript; charset=utf-8',
    body: SWAGGER_UI_STANDALONE_PRESET_JS,
    hash: SWAGGER_UI_STANDALONE_PRESET_JS_HASH,
  },
] as const;
const asset = (base: string, i: 0 | 1 | 2) => escapeHtml(`${base}/${ASSETS[i].file}?v=${ASSETS[i].hash}`);

function html(title: string, base: string, documentUrl: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" type="text/css" href="${asset(base, 0)}" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="${asset(base, 1)}"></script>
  <script src="${asset(base, 2)}"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: ${jsString(documentUrl)},
      dom_id: '#swagger-ui',
      deepLinking: true,
      presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
      plugins: [SwaggerUIBundle.plugins.DownloadUrl],
      layout: 'StandaloneLayout',
    });
  </script>
</body>
</html>`;
}

/**
 * A plugin serving Swagger UI at `GET options.path` (default `/docs`), with its CSS and JS (bundled from
 * swagger-ui-dist, no CDN) under that path, pointed at `options.openApiPath` (default `/openapi.json`). Both paths
 * are relative to where the plugin is applied. Its routes set `meta.openapi: false`, so openApi() leaves them out.
 * Apply it with `app.applyPlugin(swaggerUi())`, next to `openApi(...)`.
 */
// eslint-disable-next-line typescript/no-empty-object-type -- needs nothing, adds nothing
export function swaggerUi(options: SwaggerUiOptions = {}): KoriPlugin<{}, {}, {}, {}> {
  const path = '/' + segments(options.path ?? '/docs').join('/');
  const openApiPath = '/' + segments(options.openApiPath ?? '/openapi.json').join('/');
  const title = options.title ?? 'API Docs';
  const meta = { openapi: false };

  let plugin = defineKoriPlugin('swagger-ui').get(path, {
    meta,
    handler: function swaggerUiPage(ctx) {
      // the prefix the plugin was applied under: the request path without the segments of `path`
      const own = segments(ctx.req.url().pathname);
      const prefix = own.slice(0, own.length - segments(path).length).join('/');
      const at = (p: string) => (prefix ? `/${prefix}${p === '/' ? '' : p}` : p);
      const base = at(path) === '/' ? '' : at(path);
      return new Response(html(title, base, at(openApiPath)), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache, no-store, must-revalidate' },
      });
    },
  });
  for (const { file, type, body, hash } of ASSETS) {
    plugin = plugin.get(`${path === '/' ? '' : path}/${file}`, {
      meta,
      handler: function swaggerUiAsset(ctx) {
        const headers = { etag: `"${hash}"`, 'cache-control': 'public, max-age=31536000, immutable' };
        const tags = ctx.req
          .header('if-none-match')
          ?.split(',')
          .map((t) => t.trim().replace(/^W\//, ''));
        if (tags?.includes(`"${hash}"`) || tags?.includes('*')) {
          return new Response(null, { status: 304, headers });
        }
        return new Response(body, { headers: { ...headers, 'content-type': type } });
      },
    });
  }
  return plugin;
}
