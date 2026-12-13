# @korix/eslint-plugin

Lint rules for Kori apps, for ESLint (flat config) and as an Oxlint JS plugin.

## Rule: `no-discarded-value`

In Kori, `onStart`, `onRequest`, `onResponse`, `onError` and `prefix` return a new value and leave the one they are
called on unchanged. A step or prefix applies only to routes registered on the returned value, so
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
`app.prefix('/a').onRequest(f)`) that is a whole statement, also behind `void`, `await`, TypeScript's `!`, `as` or
`satisfies`, in either branch of `? :` or on the right side of `&&`, `||` or `??`, or before a comma in a sequence. A
value that is assigned, returned, passed as an argument, exported, used by a further call (such as `.get(...)`), or
returned from an arrow function body is not reported (also in a `forEach` callback, where it is in fact dropped).

`applyPlugin` is not in the list: a plugin that only registers routes (such as `openApi()`) can be applied as a
statement, and a dropped plugin that adds steps already makes `ready()` fail as unattached.

Route methods (`get`, `post`, ...) are not reported. On an app value they register the route and return the same value.
On a plugin value (`defineKoriPlugin`) they also return a new value, and the route exists only on that value; this rule
only looks at syntax, so it does not report a discarded `plugin.get(...)`. Chain the routes, or assign each result:

```javascript
// Not reported, but /a is lost: get() on a plugin returns a new plugin.
const lost = defineKoriPlugin('lost');
lost.get('/a', handler);

// Chained: both routes are on the plugin.
const plugin = defineKoriPlugin('p').get('/a', handler).get('/b', handler);
```

The rule reports any method with one of these names, whatever the object. Option `methods` replaces the list; to
report a dropped `applyPlugin` too:

```javascript
'@korix/no-discarded-value': ['error', { methods: ['onStart', 'onRequest', 'onResponse', 'onError', 'prefix', 'applyPlugin'] }]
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
