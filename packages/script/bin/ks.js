#!/usr/bin/env node
// Committed shim so that pnpm can link the `ks` bin at install time, before `dist/` is built.
// oxlint-disable-next-line kori/no-index-imports -- the shim must point at the built CLI entry
import '../dist/cli.js';
