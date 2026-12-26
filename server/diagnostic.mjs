import { lookup } from 'node:dns/promises';
import { connect } from 'node:net';
import { Signer } from '@aws-sdk/rds-signer';
import { getPool } from './db.mjs';

// Only callable with an IAM-authorized direct Lambda invocation, never from a URL event.
export async function diagnostic() {
  const result = { credentialsPresent: Boolean(process.env.AWS_ACCESS_KEY_ID) };
  try { result.dns = await lookup(process.env.PGHOST); } catch (e) { result.dns = e.code; }
  result.tcp = await new Promise(resolve => {
    const socket = connect({ host: process.env.PGHOST, port: 5432 });
    socket.setTimeout(4000);
    socket.once('connect', () => { socket.destroy(); resolve('connected'); });
    socket.once('timeout', () => { socket.destroy(); resolve('timeout'); });
    socket.once('error', err => resolve(err.code));
  });
  try {
    const signer = new Signer({ hostname: process.env.PGHOST, port: 5432,
      username: process.env.PGUSER, region: process.env.AWS_REGION });
    const token = await signer.getAuthToken();
    result.iam = token.length > 0 ? 'generated' : 'empty';
  } catch (e) { result.iam = e.name; }
  try { await getPool().query('SELECT 1'); result.database = 'connected'; }
  catch (e) { result.database = { code: e.code, message: e.message.slice(0, 120) }; }
  return result;
}
