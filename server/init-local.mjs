import pg from 'pg';
import { readFileSync } from 'node:fs';
import { secret } from './secrets.mjs';

const client = new pg.Client({ host: process.env.PGHOST || 'db', database: 'resilio',
  user: 'resilio_owner', password: secret('DB_OWNER_PASSWORD'), connectionTimeoutMillis: 10000 });
try {
  await client.connect();
  await client.query('BEGIN');
  await client.query(`CREATE TABLE IF NOT EXISTS products (id text PRIMARY KEY, data jsonb NOT NULL);
    CREATE TABLE IF NOT EXISTS orders (id text PRIMARY KEY, request_id uuid NOT NULL UNIQUE,
      request jsonb NOT NULL, receipt jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS demo_control (id integer PRIMARY KEY CHECK(id=1), state jsonb NOT NULL);
    INSERT INTO demo_control VALUES(1, '{}') ON CONFLICT(id) DO NOTHING;
    DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='resilio_app') THEN
      CREATE ROLE resilio_app LOGIN CONNECTION LIMIT 20; END IF; END $$;`);
  await client.query(`ALTER ROLE resilio_app PASSWORD ${pg.escapeLiteral(secret('PGPASSWORD'))}`);
  await client.query(`GRANT CONNECT ON DATABASE resilio TO resilio_app;
    GRANT USAGE ON SCHEMA public TO resilio_app;
    GRANT SELECT ON products TO resilio_app;
    GRANT SELECT, INSERT ON orders TO resilio_app;
    GRANT SELECT, UPDATE ON demo_control TO resilio_app;`);
  const products = JSON.parse(readFileSync(new URL('./products.json', import.meta.url), 'utf8'));
  for (const p of products) await client.query('INSERT INTO products(id,data) VALUES($1,$2::jsonb) ON CONFLICT(id) DO NOTHING', [p.id, JSON.stringify(p)]);
  await client.query('COMMIT');
  console.log(`Database ready with ${products.length} initial products. Existing orders are preserved.`);
} catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
finally { await client.end(); }
