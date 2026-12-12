#!/usr/bin/env node

import { checkBarrelInternal, syncVersion } from './command/index.js';

function printUsage(): void {
  console.log('Usage: ks <command>');
  console.log('Commands:');
  console.log(
    '  sync-version [file-path]    Sync version to TypeScript file (path relative to src/, default: version.ts)',
  );
  console.log('  check-barrel-internal       Fail if barrel files export @internal/@packageInternal symbols');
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
