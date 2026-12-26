import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

export function secret(name) {
  return process.env[`${name}_FILE`] ? readFileSync(process.env[`${name}_FILE`], 'utf8').trim() : process.env[name] || '';
}
export function monitorAuthorized(headers = {}) {
  const expected = secret('DASHBOARD_TOKEN');
  const supplied = (headers.authorization || '').replace(/^Bearer /, '');
  return expected.length >= 24 && Buffer.byteLength(expected) === Buffer.byteLength(supplied) &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}
