# @korix/eslint-config

Kori's custom lint rules, used through Oxlint's JS plugin support.

The package name is kept for now; the ESLint configuration itself was removed when the repository moved to Oxlint and Oxfmt.

| Rule                            | Description                                              |
| ------------------------------- | -------------------------------------------------------- |
| `kori/ascii-only-source`        | Enforce ASCII-only characters in source code files       |
| `kori/no-duplicate-export-from` | Prevent duplicate export statements from the same module |
| `kori/no-index-imports`         | Enforce import restrictions for index files              |

Load it from `.oxlintrc.json`:

```json
{
  "jsPlugins": ["@korix/eslint-config/oxlint-plugin"]
}
```

The rules are written against the ESLint rule API and tested with `@typescript-eslint/rule-tester`.

## License

MIT
