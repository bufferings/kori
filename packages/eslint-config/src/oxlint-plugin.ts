import { asciiOnlySource, noDuplicateExportFrom, noIndexImports } from './rules/index.js';

/**
 * Kori's custom lint rules packaged as an Oxlint JS plugin.
 *
 * `no-barrel-internal` is not included: it needs the TypeScript type checker,
 * which Oxlint JS plugins do not provide.
 */
const plugin = {
  meta: { name: 'kori' },
  rules: {
    'ascii-only-source': asciiOnlySource,
    'no-duplicate-export-from': noDuplicateExportFrom,
    'no-index-imports': noIndexImports,
  },
};

export default plugin;
