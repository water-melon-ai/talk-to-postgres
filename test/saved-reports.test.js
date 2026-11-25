import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSavedReportStore } from '../src/saved-reports.js';

test('saved reports persist across store instances and validate their analytics spec', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'northstar-reports-test-'));
  try {
    const store = createSavedReportStore(directory);
    const created = await store.create({ name: 'Monthly revenue', metric: 'revenue', dimension: 'month', period: 'last_12_months' });
    assert.equal(created.sort, 'desc');
    assert.equal((await createSavedReportStore(directory).list())[0].name, 'Monthly revenue');
    const updated = await store.update(created.id, { name: 'Executive revenue', sort: 'asc' });
    assert.equal(updated.name, 'Executive revenue');
    assert.equal(updated.sort, 'asc');
    await assert.rejects(store.create({ name: 'Bad report', metric: 'revenue; delete', dimension: 'region', period: 'all_time' }), { status: 400 });
    await assert.rejects(store.create({ name: 'Not meaningful', metric: 'average_order_value', dimension: 'product', period: 'all_time' }), { status: 400 });
    assert.equal((await store.remove(created.id)).id, created.id);
    assert.deepEqual(await store.list(), []);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('concurrent saved report changes are serialized without losing entries', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'northstar-reports-race-'));
  try {
    const store = createSavedReportStore(directory);
    await Promise.all(Array.from({ length: 12 }, (_, index) => store.create({ name: `Report ${index}`, metric: 'orders', dimension: 'region', period: 'all_time' })));
    assert.equal((await store.list()).length, 12);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
