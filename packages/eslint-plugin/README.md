# @korix/eslint-plugin

Lint rules for Kori apps, for ESLint (flat config) and as an Oxlint JS plugin.

## Rule: `no-discarded-value`

In Kori, `onStart`, `onRequest`, `onResponse`, `onError`, `prefix` and `applyPlugin` return a new value and leave the
one they are called on unchanged. A step or prefix applies only to routes registered on the returned value, so
dropping that value is a mistake that TypeScript does not catch: a dropped step is only found when `ready()` fails
with "attached to no route". This rule reports it while you edit.

```javascript
// Reported: the step is dropped, so /me runs without it.
app.onRequest(requireUser);
app.get('/me', handler);

// Reported: the /api prefix and its step are dropped together.
app.prefix('/api').onRequest(requireUser);
```

```javascript
// Not reported: the value is assigned, or the routes are chained onto it.
const api = app.prefix('/api').onRequest(requireUser);
api.get('/me', handler);

app.onRequest(requireUser).get('/me', handler);
```

What counts as dropped: a call to one of these methods (or the last call of a chain such as
`app.prefix('/a').onRequest(f)`) that is a whole statement, also behind `void` or `await`, or before a comma in a
sequence. A value that is assigned, returned, passed as an argument, exported, used by a further call (such as
`.get(...)`), or returned from an arrow function body is not reported. Route methods (`get`, `post`, ...) are not
reported: they register the route on the app and return the same value.

The rule only looks at syntax (no type information), so it reports any method with one of these names, whatever the
object. Option `methods` replaces the list:

```javascript
'@korix/no-discarded-value': ['error', { methods: ['onRequest', 'prefix'] }]
```

When a value is really meant to be dropped, disable the rule on that line and say why.

## ESLint

```javascript
// eslint.config.js
import korix from '@korix/eslint-plugin';

export default [korix.configs.recommended];
```

`configs.recommended` registers the plugin as `@korix` and enables `@korix/no-discarded-value` as an error. To
configure it yourself:

```javascript
// eslint.config.js
import korix from '@korix/eslint-plugin';

export default [
  {
    plugins: { '@korix': korix },
    rules: { '@korix/no-discarded-value': 'error' },
  },
];
```

## Oxlint

The plugin is named `korix` in Oxlint:

```json
{
  "jsPlugins": ["@korix/eslint-plugin"],
  "rules": {
    "korix/no-discarded-value": "error"
  }
}
```

## License

MIT
