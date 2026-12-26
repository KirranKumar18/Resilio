import test from 'node:test';
import assert from 'node:assert/strict';
import { activeFault, demoEnabled, controlDemo } from '../demo.mjs';

test('demo faults expire independently of browser timers', () => {
  const fault = { mode: 'error', expiresAt: '2026-01-01T00:02:00Z' };
  assert.equal(activeFault(fault, Date.parse('2026-01-01T00:01:59Z')), fault);
  assert.equal(activeFault(fault, Date.parse(fault.expiresAt)), null);
  assert.equal(activeFault({ ...fault, mode: 'reset' }, 0), null);
  assert.equal(activeFault({ ...fault, expiresAt: 'invalid' }), null);
});
test('AWS and default environments cannot execute demo faults', async () => {
  const saved = { ...process.env };
  try {
    process.env.DEMO_FAULTS = 'true'; process.env.KUBERNETES_SERVICE_HOST = 'test'; process.env.AWS_LAMBDA_FUNCTION_NAME = 'production';
    assert.equal(demoEnabled(), false);
    assert.equal((await controlDemo({})).statusCode, 404);
    delete process.env.AWS_LAMBDA_FUNCTION_NAME; delete process.env.KUBERNETES_SERVICE_HOST;
    assert.equal(demoEnabled(), false);
    process.env.KUBERNETES_SERVICE_HOST = 'test';
    assert.equal((await controlDemo({ headers: {} })).statusCode, 401);
  } finally { process.env = saved; }
});
