import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerBusinessQuestion, assistantMode, compileAnalyticsPlan } from './assistant.js';
import { createAuth, createRateLimiter } from './auth.js';
import { startBackupScheduler } from './backups.js';
import { createSavedReportStore } from './saved-reports.js';

const { Pool } = pg;
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const savedReportsDirectory = path.resolve(process.env.SAVED_REPORTS_DIR || path.join(projectRoot, 'reports'));
const savedReports = createSavedReportStore(savedReportsDirectory);

function integerSetting(name, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = process.env[name];
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return value;
}

function simpleIdentifier(name, value) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) throw new Error(`${name} must be a simple PostgreSQL identifier.`);
  return value;
}

function isoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

function orderFilters(query) {
  const status = typeof query.status === 'string' ? query.status : 'all';
  const search = typeof query.q === 'string' ? query.q.trim() : '';
  const region = typeof query.region === 'string' ? query.region.trim() : '';
  const from = typeof query.from === 'string' ? query.from : '';
  const to = typeof query.to === 'string' ? query.to : '';
  if (!['all', 'completed', 'cancelled', 'refunded'].includes(status)) return { error: 'Choose a valid order status.' };
  if (search.length > 100 || region.length > 80) return { error: 'Search terms are too long.' };
  if ((from && !isoDate(from)) || (to && !isoDate(to))) return { error: 'Dates must use YYYY-MM-DD format.' };
  if (from && to && from > to) return { error: 'The start date must be before the end date.' };
  return { status, search, region, from, to };
}

function buildOrderWhere(filters) {
  const clauses = [];
  const values = [];
  const add = (sql, value) => { values.push(value); clauses.push(sql.replace('?', `$${values.length}`)); };
  if (filters.status !== 'all') add('o.status = ?', filters.status);
  if (filters.from) add('o.ordered_at >= ?::DATE', filters.from);
  if (filters.to) add('o.ordered_at < (?::DATE + INTERVAL \'1 day\')', filters.to);
  if (filters.region) add('c.region ILIKE ?', `%${filters.region}%`);
  if (filters.search) {
    values.push(`%${filters.search}%`);
    clauses.push(`(o.order_id::TEXT ILIKE $${values.length} OR c.customer_name ILIKE $${values.length})`);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', values };
}

function aggregateOrdersSql(schema) {
  return `
    SELECT o.order_id, o.ordered_at::DATE::TEXT AS ordered_at, o.status,
      c.customer_name, c.region,
      COUNT(oi.order_item_id)::INTEGER AS line_items,
      COALESCE(SUM(oi.quantity), 0)::INTEGER AS units,
      COALESCE(SUM(oi.quantity * oi.unit_price), 0)::NUMERIC(14, 2)::TEXT AS amount
    FROM "${schema}".orders o
    JOIN "${schema}".customers c USING (customer_id)
    LEFT JOIN "${schema}".order_items oi USING (order_id)
  `;
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

const required = ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD'];
const missing = required.filter((name) => !process.env[name]);
if (!process.env.DATABASE_URL && missing.length) throw new Error(`Missing database configuration: ${missing.join(', ')}.`);

const port = integerSetting('PORT', 3000, { min: 1, max: 65535 });
const databasePort = integerSetting('PGPORT', 5432, { min: 1, max: 65535 });
const maxPool = integerSetting('PGPOOL_MAX', 8, { min: 1, max: 50 });
const backupIntervalHours = integerSetting('BACKUP_INTERVAL_HOURS', 24, { min: 1, max: 720 });
const backupRetentionCount = integerSetting('BACKUP_RETENTION_COUNT', 30, { min: 1, max: 3650 });
const schema = simpleIdentifier('BI_SCHEMA', process.env.BI_SCHEMA || 'bi_demo');
const workspaceName = (process.env.WORKSPACE_NAME || 'Northstar Analytics').trim().slice(0, 80);
const currency = process.env.BI_CURRENCY || 'USD';
const timeZone = process.env.BI_TIMEZONE || 'UTC';
if (!/^[a-zA-Z0-9_+\-/]+$/.test(timeZone)) throw new Error('BI_TIMEZONE must be a valid PostgreSQL time zone name.');
const databaseName = process.env.PGDATABASE || (process.env.DATABASE_URL
  ? decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.replace(/^\//, ''))
  : 'configured-database');
try { new Intl.NumberFormat('en-US', { style: 'currency', currency }); }
catch { throw new Error('BI_CURRENCY must be a supported ISO 4217 currency code.'); }

const auth = createAuth();
if (process.env.OPENAI_API_KEY && process.env.AI_DATA_PROCESSING_ACK !== 'true') {
  console.warn('AI planning is disabled. Set AI_DATA_PROCESSING_ACK=true only after approving that questions and the static metric catalog may be sent to OpenAI. Database rows are never sent to the model.');
}

const poolConfig = {
  max: maxPool,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  statement_timeout: 8000,
  query_timeout: 10000,
  application_name: 'northstar-bi-assistant',
  keepAlive: true,
  options: `-c timezone=${timeZone}`,
};
if (process.env.DATABASE_URL) poolConfig.connectionString = process.env.DATABASE_URL;
else Object.assign(poolConfig, {
  host: process.env.PGHOST,
  port: databasePort,
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
});
if (process.env.PGSSL === 'true') {
  poolConfig.ssl = process.env.PGSSL_CA
    ? { ca: await import('node:fs/promises').then(({ readFile }) => readFile(process.env.PGSSL_CA, 'utf8')), rejectUnauthorized: true }
    : { rejectUnauthorized: true };
}
const pool = new Pool(poolConfig);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.use((req, res, next) => {
  const requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.locals.requestId = requestId;
  next();
});
app.use(express.json({ limit: '16kb', strict: true }));
app.use(express.static(path.join(projectRoot, 'dist'), {
  index: false,
  etag: true,
  maxAge: '1y',
  setHeaders(res, filename) {
    if (filename.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  },
}));

const loginLimit = createRateLimiter({ limit: 8, windowMs: 15 * 60 * 1000 });
const questionLimit = createRateLimiter({ limit: 30, windowMs: 60 * 1000 });

app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', event: 'health_check_failed', code: error.code || 'DB_ERROR' }));
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

app.get('/api/config', (_req, res) => res.json({
  workspaceName,
  currency,
  timeZone,
  assistantMode: assistantMode(),
  assistantDataNotice: assistantMode() === 'ai'
    ? 'Your question and the fixed metric catalog are sent to OpenAI for planning. Database rows stay in your database.'
    : 'The local database assistant uses approved, read-only queries. No question is sent to an AI provider.',
  authenticationEnabled: auth.enabled,
}));
app.get('/api/auth/session', (req, res) => {
  const session = auth.current(req);
  res.json({
    enabled: auth.enabled,
    authenticated: !auth.enabled || Boolean(session),
    username: auth.enabled ? session?.user || null : auth.username,
  });
});
app.post('/api/auth/login', loginLimit, async (req, res) => {
  if (auth.assertSameOrigin(req) === false) return res.status(403).json({ error: 'Cross-origin sign-in is not allowed.' });
  if (!auth.enabled) return res.json({ enabled: false, authenticated: true, username: auth.username });
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (username.length > 100 || password.length > 1024 || !await auth.authenticate(username, password)) {
    return res.status(401).json({ error: 'Username or password is incorrect.' });
  }
  res.setHeader('Set-Cookie', auth.setCookie(req));
  return res.json({ enabled: true, authenticated: true, username: auth.username });
});
app.post('/api/auth/logout', (req, res) => {
  if (auth.assertSameOrigin(req) === false) return res.status(403).json({ error: 'Cross-origin sign-out is not allowed.' });
  res.setHeader('Set-Cookie', auth.clearCookie());
  res.json({ authenticated: !auth.enabled });
});

app.use('/api', auth.middleware);

app.get('/api/backups/status', async (_req, res, next) => {
  try {
    const status = await backupScheduler.status();
    res.json({
      enabled: status.enabled,
      intervalHours: status.intervalHours,
      retentionCount: status.retentionCount,
      recent: status.recent,
      latest: status.latest,
      lastSuccess: status.lastSuccess,
      error: status.lastError ? 'The most recent backup attempt failed. Check the server logs.' : null,
    });
  } catch (error) { next(error); }
});

app.post('/api/backups/run', async (req, res, next) => {
  if (auth.assertSameOrigin(req) === false) return res.status(403).json({ error: 'Cross-origin backup requests are not allowed.' });
  try {
    const backup = await backupScheduler.runNow();
    res.status(201).json({ backup, status: await backupScheduler.status() });
  } catch (error) { next(error); }
});

app.get('/api/reports', async (_req, res, next) => {
  try { res.json({ reports: await savedReports.list() }); }
  catch (error) { next(error); }
});

app.post('/api/reports', async (req, res, next) => {
  if (auth.assertSameOrigin(req) === false) return res.status(403).json({ error: 'Cross-origin report changes are not allowed.' });
  try { res.status(201).json({ report: await savedReports.create(req.body) }); }
  catch (error) { if (error.status) res.status(error.status).json({ error: error.message }); else next(error); }
});

app.patch('/api/reports/:id', async (req, res, next) => {
  if (auth.assertSameOrigin(req) === false) return res.status(403).json({ error: 'Cross-origin report changes are not allowed.' });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)) return res.status(400).json({ error: 'Choose a valid saved report.' });
  try { res.json({ report: await savedReports.update(req.params.id, req.body) }); }
  catch (error) { if (error.status) res.status(error.status).json({ error: error.message }); else next(error); }
});

app.delete('/api/reports/:id', async (req, res, next) => {
  if (auth.assertSameOrigin(req) === false) return res.status(403).json({ error: 'Cross-origin report changes are not allowed.' });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)) return res.status(400).json({ error: 'Choose a valid saved report.' });
  try { res.json({ deleted: await savedReports.remove(req.params.id) }); }
  catch (error) { if (error.status) res.status(error.status).json({ error: error.message }); else next(error); }
});

app.get('/api/analytics/quality', async (_req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT
        (SELECT COUNT(*)::INTEGER FROM "${schema}".customers) AS customers,
        (SELECT COUNT(*)::INTEGER FROM "${schema}".customers WHERE NULLIF(BTRIM(customer_name), '') IS NULL OR NULLIF(BTRIM(region), '') IS NULL) AS incomplete_customers,
        (SELECT COUNT(*)::INTEGER FROM "${schema}".products) AS products,
        (SELECT COUNT(*)::INTEGER FROM "${schema}".products WHERE NULLIF(BTRIM(product_name), '') IS NULL OR NULLIF(BTRIM(category), '') IS NULL OR unit_price IS NULL OR unit_price <= 0) AS incomplete_products,
        (SELECT COUNT(*)::INTEGER FROM "${schema}".orders) AS orders,
        (SELECT MAX(ordered_at)::DATE::TEXT FROM "${schema}".orders) AS latest_order_date,
        (SELECT COUNT(*)::INTEGER FROM "${schema}".orders o WHERE NOT EXISTS (SELECT 1 FROM "${schema}".order_items oi WHERE oi.order_id = o.order_id)) AS orders_without_items,
        (SELECT COUNT(*)::INTEGER FROM "${schema}".order_items WHERE quantity <= 0 OR unit_price < 0) AS invalid_order_items,
        (SELECT COUNT(*)::INTEGER FROM "${schema}".orders o WHERE NOT EXISTS (SELECT 1 FROM "${schema}".customers c WHERE c.customer_id = o.customer_id)) AS orphaned_orders,
        (SELECT COUNT(*)::INTEGER FROM "${schema}".order_items oi WHERE NOT EXISTS (SELECT 1 FROM "${schema}".orders o WHERE o.order_id = oi.order_id) OR NOT EXISTS (SELECT 1 FROM "${schema}".products p WHERE p.product_id = oi.product_id)) AS orphaned_order_items,
        (SELECT COUNT(*)::INTEGER FROM "${schema}".order_items) AS order_items
    `);
    const row = result.rows[0];
    const check = (id, label, value, level = 'warning') => ({ id, label, value: Number(value), status: Number(value) === 0 ? 'healthy' : level });
    const checks = [
      check('source_coverage', 'Customers, products, and orders are populated', Number(row.customers) > 0 && Number(row.products) > 0 && Number(row.orders) > 0 ? 0 : 1),
      check('customer_fields', 'Customers missing a name or region', row.incomplete_customers),
      check('product_fields', 'Products missing required catalog details', row.incomplete_products),
      check('orders_without_items', 'Orders without line items', row.orders_without_items),
      check('invalid_line_items', 'Line items with invalid quantity or price', row.invalid_order_items, 'error'),
      check('orphaned_orders', 'Orders without a matching customer', row.orphaned_orders, 'error'),
      check('orphaned_line_items', 'Line items without a matching order or product', row.orphaned_order_items, 'error'),
    ];
    const healthy = checks.filter((item) => item.status === 'healthy').length;
    res.json({
      generatedAt: new Date().toISOString(),
      score: Math.round((healthy / checks.length) * 100),
      status: checks.some((item) => item.status === 'error') ? 'error' : checks.some((item) => item.status === 'warning') ? 'warning' : 'healthy',
      records: { customers: Number(row.customers), products: Number(row.products), orders: Number(row.orders), orderItems: Number(row.order_items) },
      latestOrderDate: row.latest_order_date,
      checks,
    });
  } catch (error) { next(error); }
});

app.get('/api/analytics/summary', async (_req, res, next) => {
  try {
    const result = await pool.query(`
      WITH month_windows AS (
        SELECT date_trunc('month', CURRENT_DATE) AS current_month
      ), totals AS (
        SELECT
          COALESCE(SUM(r.revenue) FILTER (WHERE r.ordered_at >= w.current_month - INTERVAL '1 month' AND r.ordered_at < w.current_month), 0) AS revenue,
          COUNT(*) FILTER (WHERE r.ordered_at >= w.current_month - INTERVAL '1 month' AND r.ordered_at < w.current_month) AS orders,
          COALESCE(AVG(r.revenue) FILTER (WHERE r.ordered_at >= w.current_month - INTERVAL '1 month' AND r.ordered_at < w.current_month), 0) AS average_order_value,
          COUNT(DISTINCT r.customer_id) FILTER (WHERE r.ordered_at >= w.current_month - INTERVAL '1 month' AND r.ordered_at < w.current_month) AS customers,
          COALESCE(SUM(r.revenue) FILTER (WHERE r.ordered_at >= w.current_month - INTERVAL '2 months' AND r.ordered_at < w.current_month - INTERVAL '1 month'), 0) AS comparison_revenue,
          COUNT(*) FILTER (WHERE r.ordered_at >= w.current_month - INTERVAL '2 months' AND r.ordered_at < w.current_month - INTERVAL '1 month') AS comparison_orders
        FROM month_windows w
        LEFT JOIN "${schema}".completed_order_revenue r
          ON r.ordered_at >= w.current_month - INTERVAL '2 months' AND r.ordered_at < w.current_month
      )
      SELECT revenue::NUMERIC(14, 2)::TEXT AS revenue,
        orders::INTEGER AS orders,
        average_order_value::NUMERIC(14, 2)::TEXT AS average_order_value,
        customers::INTEGER AS customers,
        comparison_revenue::NUMERIC(14, 2)::TEXT AS comparison_revenue,
        comparison_orders::INTEGER AS comparison_orders
      FROM totals
    `);
    const row = result.rows[0];
    const revenueChangePercent = Number(row.comparison_revenue) === 0 ? null
      : Math.round(((Number(row.revenue) - Number(row.comparison_revenue)) / Number(row.comparison_revenue)) * 1000) / 10;
    const ordersChangePercent = Number(row.comparison_orders) === 0 ? null
      : Math.round(((Number(row.orders) - Number(row.comparison_orders)) / Number(row.comparison_orders)) * 1000) / 10;
    res.json({
      period: 'previous_calendar_month', comparisonPeriod: 'month_before_previous', currency,
      revenue: row.revenue, orders: row.orders, averageOrderValue: row.average_order_value, customers: row.customers,
      comparisonRevenue: row.comparison_revenue, comparisonOrders: row.comparison_orders,
      revenueChangePercent, ordersChangePercent,
    });
  } catch (error) { next(error); }
});

app.get('/api/analytics/revenue/trend', async (req, res, next) => {
  const months = Number(req.query.months || 6);
  if (![6, 12].includes(months)) return res.status(400).json({ error: 'Choose a 6- or 12-month trend.' });
  try {
    const result = await pool.query(`
      SELECT month_start::DATE::TEXT AS month,
        TO_CHAR(month_start, 'Mon YYYY') AS label,
        COALESCE(SUM(r.revenue), 0)::NUMERIC(14, 2)::TEXT AS revenue,
        COUNT(r.order_id)::INTEGER AS orders
      FROM generate_series(
        date_trunc('month', CURRENT_DATE) - (($1::INTEGER - 1) * INTERVAL '1 month'),
        date_trunc('month', CURRENT_DATE),
        INTERVAL '1 month'
      ) AS series(month_start)
      LEFT JOIN "${schema}".completed_order_revenue r
        ON r.ordered_at >= month_start AND r.ordered_at < month_start + INTERVAL '1 month'
      GROUP BY month_start
      ORDER BY month_start
    `, [months]);
    res.json({ currency, months, points: result.rows });
  } catch (error) { next(error); }
});

app.get('/api/analytics/breakdown', async (req, res, next) => {
  const metric = typeof req.query.metric === 'string' ? req.query.metric : 'revenue';
  const dimension = typeof req.query.dimension === 'string' ? req.query.dimension : 'region';
  const period = typeof req.query.period === 'string' ? req.query.period : 'last_12_months';
  const sort = req.query.sort === 'asc' ? 'asc' : 'desc';
  const allowedMetrics = ['revenue', 'orders', 'customers', 'units_sold', 'average_order_value'];
  const allowedDimensions = ['month', 'product', 'category', 'customer', 'region'];
  const allowedPeriods = ['all_time', 'previous_month', 'last_30_days', 'last_90_days', 'last_12_months', 'year_to_date'];
  if (!allowedMetrics.includes(metric) || !allowedDimensions.includes(dimension) || !allowedPeriods.includes(period)) {
    return res.status(400).json({ error: 'Choose a supported measure, dimension, and time period.' });
  }
  if (metric === 'average_order_value' && ['product', 'category'].includes(dimension)) {
    return res.status(400).json({ error: 'Average order value cannot be grouped by product or category.' });
  }
  try {
    const { sql } = compileAnalyticsPlan({ metric, groupBy: dimension, period, limit: 20, sort }, schema);
    const [result, overall] = await Promise.all([
      pool.query(sql),
      pool.query(compileAnalyticsPlan({ metric, groupBy: 'none', period, limit: 10, sort }, schema).sql),
    ]);
    res.json({ metric, dimension, period, sort, currency,
      totalValue: String(overall.rows[0]?.value ?? '0'),
      rows: result.rows.map((row) => ({ label: String(row.label), value: String(row.value ?? '0') })) });
  } catch (error) { next(error); }
});

app.get('/api/analytics/products/top', async (_req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT p.product_id, p.product_name, p.category,
        COALESCE(SUM(oi.quantity) FILTER (WHERE o.status = 'completed'), 0)::INTEGER AS units_sold,
        COALESCE(SUM(oi.quantity * oi.unit_price) FILTER (WHERE o.status = 'completed'), 0)::NUMERIC(14, 2)::TEXT AS revenue
      FROM "${schema}".products p
      LEFT JOIN "${schema}".order_items oi USING (product_id)
      LEFT JOIN "${schema}".orders o USING (order_id)
      GROUP BY p.product_id, p.product_name, p.category
      ORDER BY COALESCE(SUM(oi.quantity * oi.unit_price) FILTER (WHERE o.status = 'completed'), 0) DESC, units_sold DESC, p.product_name ASC
      LIMIT 4
    `);
    res.json({ currency, basis: 'all-time completed orders', products: result.rows });
  } catch (error) { next(error); }
});

app.get('/api/analytics/products/underperforming', async (_req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT p.product_id, p.product_name, p.category,
        COALESCE(SUM(oi.quantity) FILTER (WHERE o.status = 'completed'), 0)::INTEGER AS units_sold,
        COALESCE(SUM(oi.quantity * oi.unit_price) FILTER (WHERE o.status = 'completed'), 0)::NUMERIC(14, 2)::TEXT AS revenue
      FROM "${schema}".products p
      LEFT JOIN "${schema}".order_items oi USING (product_id)
      LEFT JOIN "${schema}".orders o USING (order_id)
      GROUP BY p.product_id, p.product_name, p.category
      ORDER BY units_sold ASC, p.product_name ASC
      LIMIT 10
    `);
    res.json({ currency, basis: 'all-time completed orders; ranked by units sold ascending', products: result.rows });
  } catch (error) { next(error); }
});

app.get('/api/orders', async (req, res, next) => {
  const filters = orderFilters(req.query);
  const page = Number(req.query.page || 1);
  const pageSize = Number(req.query.pageSize || 20);
  const sort = typeof req.query.sort === 'string' ? req.query.sort : 'date_desc';
  if (filters.error) return res.status(400).json({ error: filters.error });
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return res.status(400).json({ error: 'Page must be between 1 and 100,000.' });
  if (![20, 50, 100].includes(pageSize)) return res.status(400).json({ error: 'Page size must be 20, 50, or 100.' });
  if (!['date_desc', 'date_asc', 'amount_desc'].includes(sort)) return res.status(400).json({ error: 'Choose a supported order sort.' });
  try {
    const { where, values } = buildOrderWhere(filters);
    const count = await pool.query(`SELECT COUNT(*)::INTEGER AS total FROM "${schema}".orders o JOIN "${schema}".customers c USING (customer_id) ${where}`, values);
    const orderBy = sort === 'date_asc' ? 'o.ordered_at ASC, o.order_id ASC'
      : sort === 'amount_desc' ? 'SUM(oi.quantity * oi.unit_price) DESC, o.ordered_at DESC, o.order_id DESC' : 'o.ordered_at DESC, o.order_id DESC';
    const result = await pool.query(`${aggregateOrdersSql(schema)} ${where} GROUP BY o.order_id, o.ordered_at, o.status, c.customer_name, c.region ORDER BY ${orderBy} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, pageSize, (page - 1) * pageSize]);
    const total = count.rows[0].total;
    res.json({ page, pageSize, total, totalPages: Math.ceil(total / pageSize), sort, filters: { status: filters.status, from: filters.from, to: filters.to, q: filters.search, region: filters.region }, orders: result.rows });
  } catch (error) { next(error); }
});

app.get('/api/orders/export.csv', async (req, res, next) => {
  const filters = orderFilters(req.query);
  const sort = typeof req.query.sort === 'string' ? req.query.sort : 'date_desc';
  if (filters.error) return res.status(400).json({ error: filters.error });
  if (!['date_desc', 'date_asc', 'amount_desc'].includes(sort)) return res.status(400).json({ error: 'Choose a supported order sort.' });
  try {
    const { where, values } = buildOrderWhere(filters);
    const count = await pool.query(`SELECT COUNT(*)::INTEGER AS total FROM "${schema}".orders o JOIN "${schema}".customers c USING (customer_id) ${where}`, values);
    if (count.rows[0].total > 5000) return res.status(413).json({ error: 'Narrow the filters to export 5,000 orders or fewer.' });
    const orderBy = sort === 'date_asc' ? 'o.ordered_at ASC, o.order_id ASC'
      : sort === 'amount_desc' ? 'SUM(oi.quantity * oi.unit_price) DESC, o.ordered_at DESC, o.order_id DESC' : 'o.ordered_at DESC, o.order_id DESC';
    const result = await pool.query(`${aggregateOrdersSql(schema)} ${where} GROUP BY o.order_id, o.ordered_at, o.status, c.customer_name, c.region ORDER BY ${orderBy} LIMIT 5000`, values);
    const header = ['Order ID', 'Date', 'Customer', 'Region', 'Status', 'Line items', 'Units', 'Amount'];
    const lines = [header, ...result.rows.map((row) => [row.order_id, row.ordered_at, row.customer_name, row.region, row.status, row.line_items, row.units, row.amount])]
      .map((row) => row.map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="northstar-orders.csv"');
    res.send(`\uFEFF${lines.join('\r\n')}\r\n`);
  } catch (error) { next(error); }
});

app.post('/api/ask', questionLimit, async (req, res, next) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!question || question.length > 300) return res.status(400).json({ error: 'Enter a question up to 300 characters.' });
  if (auth.assertSameOrigin(req) === false) return res.status(403).json({ error: 'Cross-origin questions are not allowed.' });
  try {
    const result = await answerBusinessQuestion(pool, question, { schema, currency });
    console.log(JSON.stringify({
      level: 'info', event: 'assistant_query_completed', requestId: res.locals.requestId,
      account: auth.enabled ? 'authenticated' : 'local-development', mode: result.mode,
      supported: result.supported, metric: result.metric || null, groupBy: result.groupBy || null,
      period: result.period || null, resultCount: result.rows?.length || 0,
    }));
    res.json(result);
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', event: 'assistant_request_failed', requestId: res.locals.requestId, code: error.code || 'ASSISTANT_ERROR' }));
    res.status(503).json({ error: 'The assistant could not complete that query. Check the database and AI provider status, then try again.' });
  }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
app.get('/{*path}', (_req, res) => res.sendFile(path.join(projectRoot, 'dist', 'index.html')));
app.use((error, req, res, _next) => {
  if (res.headersSent) return;
  const status = error.status === 413 ? 413 : 500;
  console.error(JSON.stringify({ level: 'error', event: 'request_failed', requestId: res.locals.requestId, path: req.path, code: error.code || 'REQUEST_ERROR' }));
  res.status(status).json({ error: status === 413 ? 'Request body is too large.' : 'Unexpected server error.' });
});

const backupDirectory = path.resolve(process.env.BACKUP_DIR || path.join(projectRoot, 'backups'));
const backupKey = process.env.BACKUP_ENCRYPTION_KEY || '';
if (!/^[0-9a-fA-F]{64}$/.test(backupKey)) throw new Error('BACKUP_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes).');
const backupScheduler = startBackupScheduler(pool, {
  directory: backupDirectory,
  keyHex: backupKey,
  database: databaseName,
  schema,
  intervalMs: backupIntervalHours * 60 * 60 * 1000,
  retainCount: backupRetentionCount,
});

async function verifyProductionDatabaseRole() {
  if (process.env.NODE_ENV !== 'production') return;
  const result = await pool.query(`
    SELECT r.rolsuper, r.rolcreatedb, r.rolcreaterole,
      has_schema_privilege(current_user, $1, 'USAGE') AS schema_usage,
      has_schema_privilege(current_user, $1, 'CREATE') AS schema_create,
      has_database_privilege(current_user, current_database(), 'CREATE') AS database_create,
      EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relkind IN ('r','p','v','m','f')
          AND (has_table_privilege(current_user, c.oid, 'INSERT')
            OR has_table_privilege(current_user, c.oid, 'UPDATE')
            OR has_table_privilege(current_user, c.oid, 'DELETE')
            OR has_table_privilege(current_user, c.oid, 'TRUNCATE'))
      ) AS can_write
    FROM pg_roles r WHERE r.rolname = current_user
  `, [schema]);
  const role = result.rows[0];
  if (!role || role.rolsuper || role.rolcreatedb || role.rolcreaterole || !role.schema_usage || role.schema_create || role.database_create || role.can_write) {
    throw new Error('Production requires a restricted PostgreSQL role with schema USAGE and read-only table grants.');
  }
}

async function verifySemanticModel() {
  const expected = {
    customers: ['customer_id', 'customer_name', 'region', 'created_at'],
    products: ['product_id', 'product_name', 'category', 'unit_price'],
    orders: ['order_id', 'customer_id', 'ordered_at', 'status'],
    order_items: ['order_item_id', 'order_id', 'product_id', 'quantity', 'unit_price'],
    completed_order_revenue: ['order_id', 'customer_id', 'ordered_at', 'revenue'],
  };
  const relations = Object.keys(expected);
  const result = await pool.query(`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = $1 AND table_name = ANY($2::TEXT[])
  `, [schema, relations]);
  const found = new Map();
  for (const row of result.rows) {
    if (!found.has(row.table_name)) found.set(row.table_name, new Set());
    found.get(row.table_name).add(row.column_name);
  }
  const missing = Object.entries(expected).flatMap(([table, columns]) => {
    const actual = found.get(table);
    return !actual ? [`${table} relation`] : columns.filter((column) => !actual.has(column)).map((column) => `${table}.${column}`);
  });
  if (missing.length) throw new Error(`BI_SCHEMA is missing required semantic model fields: ${missing.join(', ')}.`);
}

let server;
let shuttingDown = false;
async function start() {
  try {
    await pool.query('SELECT 1');
    await verifySemanticModel();
    await verifyProductionDatabaseRole();
    server = app.listen(port, '0.0.0.0', () => {
      console.log(JSON.stringify({ level: 'info', event: 'server_started', port, environment: process.env.NODE_ENV || 'development', assistantMode: assistantMode(), authEnabled: auth.enabled }));
    });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', event: 'startup_failed', code: error.code || 'STARTUP_ERROR', message: error.message }));
    backupScheduler.stop();
    await pool.end();
    process.exitCode = 1;
  }
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: 'info', event: 'shutdown_started', signal }));
  backupScheduler.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
  process.exit(0);
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void shutdown(signal));
void start();
