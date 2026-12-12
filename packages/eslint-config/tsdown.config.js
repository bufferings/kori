import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/oxlint-plugin.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: false,
  sourcemap: true,
  // to use js extension instead of mjs
  fixedExtension: false,
});
