import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createBackup, decryptBackup, listBackups } from '../src/backups.js';

test('database snapshots are encrypted, authenticated, and listable', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'northstar-backup-test-'));
  const keyHex = crypto.randomBytes(32).toString('hex');
  const tableRows = {
    customers: [{ customer_id: 1, customer_name: 'Private Demo Customer', region: 'South', created_at: '2025-01-12' }],
    products: [{ product_id: 1, product_name: 'Demo Product', category: 'Demo', unit_price: '12.00' }],
    orders: [{ order_id: 1, customer_id: 1, ordered_at: '2026-10-01', status: 'completed' }],
    order_items: [{ order_item_id: 1, order_id: 1, product_id: 1, quantity: 2, unit_price: '12.00' }],
  };
  const calls = [];
  const pool = {
    async connect() {
      return {
        async query(sql) {
          calls.push(sql);
          const table = Object.keys(tableRows).find((name) => sql.includes(`.${name} `));
          return { rows: table ? tableRows[table] : [] };
        },
        release() {},
      };
    },
  };

  try {
    const created = await createBackup(pool, { directory, keyHex, database: 'bi_assistant_demo', schema: 'bi_demo' });
    const encrypted = await fs.readFile(path.join(directory, created.filename), 'utf8');
    assert.doesNotMatch(encrypted, /Private Demo Customer|Demo Product/);
    assert.match(encrypted, /aes-256-gcm/);
    const payload = decryptBackup(encrypted, keyHex);
    assert.equal(payload.format, 'northstar-database-json');
    assert.equal(payload.schema, 'bi_demo');
    assert.equal(payload.tables.customers[0].customer_name, 'Private Demo Customer');
    assert.equal(created.records, 4);
    assert.ok(calls.some((sql) => sql.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')));
    assert.ok(calls.includes('COMMIT'));
    assert.equal((await listBackups(directory)).length, 1);

    const tampered = JSON.parse(encrypted);
    tampered.ciphertext = `${tampered.ciphertext.slice(0, -2)}AA`;
    assert.throws(() => decryptBackup(JSON.stringify(tampered), keyHex));
    assert.throws(() => decryptBackup(encrypted, 'invalid-key'));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
