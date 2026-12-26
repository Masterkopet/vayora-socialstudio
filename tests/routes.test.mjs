import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

// Next.js only hands a request to the Studio service when a route file exists for the path. A login callback that is registered in
// the service but has no route file answers "This page could not be found" (this happened to /auth/facebook/callback).
test('every /auth/... callback the service registers has a Next.js route file', async () => {
  const source = await readFile(path.join(root, 'src/server.mjs'), 'utf8');
  const callbacks = [...source.matchAll(/app\.get\('(\/auth\/[a-z-]+\/callback)'/g)].map(m => m[1]);
  assert.ok(callbacks.length >= 4, 'the callbacks were found: ' + callbacks.join(', '));
  for (const route of callbacks) await access(path.join(root, 'src/app', route, 'route.js')).catch(() => assert.fail(`${route} has no src/app${route}/route.js`));
});
