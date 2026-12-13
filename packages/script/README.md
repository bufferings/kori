# @korix/script

Development CLI scripts for the Kori framework.

This is an internal tool used for development tasks across the Kori monorepo.

## Usage

The CLI is available as `ks` command:

```bash
ks <command>
```

## Commands

### `sync-version`

Synchronizes the package version from `package.json` to a TypeScript version file.

```bash
ks sync-version [file-path]
```

Arguments:

- `file-path` - Optional. Target file path relative to `src/` (default: `version.ts`)

Example:

```bash
# Sync to src/version.ts (default)
ks sync-version

# Sync to custom file
ks sync-version version/version.ts
```

### `check-barrel-internal`

Checks the barrel files (`index.ts`) under `src/` of the current package and fails if they export symbols they must not export:

- `@internal` symbols must not be exported from any barrel file.
- `@packageInternal` symbols must not be exported from the root barrel (`src/index.ts`).
- The root barrel must not re-export from an `_internal` folder.

This replaces the former type-aware ESLint rule `kori/no-barrel-internal`, because Oxlint JS plugins cannot use type information. It uses the TypeScript type checker and the package's `tsconfig.json`.

```bash
ks check-barrel-internal
```

### `check-docs`

Type-checks every TypeScript code block (` ```ts ` and ` ```typescript `) in `docs/**/*.md`, the root
`README.md` and `packages/*/README.md`, and checks that each page of `docs/en` and `docs/ja` has the same code blocks.
`@korix/example` runs it as `pnpm docs:check` (the blocks resolve packages from there); CI runs it from the root with
`pnpm docs:check`.

- Each block is a module of its own. Blocks named with a title (` ```ts [app.ts] `) on one page are files of one
  project and can import each other (`./app.js`); a name that repeats starts a new project.
- A block marked ` ```ts no-check ` is skipped. Use it only for code that is partial on purpose.
- A fence indented inside a list item (by any number of spaces) is found too; its lines are dedented by the fence's
  indent.
- ` ```js ` and ` ```javascript ` blocks are not type-checked (only compared between `docs/en` and `docs/ja`). In this
  repository they are ESLint configs and fragments that would each need a prelude, so keep code that matters in a
  ` ```ts ` block.
- Code that a block needs but should not show goes in an HTML comment right before the block:

  ```md
  <!-- docs-check prelude
  declare const db: { query(sql: string): Promise<unknown[]> };
  -->
  ```

  `<!-- docs-check page-prelude ... -->` applies to every block after it on the page.

```bash
ks check-docs
```

## License

MIT
