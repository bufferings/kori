import { describe, expect, test } from 'vitest';

import { createKori } from '../../../src/index.js';

import { stdSchemaOpenApiPlugin } from '../../../src/openapi/std/std-schema-openapi-plugin.js';

describe('std-schema-openapi-plugin', () => {
  test('creates plugin with Standard JSON Schema converter', () => {
    const app = createKori().applyPlugin(
      stdSchemaOpenApiPlugin({
        info: {
          title: 'Test API',
          version: '1.0.0',
        },
      }),
    );

    expect(app).toBeDefined();
  });
});
