// Linted by tests/oxlint.test.ts with oxlint.json (the repo's own lint ignores this directory).
const api = app.prefix('/api');
api.onRequest(auth).get('/me', handler);
app.onRequest(auth);
app.prefix('/a').onError(handler);
