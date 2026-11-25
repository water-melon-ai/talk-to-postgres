import test from 'node:test';
import assert from 'node:assert/strict';
import { answerBusinessQuestion, compileAnalyticsPlan } from '../src/assistant.js';

test('guided planner answers common business questions with a fixed SQL query', async () => {
  const queries = [];
  const pool = { query: async (sql) => { queries.push(sql); return { rows: [{ label: 'All records', value: '542.42' }] }; } };
  const result = await answerBusinessQuestion(pool, 'How much revenue did we generate last month?', { currency: 'USD' });

  assert.equal(result.supported, true);
  assert.equal(result.metric, 'revenue');
  assert.equal(result.groupBy, 'none');
  assert.match(result.answer, /\$542\.42/);
  assert.match(queries[0], /^SELECT/);
  assert.match(queries[0], /previous|INTERVAL '1 month'/i);
});

test('groups product performance by completed units and avoids SQL from the question', async () => {
  const queries = [];
  const pool = { query: async (sql) => { queries.push(sql); return { rows: [{ label: 'Desk Lamp', value: '10' }] }; } };
  const result = await answerBusinessQuestion(pool, 'Which product sold the fewest units?; DROP TABLE customers;', { schema: 'bi_demo' });

  assert.equal(result.supported, true);
  assert.equal(result.metric, 'units_sold');
  assert.equal(result.groupBy, 'product');
  assert.match(queries[0], /o\.status = 'completed'/);
  assert.match(queries[0], /ORDER BY value ASC/);
  assert.doesNotMatch(queries[0], /DROP TABLE|customers;/i);
});

test('rejects unsupported and causality questions without running SQL', async () => {
  let queryCount = 0;
  const pool = { query: async () => { queryCount++; return { rows: [] }; } };
  const unsupported = await answerBusinessQuestion(pool, 'What is the weather next week?');
  const causal = await answerBusinessQuestion(pool, 'Why did sales decrease?');

  assert.equal(unsupported.supported, false);
  assert.match(unsupported.answer, /can’t answer that from the connected database/i);
  assert.match(causal.answer, /no campaign, pricing-change, or customer-feedback data/i);
  assert.equal(queryCount, 0);
});

test('answers how much was lost with cancelled and refunded order values', async () => {
  let calledSql = '';
  let calledValues = [];
  const pool = { query: async (sql, values) => {
    calledSql = sql;
    calledValues = values;
    return { rows: [
      { label: 'cancelled', value: '360.00', orders: '1' },
      { label: 'refunded', value: '277.50', orders: '1' },
    ] };
  } };
  const result = await answerBusinessQuestion(pool, 'How much did we lose last month?', { currency: 'USD' });

  assert.equal(result.supported, true);
  assert.equal(result.metric, 'sales_by_status');
  assert.match(result.answer, /\$637\.50/);
  assert.match(result.answer, /Cancelled: \$360\.00 across 1 order/);
  assert.match(result.answer, /Refunded: \$277\.50 across 1 order/);
  assert.match(result.answer, /not profit or accounting loss/);
  assert.deepEqual(calledValues, [['cancelled', 'refunded']]);
  assert.match(calledSql, /o\.status = ANY\(\$1::TEXT\[\]\)/);
  assert.match(calledSql, /date_trunc\('month', CURRENT_DATE\)/);
  assert.doesNotMatch(calledSql, /How much did we lose/i);
});

test('answers a cancellation count with a status-filtered query', async () => {
  let calledValues = [];
  const pool = { query: async (_sql, values) => {
    calledValues = values;
    return { rows: [{ label: 'cancelled', value: '360.00', orders: '1' }] };
  } };
  const result = await answerBusinessQuestion(pool, 'How many cancelled orders did we have?');

  assert.equal(result.supported, true);
  assert.equal(result.metric, 'lost_orders');
  assert.match(result.answer, /Cancelled orders for all time: 1 order/);
  assert.deepEqual(calledValues, [['cancelled']]);
});

test('says when profit data is missing instead of treating sales as profit', async () => {
  let queryCount = 0;
  const pool = { query: async () => { queryCount++; return { rows: [] }; } };
  const result = await answerBusinessQuestion(pool, 'How much profit did we lose?');

  assert.equal(result.supported, false);
  assert.match(result.answer, /no product costs or expense data/i);
  assert.match(result.answer, /not the same as profit or loss/i);
  assert.equal(queryCount, 0);
});

test('answers a product-price question from the product catalog', async () => {
  let calledValues = [];
  const pool = { query: async (_sql, values) => {
    calledValues = values;
    return { rows: [{ label: 'Travel Mug', category: 'Accessories', value: '18.50' }] };
  } };
  const result = await answerBusinessQuestion(pool, 'How much does Travel Mug cost?', { currency: 'USD' });

  assert.equal(result.supported, true);
  assert.equal(result.metric, 'catalog_unit_price');
  assert.match(result.answer, /Travel Mug \(Accessories\): \$18\.50 per unit/);
  assert.deepEqual(calledValues, ['How much does Travel Mug cost?']);
  assert.match(result.definition, /not profit or cost of goods/i);
});

test('distinguishes registered customers from new customer records', async () => {
  let calledSql = '';
  const pool = { query: async (sql) => { calledSql = sql; return { rows: [{ label: 'All customers', value: '5' }] }; } };
  const registered = await answerBusinessQuestion(pool, 'How many registered customers do we have?');
  const newCustomers = await answerBusinessQuestion(pool, 'How many new customers did we get last month?');

  assert.equal(registered.metric, 'registered_customers');
  assert.match(registered.answer, /Registered customers: 5/);
  assert.equal(newCustomers.metric, 'new_customers');
  assert.match(newCustomers.answer, /New customers for the previous calendar month: 5/);
  assert.match(calledSql, /c\.created_at >= date_trunc\('month', CURRENT_DATE\) - INTERVAL '1 month'/);
});

test('rejects an unsafe schema identifier and incompatible metric grouping', async () => {
  assert.throws(() => compileAnalyticsPlan({ metric: 'revenue', groupBy: 'none', period: 'all_time', limit: 10, sort: 'desc' }, 'bi_demo; DROP SCHEMA public'), /simple PostgreSQL schema/);
  let queryCount = 0;
  const pool = { query: async () => { queryCount++; return { rows: [] }; } };
  const result = await answerBusinessQuestion(pool, 'What is the average order value by product?');
  assert.equal(result.supported, false);
  assert.equal(queryCount, 0);
});
