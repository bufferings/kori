import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';

import ts from 'typescript';

/**
 * Limits read from `size-limits.json` at the repository root.
 *
 * - `core`: the core package and its code-line cap.
 * - `total`: packages counted together and their combined cap.
 * - `noNodeImports`: packages whose source must not import `node:*` modules.
 * - `enforce`: when false, caps are reported but do not fail. `node:` imports always fail.
 * - `exclude`: files or directories (relative to `packages/`) not counted, such as generated data modules.
 */
export type SizeLimits = {
  enforce: boolean;
  core: { package: string; max: number };
  total: { packages: string[]; max: number };
  noNodeImports: string[];
  exclude?: string[];
};

export type PackageSize = { package: string; files: number; lines: number };

export type NodeImport = { file: string; line: number; specifier: string };

export type SizeReport = {
  core: PackageSize & { max: number; over: boolean };
  total: { packages: PackageSize[]; lines: number; max: number; over: boolean };
  nodeImports: NodeImport[];
  enforce: boolean;
  ok: boolean;
};

const SOURCE_FILE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

function listSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const result: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      result.push(...listSourceFiles(full));
    } else if (SOURCE_FILE.test(entry) && !TEST_FILE.test(entry) && !entry.endsWith('.d.ts')) {
      result.push(full);
    }
  }
  return result.sort();
}

/**
 * Count code lines: lines that hold at least one token that is not whitespace or a comment.
 * Blank lines, comment-only lines and lines inside block comments are not counted.
 * A multi-line string or template counts every line it spans.
 */
export function countCodeLines(text: string): number {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      lineStarts.push(i + 1);
    }
  }
  const lineOf = (pos: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((lineStarts[mid] ?? 0) <= pos) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo;
  };
  const lines = new Set<number>();
  const braces: ('brace' | 'template')[] = [];
  let previous: ts.SyntaxKind | undefined;
  let previousText = '';

  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (kind === ts.SyntaxKind.CloseBraceToken && braces.pop() === 'template') {
      kind = scanner.reScanTemplateToken(false);
    } else if (
      (kind === ts.SyntaxKind.SlashToken || kind === ts.SyntaxKind.SlashEqualsToken) &&
      !endsExpression(previous, previousText)
    ) {
      kind = scanner.reScanSlashToken();
    }

    if (kind === ts.SyntaxKind.OpenBraceToken) {
      braces.push('brace');
    } else if (kind === ts.SyntaxKind.TemplateHead || kind === ts.SyntaxKind.TemplateMiddle) {
      braces.push('template');
    }

    const start = lineOf(scanner.getTokenStart());
    const end = lineOf(Math.max(scanner.getTokenStart(), scanner.getTokenEnd() - 1));
    for (let line = start; line <= end; line++) {
      lines.add(line);
    }
    previous = kind;
    previousText = scanner.getTokenText();
  }
  return lines.size;
}

/** Keywords after which a `/` starts a regular expression, not a division. */
const REGEX_AFTER_KEYWORD = new Set([
  'return',
  'typeof',
  'case',
  'do',
  'else',
  'in',
  'instanceof',
  'new',
  'delete',
  'void',
  'throw',
  'yield',
  'await',
  'of',
]);

function endsExpression(kind: ts.SyntaxKind | undefined, text: string): boolean {
  switch (kind) {
    case undefined:
      return false;
    case ts.SyntaxKind.NumericLiteral:
    case ts.SyntaxKind.BigIntLiteral:
    case ts.SyntaxKind.StringLiteral:
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
    case ts.SyntaxKind.TemplateTail:
    case ts.SyntaxKind.RegularExpressionLiteral:
    case ts.SyntaxKind.CloseParenToken:
    case ts.SyntaxKind.CloseBracketToken:
    case ts.SyntaxKind.CloseBraceToken:
    case ts.SyntaxKind.PlusPlusToken:
    case ts.SyntaxKind.MinusMinusToken:
    case ts.SyntaxKind.PrivateIdentifier:
      return true;
    default:
      // Identifiers and keywords used as names (`type`, `string`, `get`, `this`, ...) end an expression.
      return /^[A-Za-z_$][\w$]*$/.test(text) && !REGEX_AFTER_KEYWORD.has(text);
  }
}

const NODE_BUILTINS = new Set(builtinModules);

/** `node:*`, or a bare Node built-in such as `fs` or `fs/promises`. */
function isNodeBuiltin(specifier: string): boolean {
  return (
    specifier.startsWith('node:') || NODE_BUILTINS.has(specifier) || NODE_BUILTINS.has(specifier.split('/')[0] ?? '')
  );
}

/** Find Node built-in module specifiers in import/export/require statements. */
export function findNodeImports(text: string): { line: number; specifier: string }[] {
  const source = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, false);
  const found: { line: number; specifier: string }[] = [];
  const visit = (node: ts.Node): void => {
    let specifier: ts.Expression | undefined;
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      specifier = node.moduleSpecifier;
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
      node.arguments.length > 0
    ) {
      specifier = node.arguments[0];
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      specifier = node.argument.literal;
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      specifier = node.moduleReference.expression;
    }
    if (specifier && ts.isStringLiteralLike(specifier) && isNodeBuiltin(specifier.text)) {
      found.push({
        line: source.getLineAndCharacterOfPosition(specifier.getStart(source)).line + 1,
        specifier: specifier.text,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function measurePackage(packagesDir: string, name: string, exclude: readonly string[] = []): PackageSize {
  const skip = exclude.map((e) => join(packagesDir, e));
  const files = listSourceFiles(join(packagesDir, name, 'src')).filter(
    (f) => !skip.some((e) => f === e || f.startsWith(e.endsWith(sep) ? e : e + sep)),
  );
  const lines = files.reduce((sum, f) => sum + countCodeLines(readFileSync(f, 'utf8')), 0);
  return { package: name, files: files.length, lines };
}

export function readSizeLimits(rootDir: string): SizeLimits {
  return JSON.parse(readFileSync(join(rootDir, 'size-limits.json'), 'utf8')) as SizeLimits;
}

export function checkSizeReport(rootDir: string, limits: SizeLimits = readSizeLimits(rootDir)): SizeReport {
  const packagesDir = join(rootDir, 'packages');
  const coreDir = limits.core.package + '/';
  const inCore = (limits.exclude ?? []).filter((e) => e === limits.core.package || e.startsWith(coreDir));
  if (inCore.length > 0) {
    // The core cap is the point of this check: nothing under the core package may be left out of it.
    throw new Error(`size-limits.json "exclude" may not name the core package: ${inCore.join(', ')}`);
  }
  const core = measurePackage(packagesDir, limits.core.package, limits.exclude);
  const packages = limits.total.packages.map((p) => measurePackage(packagesDir, p, limits.exclude));
  const totalLines = packages.reduce((sum, p) => sum + p.lines, 0);

  const nodeImports: NodeImport[] = [];
  for (const name of limits.noNodeImports) {
    for (const file of listSourceFiles(join(packagesDir, name, 'src'))) {
      for (const hit of findNodeImports(readFileSync(file, 'utf8'))) {
        nodeImports.push({ file: relative(rootDir, file), ...hit });
      }
    }
  }

  const coreOver = core.lines > limits.core.max;
  const totalOver = totalLines > limits.total.max;
  const ok = nodeImports.length === 0 && (!limits.enforce || (!coreOver && !totalOver));
  return {
    core: { ...core, max: limits.core.max, over: coreOver },
    total: { packages, lines: totalLines, max: limits.total.max, over: totalOver },
    nodeImports,
    enforce: limits.enforce,
    ok,
  };
}

export function formatSizeReport(report: SizeReport): string {
  const mark = (over: boolean): string => (over ? (report.enforce ? 'FAIL' : 'over (not enforced)') : 'ok');
  const out: string[] = [];
  out.push(
    `Core @korix/${report.core.package}: ${report.core.lines} / ${report.core.max} code lines  ${mark(report.core.over)}`,
  );
  out.push(`Total: ${report.total.lines} / ${report.total.max} code lines  ${mark(report.total.over)}`);
  for (const p of report.total.packages) {
    out.push(`  @korix/${p.package}: ${p.lines} lines in ${p.files} files`);
  }
  if (report.nodeImports.length > 0) {
    out.push('Node built-in imports (not allowed):');
    for (const n of report.nodeImports) {
      out.push(`  ${n.file}:${n.line} ${n.specifier}`);
    }
  } else {
    out.push('Node built-in imports: none');
  }
  if (!report.enforce) {
    out.push('Line caps are reported only (size-limits.json "enforce": false).');
  }
  return out.join('\n');
}

/** CLI entry: report sizes, fail on `node:` imports, and fail on caps when enforced. */
export function checkSize(rootDir: string = findRepoRoot(process.cwd())): void {
  const report = checkSizeReport(rootDir);
  console.log(formatSizeReport(report));
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Size\n\n\`\`\`\n${formatSizeReport(report)}\n\`\`\`\n`);
  }
  if (!report.ok) {
    process.exit(1);
  }
}

export function findRepoRoot(start: string): string {
  let dir = resolve(start);
  while (!existsSync(join(dir, 'size-limits.json'))) {
    const parent = resolve(dir, '..');
    if (parent === dir) {
      throw new Error('size-limits.json not found');
    }
    dir = parent;
  }
  return dir;
}
