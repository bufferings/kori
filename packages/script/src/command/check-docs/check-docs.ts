import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import ts from 'typescript';

/**
 * Type-checks the TypeScript code blocks of the Markdown docs (`ks check-docs`).
 *
 * Which blocks:
 * - Every fenced block whose language is `ts` or `typescript`, in `docs/**\/*.md`, `README.md` and
 *   `packages/*\/README.md`, also when the fence is indented (in a list item). A block whose info string contains
 *   `no-check` (```ts no-check) is skipped: use it only for code that is partial on purpose.
 * - `js` / `javascript` blocks are not checked: they are configs and fragments (ESLint) that would each need a
 *   prelude. Keep code that matters in a `ts` block.
 *
 * How they are checked:
 * - Each block is its own module (file). Blocks named with a VitePress title (```ts [app.ts]) are files of one
 *   small project, so `import { api } from './app.js'` in ```ts [users.ts] sees the block named app.ts. A name that
 *   appears again on the same page starts a new project.
 * - A hidden prelude is code that is checked but not shown. Put an HTML comment right before the block (blank lines
 *   between are allowed):
 *
 *       <!-- docs-check prelude
 *       declare const db: { find(id: string): Promise<{ id: string } | undefined> };
 *       -->
 *       ```ts
 *
 *   `<!-- docs-check page-prelude ... -->` is added to every block after it on the same page.
 * - The files are virtual (nothing is written). They are placed in `baseDir`, which must be inside a package whose
 *   node_modules has the imported packages (`@korix/*`, `zod`), and are checked with the repository's strict settings.
 */

export type DocBlock = {
  /** 1-based line in the Markdown file of the first code line. */
  line: number;
  code: string;
  file?: string;
  noCheck: boolean;
  /** Hidden code checked before the block (page preludes first), each with the Markdown line of its first line. */
  preludes: { code: string; line: number }[];
};

export type DocUnit = { name: string; text: string; lines: (number | undefined)[] };
export type DocProblem = { file: string; line: number; column: number; message: string };

// Any indent: a fence in a nested list item is indented by 4 or more spaces. Its lines are dedented by that indent.
const FENCE_OPEN = /^(\s*)(`{3,}|~{3,})\s*([^\s`[{]*)(.*)$/;
const TS_LANGS = new Set(['ts', 'typescript']);
const PRELUDE_OPEN = /^ {0,3}<!--\s*docs-check\s+(page-prelude|prelude)\s*$/;
const TITLE = /\[([^\]]+)\]/;
/** A closing fence: only the fence character, at least as many as the opening fence. */
const closes = (line: string, fence: string) => {
  const t = line.trim();
  return t.length >= fence.length && t === fence[0]?.repeat(t.length);
};

/** The TypeScript blocks of a Markdown text, each with the preludes that apply to it. */
export function extractBlocks(markdown: string): DocBlock[] {
  const lines = markdown.split('\n');
  const blocks: DocBlock[] = [];
  const page: { code: string; line: number }[] = [];
  let pending: { code: string; line: number } | undefined;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i] ?? '';
    const prelude = PRELUDE_OPEN.exec(text);
    if (prelude) {
      const end = lines.findIndex((l, j) => j > i && l.trim() === '-->');
      if (end < 0) {
        throw new Error(`line ${i + 1}: docs-check comment is not closed by a line "-->"`);
      }
      const part = { code: lines.slice(i + 1, end).join('\n'), line: i + 2 };
      if (prelude[1] === 'page-prelude') {
        page.push(part);
      } else {
        pending = part;
      }
      i = end;
      continue;
    }
    const open = FENCE_OPEN.exec(text);
    if (!open) {
      if (text.trim() !== '') {
        pending = undefined; // a block prelude must come right before its block
      }
      continue;
    }
    const [, indent = '', fence = '```', lang = '', info = ''] = open;
    const close = lines.findIndex((l, j) => j > i && closes(l, fence));
    const end = close < 0 ? lines.length : close;
    if (TS_LANGS.has(lang.toLowerCase())) {
      const title = TITLE.exec(info)?.[1];
      blocks.push({
        line: i + 2,
        code: lines
          .slice(i + 1, end)
          .map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l.trimStart()))
          .join('\n'),
        noCheck: /(^|\s)no-check(\s|$)/.test(info),
        ...(title && { file: title }),
        preludes: [...page, ...(pending ? [pending] : [])],
      });
    }
    pending = undefined;
    i = end;
  }
  return blocks;
}

/** The checked blocks as virtual files: unnamed blocks each alone, named blocks grouped until a name repeats. */
export function toUnits(blocks: readonly DocBlock[]): DocUnit[] {
  const units: DocUnit[] = [];
  let group = 0;
  let names = new Set<string>();
  blocks.forEach((b, index) => {
    if (b.noCheck) {
      return;
    }
    let name: string;
    if (b.file) {
      if (names.has(b.file)) {
        group++;
        names = new Set();
      }
      names.add(b.file);
      name = `group-${group}/${b.file.replace(/\.(ts|tsx|mts)$/, '')}.ts`;
    } else {
      name = `block-${index + 1}.ts`;
    }
    const parts = [...b.preludes, { code: b.code, line: b.line }];
    units.push({
      name,
      text: parts.map((p) => p.code).join('\n'),
      lines: parts.flatMap((p) => p.code.split('\n').map((_, k) => p.line + k)),
    });
  });
  return units;
}

export const DOCS_COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  moduleDetection: ts.ModuleDetectionKind.Force,
  strict: true,
  noUncheckedIndexedAccess: true,
  verbatimModuleSyntax: true,
  skipLibCheck: true,
  noEmit: true,
  types: ['node'],
};

/**
 * Type-checks the TypeScript blocks of `markdownFiles` as virtual files under `baseDir`.
 * Returns one problem per diagnostic, located in the Markdown file (paths relative to `rootDir`).
 */
export function checkDocFiles(markdownFiles: readonly string[], rootDir: string, baseDir: string): DocProblem[] {
  const virtual = new Map<string, { md: string; unit: DocUnit }>();
  const problems: DocProblem[] = [];
  for (const md of markdownFiles) {
    const rel = relative(rootDir, md);
    let units: DocUnit[];
    try {
      units = toUnits(extractBlocks(readFileSync(md, 'utf8')));
    } catch (e) {
      problems.push({ file: rel, line: 1, column: 1, message: e instanceof Error ? e.message : String(e) });
      continue;
    }
    const dir = join(baseDir, rel.replace(/\.md$/, '').replace(/[^a-zA-Z0-9/_-]/g, '_'));
    for (const unit of units) {
      virtual.set(resolve(dir, unit.name), { md: rel, unit });
    }
  }

  const base = ts.createCompilerHost(DOCS_COMPILER_OPTIONS);
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (f) => virtual.has(resolve(f)) || base.fileExists(f),
    readFile: (f) => virtual.get(resolve(f))?.unit.text ?? base.readFile(f),
    directoryExists: (d) =>
      [...virtual.keys()].some((k) => k.startsWith(resolve(d) + '/')) || (base.directoryExists?.(d) ?? false),
    getSourceFile: (f, lang, onError, create) => {
      const v = virtual.get(resolve(f));
      return v ? ts.createSourceFile(f, v.unit.text, lang, true) : base.getSourceFile(f, lang, onError, create);
    },
  };
  const program = ts.createProgram([...virtual.keys()], DOCS_COMPILER_OPTIONS, host);

  for (const d of ts.getPreEmitDiagnostics(program)) {
    const message = ts.flattenDiagnosticMessageText(d.messageText, '\n');
    const v = d.file && virtual.get(resolve(d.file.fileName));
    if (!d.file || d.start === undefined || !v) {
      problems.push({ file: d.file ? relative(rootDir, d.file.fileName) : '(config)', line: 1, column: 1, message });
      continue;
    }
    const pos = d.file.getLineAndCharacterOfPosition(d.start);
    problems.push({
      file: v.md,
      line: v.unit.lines[pos.line] ?? 1,
      column: pos.character + 1,
      message: `${message} (TS${d.code}, ${v.unit.name})`,
    });
  }
  return problems;
}

/** Every fenced block (any language) and docs-check comment of a Markdown text, in order, with its first line. */
export function extractCode(markdown: string): { line: number; text: string }[] {
  const lines = markdown.split('\n');
  const out: { line: number; text: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i] ?? '';
    const fence = FENCE_OPEN.exec(text)?.[2];
    const comment = !fence && PRELUDE_OPEN.test(text);
    if (!fence && !comment) {
      continue;
    }
    const close = lines.findIndex((l, j) => j > i && (comment ? l.trim() === '-->' : closes(l, fence ?? '```')));
    const end = close < 0 ? lines.length - 1 : close;
    const indent = /^\s*/.exec(text)?.[0].length ?? 0;
    out.push({
      line: i + 1,
      text: lines
        .slice(i, end + 1)
        .map((l) => l.slice(indent))
        .join('\n'),
    });
    i = end;
  }
  return out;
}

/**
 * The pages of `docs/<a>` and `docs/<b>` must be the same set, with the same code blocks (and docs-check comments)
 * in the same order: only the prose is translated.
 */
export function compareLocales(rootDir: string, a = 'en', b = 'ja'): DocProblem[] {
  const list = (locale: string) => {
    const dir = join(rootDir, 'docs', locale);
    return existsSync(dir)
      ? findDocFiles(rootDir)
          .filter((f) => f.startsWith(dir + '/'))
          .map((f) => relative(dir, f))
      : [];
  };
  const pages = new Set([...list(a), ...list(b)]);
  const problems: DocProblem[] = [];
  for (const page of [...pages].sort()) {
    const [pa, pb] = [a, b].map((l) => join(rootDir, 'docs', l, page)) as [string, string];
    const missing = [pa, pb].find((f) => !existsSync(f));
    if (missing) {
      problems.push({
        file: relative(rootDir, missing),
        line: 1,
        column: 1,
        message: 'page is missing in this locale',
      });
      continue;
    }
    const [ca, cb] = [pa, pb].map((f) => extractCode(readFileSync(f, 'utf8')));
    const n = Math.max(ca?.length ?? 0, cb?.length ?? 0);
    for (let k = 0; k < n; k++) {
      if (ca?.[k]?.text !== cb?.[k]?.text) {
        problems.push({
          file: relative(rootDir, pb),
          line: cb?.[k]?.line ?? 1,
          column: 1,
          message: `code block ${k + 1} differs from ${relative(rootDir, pa)}:${ca?.[k]?.line ?? '(none)'}`,
        });
        break;
      }
    }
  }
  return problems;
}

/** `docs/**\/*.md` (not `.vitepress`), the root README.md and every packages/*\/README.md. */
export function findDocFiles(rootDir: string): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        return entry.startsWith('.') || entry === 'node_modules' ? [] : walk(full);
      }
      return entry.endsWith('.md') ? [full] : [];
    });
  const docs = existsSync(join(rootDir, 'docs')) ? walk(join(rootDir, 'docs')) : [];
  const packages = join(rootDir, 'packages');
  const readmes = existsSync(packages)
    ? readdirSync(packages)
        .map((p) => join(packages, p, 'README.md'))
        .filter((f) => existsSync(f))
    : [];
  return [...docs, ...[join(rootDir, 'README.md')].filter((f) => existsSync(f)), ...readmes].sort();
}

function findWorkspaceRoot(start: string): string {
  let dir = resolve(start);
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error('pnpm-workspace.yaml not found');
    }
    dir = parent;
  }
  return dir;
}

/** CLI: checks every doc file; the virtual files live under `<cwd>/.docs-check` (resolved from the cwd package). */
export function checkDocs(cwd: string = process.cwd()): void {
  const rootDir = findWorkspaceRoot(cwd);
  const files = findDocFiles(rootDir);
  const blocks = files.flatMap((f) => extractBlocks(readFileSync(f, 'utf8')));
  const skipped = blocks.filter((b) => b.noCheck).length;
  const problems = [...compareLocales(rootDir), ...checkDocFiles(files, rootDir, join(cwd, '.docs-check'))];
  for (const p of problems) {
    console.error(`${p.file}:${p.line}:${p.column} ${p.message}`);
  }
  console.log(
    `check-docs: ${files.length} files, ${blocks.length - skipped} TypeScript blocks checked, ${skipped} marked no-check, ${problems.length} problem(s)`,
  );
  if (problems.length > 0) {
    process.exit(1);
  }
}
