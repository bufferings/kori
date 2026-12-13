#!/usr/bin/env node

import { checkBarrelInternal, checkDocs, checkSize, syncVersion } from './command/index.js';

function printUsage(): void {
  console.log('Usage: ks <command>');
  console.log('Commands:');
  console.log(
    '  sync-version [file-path]    Sync version to TypeScript file (path relative to src/, default: version.ts)',
  );
  console.log('  check-barrel-internal       Fail if barrel files export @internal/@packageInternal symbols');
  console.log('  check-docs                  Type-check the TypeScript code blocks of the docs and READMEs');
  console.log(
    '  check-size                  Report code lines against size-limits.json; fail on node: imports in core',
  );
}

async function main(): Promise<void> {
  const command = process.argv[2];

  switch (command) {
    case 'sync-version': {
      const filePath = process.argv[3];
      await syncVersion(filePath);
      break;
    }

    case 'check-barrel-internal': {
      checkBarrelInternal();
      break;
    }

    case 'check-docs': {
      checkDocs();
      break;
    }

    case 'check-size': {
      checkSize();
      break;
    }

    case '--help':
    case '-h':
    case undefined:
      printUsage();
      break;

    default:
      console.error(`Unknown command: ${command}`);
      printUsage();
      process.exit(1);
  }
}

main().catch((error) => {
  console.error('Error:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
