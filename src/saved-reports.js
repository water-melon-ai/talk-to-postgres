import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const VERSION = 1;
const METRICS = new Set(['revenue', 'orders', 'customers', 'units_sold', 'average_order_value']);
const DIMENSIONS = new Set(['region', 'product', 'category', 'customer', 'month']);
const PERIODS = new Set(['last_12_months', 'last_90_days', 'last_30_days', 'previous_month', 'year_to_date', 'all_time']);

function cleanSpec(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Object.assign(new Error('Report settings are required.'), { status: 400 });
  const { metric, dimension, period, sort = 'desc' } = input;
  if (!METRICS.has(metric) || !DIMENSIONS.has(dimension) || !PERIODS.has(period) || !['asc', 'desc'].includes(sort)) {
    throw Object.assign(new Error('Choose a supported measure, grouping, period, and sort order.'), { status: 400 });
  }
  if (metric === 'average_order_value' && ['product', 'category'].includes(dimension)) {
    throw Object.assign(new Error('Average order value cannot be grouped by product or category.'), { status: 400 });
  }
  return { metric, dimension, period, sort };
}

export function createSavedReportStore(directory) {
  const file = path.join(directory, 'saved-reports.json');
  let queue = Promise.resolve();

  async function read() {
    try {
      const content = JSON.parse(await fs.readFile(file, 'utf8'));
      if (content.version !== VERSION || !Array.isArray(content.reports)) throw new Error('The saved reports file has an unsupported format.');
      return content.reports;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function write(reports) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.saved-reports-${crypto.randomUUID()}.tmp`);
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify({ version: VERSION, reports }, null, 2), 'utf8');
      await handle.sync();
      await handle.close();
      await fs.rename(temporary, file);
    } catch (error) {
      await handle.close().catch(() => {});
      await fs.rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  }

  function mutate(operation) {
    const result = queue.then(async () => {
      const reports = await read();
      const value = await operation(reports);
      await write(reports);
      return value;
    });
    queue = result.catch(() => {});
    return result;
  }

  return {
    list: async () => (await queue, (await read()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))),
    create: (input) => mutate((reports) => {
      if (reports.length >= 100) throw Object.assign(new Error('The saved report limit of 100 has been reached.'), { status: 409 });
      const name = typeof input?.name === 'string' ? input.name.trim() : '';
      if (!name || name.length > 80) throw Object.assign(new Error('Give the report a name from 1 to 80 characters.'), { status: 400 });
      const now = new Date().toISOString();
      const report = { id: crypto.randomUUID(), name, ...cleanSpec(input), createdAt: now, updatedAt: now };
      reports.push(report);
      return report;
    }),
    update: (id, input) => mutate((reports) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw Object.assign(new Error('Report changes must be a JSON object.'), { status: 400 });
      const report = reports.find((candidate) => candidate.id === id);
      if (!report) throw Object.assign(new Error('Saved report not found.'), { status: 404 });
      if (input.name !== undefined) {
        if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 80) throw Object.assign(new Error('Give the report a name from 1 to 80 characters.'), { status: 400 });
        report.name = input.name.trim();
      }
      if (['metric', 'dimension', 'period', 'sort'].some((key) => input[key] !== undefined)) Object.assign(report, cleanSpec({ ...report, ...input }));
      report.updatedAt = new Date().toISOString();
      return report;
    }),
    remove: (id) => mutate((reports) => {
      const index = reports.findIndex((candidate) => candidate.id === id);
      if (index < 0) throw Object.assign(new Error('Saved report not found.'), { status: 404 });
      return reports.splice(index, 1)[0];
    }),
  };
}

