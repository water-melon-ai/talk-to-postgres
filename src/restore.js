import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { decryptBackup, backupTableNames } from './backups.js';

const args = process.argv.slice(2);
const filename = args.find((arg) => !arg.startsWith('--'));
const dryRun = args.includes('--dry-run');
const confirmation = args.find((arg) => arg.startsWith('--confirm-overwrite='))?.split('=')[1];
if (!filename || (!dryRun && !confirmation)) {
  console.error('Usage: npm run restore -- <backup-filename> --dry-run');
  console.error('       npm run restore -- <backup-filename> --confirm-overwrite=<database-name>');
  process.exit(2);
}
if (path.basename(filename) !== filename || !/^bi-assistant-.*\.json\.enc$/.test(filename)) throw new Error('Pass only an encrypted backup filename from the configured backup folder.');
if (!/^[0-9a-fA-F]{64}$/.test(process.env.BACKUP_ENCRYPTION_KEY || '')) throw new Error('Configure BACKUP_ENCRYPTION_KEY before restoring.');
const schema = process.env.BI_SCHEMA || 'bi_demo';
if (!/^[a-z_][a-z0-9_]*$/i.test(schema)) throw new Error('BI_SCHEMA must be a simple PostgreSQL schema name.');

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backupDirectory = path.resolve(process.env.BACKUP_DIR || path.join(projectRoot, 'backups'));
const encryptedText = await fs.readFile(path.join(backupDirectory, filename), 'utf8');
const payload = decryptBackup(encryptedText, process.env.BACKUP_ENCRYPTION_KEY);
if (payload.format !== 'northstar-database-json' || payload.version !== 1 || (payload.schema || 'bi_demo') !== schema) throw new Error('Backup format or schema does not match this application.');
for (const table of backupTableNames) if (!Array.isArray(payload.tables?.[table])) throw new Error(`Backup table data is missing: ${table}`);

const dbUrl = process.env.RESTORE_DATABASE_URL || process.env.DATABASE_URL;
const databaseName = dbUrl ? decodeURIComponent(new URL(dbUrl).pathname.replace(/^\//, '')) : process.env.PGDATABASE;
if (!databaseName) throw new Error('Set PGDATABASE or DATABASE_URL for the restore target.');
if (payload.database !== databaseName) throw new Error(`This snapshot belongs to database "${payload.database}". Configure that target database before restoring.`);
if (!dryRun && confirmation !== databaseName) throw new Error('The overwrite confirmation must exactly match the configured database name.');

const poolConfig = { max: 1, connectionTimeoutMillis: 5000, statement_timeout: 30000, application_name: 'northstar-bi-restore' };
if (dbUrl) poolConfig.connectionString = dbUrl;
else Object.assign(poolConfig, {
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
});
if (process.env.PGSSL === 'true') {
  poolConfig.ssl = process.env.PGSSL_CA
    ? { ca: await fs.readFile(process.env.PGSSL_CA, 'utf8'), rejectUnauthorized: true }
    : { rejectUnauthorized: true };
}
const pool = new pg.Pool(poolConfig);
const client = await pool.connect();
let total = 0;
const columns = {
  customers: ['customer_id', 'customer_name', 'region', 'created_at'],
  products: ['product_id', 'product_name', 'category', 'unit_price'],
  orders: ['order_id', 'customer_id', 'ordered_at', 'status'],
  order_items: ['order_item_id', 'order_id', 'product_id', 'quantity', 'unit_price'],
};

try {
  await client.query('BEGIN');
  await client.query('SET LOCAL statement_timeout = 30000');
  const exists = await client.query('SELECT to_regclass($1) AS relation', [`${schema}.customers`]);
  if (!exists.rows[0].relation) throw new Error(`Schema "${schema}" is not installed in the target database.`);
  await client.query(`TRUNCATE "${schema}".order_items, "${schema}".orders, "${schema}".products, "${schema}".customers RESTART IDENTITY CASCADE`);
  for (const table of ['customers', 'products', 'orders', 'order_items']) {
    const names = columns[table];
    for (const row of payload.tables[table]) {
      if (!row || typeof row !== 'object' || Array.isArray(row) || names.some((name) => row[name] === undefined)) {
        throw new Error(`Invalid record in ${table}.`);
      }
      const placeholders = names.map((_, index) => `$${index + 1}`).join(', ');
      await client.query(`INSERT INTO "${schema}"."${table}" (${names.map((name) => `"${name}"`).join(', ')}) VALUES (${placeholders})`, names.map((name) => row[name]));
      total++;
    }
    const sequence = { customers: 'customer_id', products: 'product_id', orders: 'order_id', order_items: 'order_item_id' }[table];
    await client.query(`SELECT setval(pg_get_serial_sequence($1, $2), COALESCE(MAX("${sequence}"), 1), COUNT(*) > 0) FROM "${schema}"."${table}"`, [`${schema}.${table}`, sequence]);
  }
  for (const table of ['customers', 'products', 'orders', 'order_items']) {
    const { rows } = await client.query(`SELECT COUNT(*)::INTEGER AS total FROM "${schema}"."${table}"`);
    if (Number(rows[0].total) !== payload.tables[table].length) throw new Error(`Verification failed after loading ${table}.`);
  }
  if (dryRun) await client.query('ROLLBACK');
  else await client.query('COMMIT');
  console.log(`${dryRun ? 'Restore dry run succeeded' : 'Restore completed'}: ${total} records for ${schema} from ${filename}.`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  client.release();
  await pool.end();
}
