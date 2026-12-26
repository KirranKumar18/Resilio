import pg from 'pg';
import { Signer } from '@aws-sdk/rds-signer';
import { readFileSync } from 'node:fs';
import { secret } from './secrets.mjs';

let pool;
export function getPool() {
  if (!pool) {
    const signer = new Signer({ hostname: process.env.PGHOST, port: 5432,
      username: process.env.PGUSER, region: process.env.AWS_REGION || 'ap-south-1' });
    pool = new pg.Pool(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL,
      max: 2, connectionTimeoutMillis: 5000, statement_timeout: 5000 } : {
      host: process.env.PGHOST, database: process.env.PGDATABASE, user: process.env.PGUSER,
      port: 5432, password: process.env.DB_AUTH === 'password' ? secret('PGPASSWORD') : () => signer.getAuthToken(),
      ssl: process.env.DB_AUTH === 'password' ? false : { rejectUnauthorized: true, ca: readFileSync(new URL('./global-bundle.pem', import.meta.url), 'utf8') },
      max: 2, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000, statement_timeout: 5000,
    });
    pool.on('error', err => console.error(JSON.stringify({ event: 'database_pool_error', code: err.code })));
  }
  return pool;
}
