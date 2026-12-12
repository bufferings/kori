import { readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

import ts from 'typescript';

/** Matches a module path that goes through an `_internal` folder segment. */
const INTERNAL_FOLDER = /(^|\/)_internal(\/|$)/;

type Visibility = 'internal' | 'packageInternal' | 'public';

export type BarrelViolation = {
  file: string;
  name: string;
  visibility: Exclude<Visibility, 'public'> | '_internal folder';
  barrel: 'root' | 'folder-level';
};

function findIndexFiles(dir: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      result.push(...findIndexFiles(full));
    } else if (entry === 'index.ts') {
      result.push(full);
    }
  }
  return result;
}

function formatDiagnostics(diagnostics: readonly ts.Diagnostic[]): string {
  return ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: (f) => f,
    getCurrentDirectory: () => process.cwd(),
    getNewLine: () => '\n',
  });
}

function getVisibility(symbol: ts.Symbol): Visibility {
  const tags = symbol.getJsDocTags().map((t) => t.name);
  if (tags.includes('internal')) {
    return 'internal';
  }
  if (tags.includes('packageInternal')) {
    return 'packageInternal';
  }
  return 'public';
}

/**
 * Find barrel files (`index.ts`) under `srcDir` that export symbols they must not export.
 *
 * - `@internal` symbols must not be exported from any barrel.
 * - `@packageInternal` symbols must not be exported from the root barrel (`src/index.ts`).
 * - The root barrel must not re-export from an `_internal` folder.
 *
 * Replaces the type-aware ESLint rule `kori/no-barrel-internal`, which Oxlint cannot run.
 */
export function findBarrelViolations(srcDir: string, tsconfigPath: string): BarrelViolation[] {
  const rootIndex = resolve(srcDir, 'index.ts');
  const indexFiles = findIndexFiles(resolve(srcDir));

  const config = ts.readConfigFile(tsconfigPath, (p) => ts.sys.readFile(p));
  if (config.error) {
    throw new Error(formatDiagnostics([config.error]));
  }
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, resolve(tsconfigPath, '..'));
  if (parsed.errors.length > 0) {
    throw new Error(formatDiagnostics(parsed.errors));
  }
  const program = ts.createProgram({ rootNames: indexFiles, options: parsed.options });
  const checker = program.getTypeChecker();

  const violations: BarrelViolation[] = [];
  for (const file of indexFiles) {
    const sourceFile = program.getSourceFile(file);
    if (!sourceFile) {
      continue;
    }
    const isRoot = resolve(file) === rootIndex;
    const barrel = isRoot ? 'root' : 'folder-level';
    const rel = relative(process.cwd(), file).split(sep).join('/');

    if (isRoot) {
      for (const stmt of sourceFile.statements) {
        if (
          ts.isExportDeclaration(stmt) &&
          stmt.moduleSpecifier &&
          ts.isStringLiteral(stmt.moduleSpecifier) &&
          INTERNAL_FOLDER.test(stmt.moduleSpecifier.text)
        ) {
          violations.push({ file: rel, name: stmt.moduleSpecifier.text, visibility: '_internal folder', barrel });
        }
      }
    }

    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    if (!moduleSymbol) {
      continue;
    }
    for (const exported of checker.getExportsOfModule(moduleSymbol)) {
      const target = (exported.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(exported) : exported;
      const visibility = getVisibility(target);
      if (visibility === 'internal' || (visibility === 'packageInternal' && isRoot)) {
        violations.push({ file: rel, name: exported.getName(), visibility, barrel });
      }
    }
  }
  return violations;
}

/** CLI entry: checks `src/` of the current package and exits non-zero on violations. */
export function checkBarrelInternal(): void {
  const violations = findBarrelViolations('src', 'tsconfig.json');
  for (const v of violations) {
    console.error(`${v.file}: cannot export ${v.visibility} symbol "${v.name}" from ${v.barrel} barrel file`);
  }
  if (violations.length > 0) {
    process.exitCode = 1;
  }
}
