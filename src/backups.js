import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const BACKUP_VERSION = 1;
const TABLES = {
  customers: (schema) => `SELECT customer_id, customer_name, region, created_at::TEXT AS created_at FROM "${schema}".customers ORDER BY customer_id`,
  products: (schema) => `SELECT product_id, product_name, category, unit_price::TEXT AS unit_price FROM "${schema}".products ORDER BY product_id`,
  orders: (schema) => `SELECT order_id, customer_id, ordered_at::TEXT AS ordered_at, status FROM "${schema}".orders ORDER BY order_id`,
  order_items: (schema) => `SELECT order_item_id, order_id, product_id, quantity, unit_price::TEXT AS unit_price FROM "${schema}".order_items ORDER BY order_item_id`,
};

function safeSchema(schema = 'bi_demo') {
  if (!/^[a-z_][a-z0-9_]*$/i.test(schema)) throw new Error('Backup schema must be a simple PostgreSQL identifier.');
  return schema;
}

function keyFromHex(value) {
  if (!/^[0-9a-fA-F]{64}$/.test(value || '')) throw new Error('BACKUP_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes).');
  return Buffer.from(value, 'hex');
}

function encryptJson(json, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  return JSON.stringify({ format: 'northstar-encrypted-json', version: 1, algorithm: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') }, null, 2);
}

export function decryptBackup(envelopeText, keyHex) {
  const envelope = JSON.parse(envelopeText);
  if (envelope.format !== 'northstar-encrypted-json' || envelope.version !== 1 || envelope.algorithm !== 'aes-256-gcm') throw new Error('Unsupported backup format.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFromHex(keyHex), Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]).toString('utf8'));
}

export async function createBackup(pool, { directory, keyHex, database, schema = 'bi_demo' }) {
  schema = safeSchema(schema);
  const key = keyFromHex(keyHex);
  await fs.mkdir(directory, { recursive: true });
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tables = {};
    for (const [name, makeSql] of Object.entries(TABLES)) {
      const result = await client.query(makeSql(schema));
      tables[name] = result.rows;
    }
    await client.query('COMMIT');
    const generatedAt = new Date().toISOString();
    const payload = JSON.stringify({ format: 'northstar-database-json', version: BACKUP_VERSION, database, schema, generatedAt, tables });
    const stamp = generatedAt.replace(/[-:.]/g, '').replace('T', '-').replace('Z', 'Z');
    const filename = `bi-assistant-${stamp}.json.enc`;
    const target = path.join(directory, filename);
    const temporary = `${target}.tmp`;
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(encryptJson(payload, key), 'utf8');
      await handle.sync();
      await handle.close();
      await fs.rename(temporary, target);
    } catch (error) {
      await handle.close().catch(() => {});
      await fs.rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
    return { filename, generatedAt, bytes: Buffer.byteLength(payload), records: Object.values(tables).reduce((n, rows) => n + rows.length, 0) };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function listBackups(directory) {
  await fs.mkdir(directory, { recursive: true });
  const files = (await fs.readdir(directory)).filter((name) => /^bi-assistant-.*\.json\.enc$/.test(name)).sort().reverse();
  const results = [];
  for (const filename of files) {
    const stat = await fs.stat(path.join(directory, filename));
    results.push({ filename, createdAt: stat.mtime.toISOString(), sizeBytes: stat.size });
  }
  return results;
}

export async function pruneBackups(directory, retainCount = 30) {
  const files = await listBackups(directory);
  for (const backup of files.slice(Math.max(1, retainCount))) await fs.unlink(path.join(directory, backup.filename));
}

export function startBackupScheduler(pool, config) {
  let inFlight = null;
  let lastError = null;
  let lastSuccess = null;
  const run = () => {
    if (inFlight) return inFlight;
    inFlight = createBackup(pool, config)
      .then(async (result) => { lastSuccess = result; lastError = null; await pruneBackups(config.directory, config.retainCount); return result; })
      .catch((error) => { lastError = error.message; console.error('Scheduled backup failed:', error.message); throw error; })
      .finally(() => { inFlight = null; });
    return inFlight;
  };
  const refresh = async () => {
    try {
      const backups = await listBackups(config.directory);
      const newest = backups[0];
      if (!newest || Date.now() - Date.parse(newest.createdAt) >= config.intervalMs) await run();
    } catch (error) { lastError = error.message; console.error('Backup check failed:', error.message); }
  };
  const timer = setInterval(() => { void refresh(); }, config.intervalMs);
  timer.unref();
  void refresh();
  return {
    status: async () => {
      const recent = (await listBackups(config.directory)).slice(0, 10);
      return { enabled: true, intervalHours: config.intervalMs / 3600000, retentionCount: config.retainCount, recent, latest: recent[0] || null, lastSuccess, lastError };
    },
    runNow: run,
    stop: () => clearInterval(timer),
  };
}

export const backupTableNames = Object.keys(TABLES);
