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

## License

MIT
