import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serveStatic } from '../static.mjs';

test('static hosting cannot read backend files outside the website folder', async () => {
  for (const path of ['/../db.mjs', '/%2e%2e/db.mjs', '/%2e%2e%2fpackage.json']) {
    assert.equal((await serveStatic(path, 'GET')).statusCode, 404);
  }
});
test('static hosting rejects malformed URLs and write methods', async () => {
  assert.equal((await serveStatic('/%zz', 'GET')).statusCode, 400);
  assert.equal((await serveStatic('/', 'POST')).statusCode, 405);
});
