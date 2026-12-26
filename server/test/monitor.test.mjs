import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitorAuthorized } from '../secrets.mjs';
import { monitoring } from '../monitor.mjs';

test('monitoring stays closed when a password is missing or incorrect', async () => {
  process.env.DASHBOARD_TOKEN = '';
  assert.equal(monitorAuthorized({ authorization: 'Bearer anything' }), false);
  process.env.DASHBOARD_TOKEN = 'test-only-password-with-at-least-24-chars';
  assert.equal(monitorAuthorized({ authorization: 'Bearer wrong' }), false);
  assert.equal(monitorAuthorized({ authorization: 'Bearer test-only-password-with-at-least-24-chars' }), true);
  assert.equal((await monitoring({})).statusCode, 401);
  delete process.env.DASHBOARD_TOKEN;
});
