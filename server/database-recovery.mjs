import pg from 'pg';
import { Signer } from '@aws-sdk/rds-signer';
import { readFileSync } from 'node:fs';
import { getPool } from './db.mjs';
import { checkout } from './checkout.mjs';

const recoveryUser = 'resilio_recovery_probe';
const restoreHost = /^resilio-pitr-test\.[a-z0-9]+\.ap-south-1\.rds\.amazonaws\.com$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ssl = { rejectUnauthorized: true, ca: readFileSync(new URL('./global-bundle.pem', import.meta.url), 'utf8') };

// Direct IAM-authorized Lambda invocations only. No customer-facing API route.
export async function databaseRecovery(event) {
  const action = event.action;
  if (action === 'setup') {
    if (typeof event.username !== 'string' || typeof event.password !== 'string') throw new Error('Owner credentials required');
    const client = new pg.Client({ host: process.env.PGHOST, database: process.env.PGDATABASE, user: event.username,
      password: event.password, port: 5432, ssl, connectionTimeoutMillis: 10000 });
    try {
      await client.connect();
      await client.query('BEGIN');
      await client.query(`CREATE TABLE IF NOT EXISTS resilio_recovery_markers (
          id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
        DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'resilio_recovery_probe') THEN
          CREATE ROLE resilio_recovery_probe LOGIN CONNECTION LIMIT 2; END IF; END $$;
        GRANT rds_iam TO resilio_recovery_probe;
        GRANT CONNECT ON DATABASE resilio TO resilio_recovery_probe;
        GRANT USAGE ON SCHEMA public TO resilio_recovery_probe;
        GRANT SELECT ON resilio_recovery_markers TO resilio_recovery_probe;
        GRANT SELECT, INSERT, DELETE ON resilio_recovery_markers TO resilio_app;`);
      await client.query('COMMIT');
      return { ready: true };
    } finally { await client.end().catch(() => {}); }
  }
  if (action === 'probe') {
    await getPool().query('SELECT 1');
    return { connected: true };
  }
  if (action === 'check') {
    await getPool().query('SELECT id FROM resilio_recovery_markers LIMIT 1');
    return { ready: true };
  }
  if (typeof event.id !== 'string' || !uuid.test(event.id)) throw new Error('Invalid recovery marker');
  const db = getPool();
  if (action === 'prepare') {
    await db.query('INSERT INTO resilio_recovery_markers (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [event.id]);
    const result = await db.query('SELECT extract(epoch from created_at)::float8 AS created FROM resilio_recovery_markers WHERE id = $1', [event.id]);
    return { markerPresent: true, restoreAt: Math.max(Math.ceil(result.rows[0].created) + 2, Math.ceil(Date.now() / 1000) + 1) };
  }
  if (action === 'erase') {
    await db.query('DELETE FROM resilio_recovery_markers WHERE id = $1', [event.id]);
    const result = await db.query('SELECT EXISTS(SELECT 1 FROM resilio_recovery_markers WHERE id = $1) AS present', [event.id]);
    return { markerRemoved: !result.rows[0].present };
  }
  if (action === 'verify' || action === 'checkout') {
    if (typeof event.host !== 'string' || !restoreHost.test(event.host)) throw new Error('Invalid recovery database host');
    const username = action === 'checkout' ? 'resilio_app' : recoveryUser;
    const signer = new Signer({ hostname: event.host, port: 5432, username, region: 'ap-south-1' });
    const restored = new pg.Client({ host: event.host, port: 5432, user: username, database: process.env.PGDATABASE,
      password: () => signer.getAuthToken(), ssl, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
    try {
      await restored.connect();
      const backup = await restored.query('SELECT EXISTS(SELECT 1 FROM resilio_recovery_markers WHERE id = $1) AS present', [event.id]);
      const restoredMarkerPresent = backup.rows[0].present;
      if (action === 'verify') return { restoredMarkerPresent };
      if (!restoredMarkerPresent) throw new Error('Checkout requires the matching recovered marker');

      const catalog = await restored.query('SELECT data FROM products ORDER BY id LIMIT 1');
      const product = catalog.rows[0]?.data;
      if (!product?.variants?.[0]) throw new Error('Recovered catalog has no checkout item');
      const order = JSON.stringify({
        fullName: 'Recovery Drill', email: 'recovery@example.invalid', address: '1 Test Street',
        city: 'Mumbai', postalCode: '400001', country: 'India', shippingMethod: 'standard',
        items: [{ productId: product.id, variantId: product.variants[0].id, quantity: 1 }],
      });
      const { status, body: receipt } = await checkout(restored, order, event.id);
      const retry = await checkout(restored, order, event.id);
      const persisted = await restored.query('SELECT id FROM orders WHERE request_id = $1', [event.id]);
      const primary = await db.query('SELECT EXISTS(SELECT 1 FROM orders WHERE request_id = $1) AS present', [event.id]);
      return { status, orderId: receipt.orderId,
        persisted: persisted.rowCount === 1 && persisted.rows[0].id === receipt.orderId,
        retryVerified: retry.status === 200 && retry.body.orderId === receipt.orderId,
        primaryUnaffected: !primary.rows[0].present };
    } catch (error) {
      if (action === 'checkout' && ['28P01', '28000'].includes(error.code)) return { accessPending: true };
      throw error;
    } finally { await restored.end().catch(() => {}); }
  }
  throw new Error('Unsupported database recovery action');
}
