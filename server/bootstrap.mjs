import pg from 'pg';
import { readFileSync } from 'node:fs';

export async function handler(event) {
  const { username, password } = event;
  const client = new pg.Client({ host: process.env.PGHOST, database: 'resilio', user: username,
    password, port: 5432, connectionTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: true, ca: readFileSync(new URL('./global-bundle.pem', import.meta.url), 'utf8') } });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(`CREATE TABLE IF NOT EXISTS products (id text PRIMARY KEY, data jsonb NOT NULL);
      CREATE TABLE IF NOT EXISTS orders (id text PRIMARY KEY, request_id uuid NOT NULL UNIQUE,
        request jsonb NOT NULL, receipt jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
      DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'resilio_app') THEN
        CREATE ROLE resilio_app LOGIN CONNECTION LIMIT 20; END IF; END $$;
      GRANT rds_iam TO resilio_app;
      GRANT CONNECT ON DATABASE resilio TO resilio_app;
      GRANT USAGE ON SCHEMA public TO resilio_app;
      GRANT SELECT ON products TO resilio_app;
      GRANT SELECT, INSERT ON orders TO resilio_app;`);
    const products = JSON.parse(readFileSync(new URL('./products.json', import.meta.url), 'utf8'));
    for (const product of products) await client.query(`INSERT INTO products (id, data) VALUES ($1, $2::jsonb)
      ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`, [product.id, JSON.stringify(product)]);
    await client.query('COMMIT');
    return { seededProducts: products.length, schema: 'ready', authentication: 'IAM' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw new Error(`Database setup failed: ${err.code || err.name}`);
  } finally { await client.end(); }
}
