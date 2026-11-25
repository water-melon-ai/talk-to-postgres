import React, { useEffect, useState } from 'react';

const metrics = [
  ['revenue', 'Revenue'], ['orders', 'Orders'], ['customers', 'Customers'],
  ['units_sold', 'Units sold'], ['average_order_value', 'Average order value'],
];
const dimensions = [
  ['region', 'Region'], ['product', 'Product'], ['category', 'Category'],
  ['customer', 'Customer'], ['month', 'Month'],
];
const periods = [
  ['last_12_months', 'Last 12 months'], ['last_90_days', 'Last 90 days'],
  ['last_30_days', 'Last 30 days'], ['previous_month', 'Previous month'],
  ['year_to_date', 'Year to date'], ['all_time', 'All time'],
];

async function json(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'The request could not be completed.');
  return body;
}

function number(value) {
  return Number(value ?? 0).toLocaleString();
}

function money(value, currency) {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(value ?? 0)); }
  catch { return `${currency} ${number(value)}`; }
}

function metricValue(metric, value, currency) {
  return metric === 'revenue' || metric === 'average_order_value' ? money(value, currency) : number(value);
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadCsv(filename, rows) {
  const text = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SectionTitle({ eyebrow, title, description, action }) {
  return <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
    <div><p className="mb-1 text-[10px] font-bold tracking-[.16em] text-teal-600">{eyebrow}</p><h1 className="font-display text-2xl font-bold tracking-tight text-slate-800">{title}</h1><p className="mt-1 text-sm text-slate-500">{description}</p></div>
    {action}
  </div>;
}

function SelectField({ label, value, onChange, options, id }) {
  return <label htmlFor={id} className="grid min-w-[145px] gap-1.5 text-xs font-medium text-slate-600">
    {label}<select id={id} value={value} onChange={(event) => onChange(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 focus:border-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-100">
      {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
    </select>
  </label>;
}

function BreakdownWorkspace({ currency = 'USD', initialMetric = 'revenue', initialDimension = 'region', initialPeriod = 'last_12_months', presets = false }) {
  const [metric, setMetric] = useState(initialMetric);
  const [dimension, setDimension] = useState(initialDimension);
  const [period, setPeriod] = useState(initialPeriod);
  const [sort, setSort] = useState('desc');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [generatedAt, setGeneratedAt] = useState(null);
  const [savedReports, setSavedReports] = useState([]);
  const [selectedSavedId, setSelectedSavedId] = useState('');
  const [savedName, setSavedName] = useState('');
  const [renameId, setRenameId] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [savedBusy, setSavedBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [savedError, setSavedError] = useState('');
  const incompatible = metric === 'average_order_value' && ['product', 'category'].includes(dimension);

  useEffect(() => {
    if (!presets) return undefined;
    const controller = new AbortController();
    fetch('/api/reports', { credentials: 'same-origin', signal: controller.signal }).then(json)
      .then((result) => setSavedReports(result.reports || []))
      .catch((caught) => { if (caught.name !== 'AbortError') setSavedError(caught.message); });
    return () => controller.abort();
  }, [presets]);

  async function saveCurrentReport() {
    const name = savedName.trim();
    if (!name || savedBusy) return;
    setSavedBusy(true); setSavedError(''); setSavedNotice('');
    try {
      const spec = { name, metric, dimension, period, sort };
      const response = await fetch(selectedSavedId ? `/api/reports/${selectedSavedId}` : '/api/reports', {
        method: selectedSavedId ? 'PATCH' : 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(spec),
      });
      const { report } = await json(response);
      setSavedReports((current) => [report, ...current.filter((item) => item.id !== report.id)]);
      setSelectedSavedId(report.id); setSavedName(report.name); setSavedNotice('Report saved to this workspace.');
    } catch (caught) { setSavedError(caught.message); }
    finally { setSavedBusy(false); }
  }

  async function renameSavedReport(id) {
    if (savedBusy) return;
    setSavedBusy(true); setSavedError(''); setSavedNotice('');
    try {
      const response = await fetch(`/api/reports/${id}`, { method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: renameValue }) });
      const { report } = await json(response);
      setSavedReports((current) => [report, ...current.filter((item) => item.id !== id)]);
      setRenameId(''); setSavedNotice('Report name updated.');
    } catch (caught) { setSavedError(caught.message); }
    finally { setSavedBusy(false); }
  }

  async function deleteSavedReport(id) {
    if (savedBusy) return;
    setSavedBusy(true); setSavedError(''); setSavedNotice('');
    try {
      await json(await fetch(`/api/reports/${id}`, { method: 'DELETE', credentials: 'same-origin' }));
      setSavedReports((current) => current.filter((item) => item.id !== id));
      if (selectedSavedId === id) { setSelectedSavedId(''); setSavedName(''); }
      setSavedNotice('Saved report deleted.');
    } catch (caught) { setSavedError(caught.message); }
    finally { setSavedBusy(false); }
  }

  useEffect(() => {
    if (incompatible) { setData(null); setBusy(false); return undefined; }
    const controller = new AbortController();
    setBusy(true);
    setError('');
    const query = new URLSearchParams({ metric, dimension, period, sort });
    fetch(`/api/analytics/breakdown?${query}`, { signal: controller.signal, credentials: 'same-origin' })
      .then(json)
      .then((result) => { setData(result); setGeneratedAt(new Date()); })
      .catch((caught) => { if (caught.name !== 'AbortError') setError(caught.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [metric, dimension, period, sort, incompatible]);

  const rows = data?.rows || [];
  const maximum = Math.max(0, ...rows.map((row) => Number(row.value)));
  const overall = Number(data?.totalValue ?? rows.reduce((sum, row) => sum + Number(row.value), 0));
  const labelFor = (options, key) => options.find(([value]) => value === key)?.[1] || key;
  const overallLabels = {
    revenue: 'Overall completed revenue', orders: 'Completed orders overall', customers: 'Unique customers overall',
    units_sold: 'Overall completed units', average_order_value: 'Overall average order value',
  };

  return <>
    {presets && <div className="mb-5 grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,1fr)]">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[.12em] text-slate-500">Saved workspace reports</p><p className="mt-1 text-sm text-slate-500">Reusable live queries stored with this app.</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">{savedReports.length} / 100</span></div>
        <div className="mt-4 flex flex-wrap gap-2"><input aria-label="Saved report name" value={savedName} onChange={(event) => setSavedName(event.target.value)} maxLength={80} placeholder="Name this report" className="min-w-[190px] flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"/><button disabled={!savedName.trim() || savedBusy || incompatible} onClick={saveCurrentReport} className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-45">{savedBusy ? 'Saving…' : selectedSavedId ? 'Update saved report' : 'Save report'}</button><button onClick={() => { setSelectedSavedId(''); setSavedName(''); setSavedNotice('Ready to save a new report.'); }} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">New</button></div>
        {savedNotice && <p role="status" className="mt-2 text-sm text-emerald-700">{savedNotice}</p>}{savedError && <p role="alert" className="mt-2 text-sm text-rose-700">{savedError}</p>}
        <div className="mt-4 divide-y divide-slate-100">{savedReports.map((report) => <div key={report.id} className="flex flex-wrap items-center gap-2 py-3">
          <div className="min-w-[170px] flex-1"><strong className="block truncate text-sm text-slate-800">{report.name}</strong><small className="text-xs text-slate-500">{labelFor(metrics, report.metric)} by {labelFor(dimensions, report.dimension)} · {labelFor(periods, report.period)}</small></div>
          {renameId === report.id ? <><input aria-label={`New name for ${report.name}`} autoFocus value={renameValue} onChange={(event) => setRenameValue(event.target.value)} maxLength={80} className="w-44 rounded-lg border border-slate-200 px-2.5 py-2 text-sm"/><button disabled={!renameValue.trim() || savedBusy} onClick={() => renameSavedReport(report.id)} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white">Save name</button><button onClick={() => setRenameId('')} className="rounded-lg px-2 py-2 text-xs text-slate-500">Cancel</button></> : <><button onClick={() => { setMetric(report.metric); setDimension(report.dimension); setPeriod(report.period); setSort(report.sort); setSelectedSavedId(report.id); setSavedName(report.name); setSavedNotice(`Loaded “${report.name}”.`); }} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Open</button><button onClick={() => { setRenameId(report.id); setRenameValue(report.name); }} aria-label={`Rename ${report.name}`} className="rounded-lg px-2 py-2 text-xs text-slate-500 hover:bg-slate-100">Rename</button><button disabled={savedBusy} onClick={() => deleteSavedReport(report.id)} aria-label={`Delete ${report.name}`} className="rounded-lg px-2 py-2 text-xs text-rose-600 hover:bg-rose-50">Delete</button></>}
        </div>)}{!savedReports.length && <p className="py-5 text-sm text-slate-500">No saved reports yet. Configure a query below, then save it here.</p>}</div>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-slate-50 p-5"><p className="text-xs font-semibold uppercase tracking-[.12em] text-slate-500">Start from a template</p><p className="mt-1 text-sm text-slate-500">A few common questions, ready to run.</p><div className="mt-4 grid gap-2" aria-label="Report templates">{[
        ['Revenue by month', 'revenue', 'month', 'last_12_months'],
        ['Revenue by region', 'revenue', 'region', 'last_12_months'],
        ['Product performance', 'units_sold', 'product', 'last_90_days'],
        ['Top customers', 'revenue', 'customer', 'all_time'],
      ].map(([label, nextMetric, nextDimension, nextPeriod]) => <button key={label} onClick={() => { setMetric(nextMetric); setDimension(nextDimension); setPeriod(nextPeriod); setSelectedSavedId(''); setSavedName(''); }} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left text-sm font-semibold text-slate-700 shadow-sm transition hover:border-teal-300 hover:text-teal-800">{label}<span className="text-teal-700">↗</span></button>)}</div></section>
    </div>}
    <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm md:p-5">
      <div className="flex flex-wrap items-end gap-3">
        <SelectField id="breakdown-metric" label="Measure" value={metric} onChange={setMetric} options={metrics} />
        <SelectField id="breakdown-dimension" label="Group by" value={dimension} onChange={setDimension} options={dimensions} />
        <SelectField id="breakdown-period" label="Time period" value={period} onChange={setPeriod} options={periods} />
        <button onClick={() => setSort((value) => value === 'desc' ? 'asc' : 'desc')} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50" aria-label={`Sort ${sort === 'desc' ? 'ascending' : 'descending'}`}>Sort: {sort === 'desc' ? 'Highest first' : 'Lowest first'} ↕</button>
        <button disabled={!rows.length || busy} onClick={() => downloadCsv(`northstar-${dimension}-${metric}.csv`, [['Label', labelFor(metrics, metric)], ...rows.map((row) => [row.label, row.value]), ['Overall', data?.totalValue]])} className="ml-auto rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-45">Export CSV ↓</button>
      </div>
      {incompatible && <p role="alert" className="mt-4 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800">Average order value is not meaningful at product or category level.</p>}
      {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{error}</p>}
      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(250px,0.8fr)]">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2 border-b border-slate-100 pb-3">
            <div><h2 className="font-display text-base font-bold">{labelFor(metrics, metric)} by {labelFor(dimensions, dimension).toLowerCase()}</h2><p className="mt-1 text-xs text-slate-400">{labelFor(periods, period)} · {busy ? 'Updating results…' : `${number(rows.length)} groups`}</p></div>
            {data && <span className="text-right"><strong className="block text-sm font-semibold text-slate-700">{metricValue(metric, overall, currency)}</strong><small className="text-[10px] text-slate-400">{overallLabels[metric]}</small></span>}
          </div>
          {busy && !rows.length ? <p className="py-16 text-center text-sm text-slate-400">Loading live analytics…</p>
            : rows.length ? <div className="grid gap-4" aria-label="Ranked analytics results">{rows.map((row, index) => {
              const value = Number(row.value);
              const width = maximum > 0 ? Math.max(value > 0 ? 2 : 0, (value / maximum) * 100) : 0;
              return <div key={`${row.label}-${index}`} className="grid grid-cols-[minmax(84px,150px)_1fr_auto] items-center gap-3">
                <span className="truncate text-sm font-medium text-slate-700" title={row.label}>{row.label}</span>
                <div className="h-3 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-teal-400 to-teal-600 transition-[width] duration-300" style={{ width: `${width}%` }} /></div>
                <span className="min-w-[80px] text-right text-sm font-semibold tabular-nums text-slate-700">{metricValue(metric, value, currency)}</span>
              </div>;
            })}</div> : <p className="py-16 text-center text-sm text-slate-400">No records for this selection.</p>}
        </div>
        <aside className="rounded-xl bg-slate-50 p-4">
          <p className="text-[10px] font-bold tracking-[.13em] text-slate-400">RESULT DETAILS</p>
          <dl className="mt-3 grid gap-3 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Measure</dt><dd className="text-right font-medium text-slate-700">{labelFor(metrics, metric)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Dimension</dt><dd className="font-medium text-slate-700">{labelFor(dimensions, dimension)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Period</dt><dd className="font-medium text-slate-700">{labelFor(periods, period)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">Groups</dt><dd className="font-medium tabular-nums text-slate-700">{number(rows.length)}</dd></div>
            <div className="flex justify-between gap-3 border-t border-slate-200 pt-3"><dt className="text-slate-500">Generated</dt><dd className="text-right text-xs text-slate-600">{generatedAt ? generatedAt.toLocaleTimeString() : '—'}</dd></div>
          </dl>
          <p className="mt-5 text-xs leading-5 text-slate-500">Every result is calculated from completed orders in your connected database.</p>
        </aside>
      </div>
    </section>
  </>;
}

export function AnalyticsPage({ currency }) {
  return <>
    <SectionTitle eyebrow="ANALYTICS STUDIO" title="Explore performance" description="Break down the measures that matter by product, customer, region, or month." />
    <BreakdownWorkspace currency={currency} />
  </>;
}

export function ReportsPage({ currency }) {
  return <>
    <SectionTitle eyebrow="REPORTING" title="Reports & exports" description="Start from a useful business question, refine the data, and export the live results as CSV." />
    <BreakdownWorkspace currency={currency} presets />
  </>;
}

export function DataQualityPage() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true); setError('');
    fetch('/api/analytics/quality', { credentials: 'same-origin', signal: controller.signal }).then(json).then(setData)
      .catch((caught) => { if (caught.name !== 'AbortError') setError(caught.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [revision]);

  const checks = data?.checks || [];
  const errors = checks.filter((item) => item.status === 'error').length;
  const warnings = checks.filter((item) => item.status === 'warning').length;
  const statusStyle = { healthy: 'bg-emerald-50 text-emerald-800 ring-emerald-200', warning: 'bg-amber-50 text-amber-800 ring-amber-200', error: 'bg-rose-50 text-rose-800 ring-rose-200' };
  return <>
    <SectionTitle eyebrow="DATA OPERATIONS" title="Data health" description="Review integrity checks against the business records that power your analytics."
      action={<button onClick={() => setRevision((value) => value + 1)} disabled={busy} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50">{busy ? 'Checking…' : 'Run checks again ↻'}</button>} />
    {error && <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
    <section className="grid gap-4 md:grid-cols-[minmax(240px,.8fr)_minmax(0,1.8fr)]">
      <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><p className="text-xs font-semibold uppercase tracking-[.12em] text-slate-500">Quality score</p><div className="mt-3 flex items-end gap-2"><strong className="font-display text-5xl tracking-tight text-slate-900">{busy ? '—' : `${data?.score ?? 0}`}</strong><span className="mb-1 text-sm text-slate-500">/ 100</span></div><div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${errors ? 'bg-rose-500' : warnings ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${data?.score ?? 0}%` }} /></div><div className="mt-5 grid grid-cols-2 gap-3"><div className="rounded-xl bg-rose-50 p-3"><strong className="block text-2xl text-rose-800">{errors}</strong><span className="text-xs text-rose-700">Errors</span></div><div className="rounded-xl bg-amber-50 p-3"><strong className="block text-2xl text-amber-800">{warnings}</strong><span className="text-xs text-amber-700">Warnings</span></div></div><p className="mt-4 text-xs leading-5 text-slate-500">Score is the share of the configured checks passing. It is not a certification of every field or business rule.</p><p className="mt-3 text-xs text-slate-400">Last checked {data?.generatedAt ? new Date(data.generatedAt).toLocaleString() : '—'}</p></article>
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-base font-bold text-slate-900">Integrity checks</h2><p className="mt-1 text-sm text-slate-500">Live PostgreSQL checks against the configured BI schema.</p></div><span className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${statusStyle[data?.status || 'healthy']}`}>{busy ? 'Checking' : data?.status === 'healthy' ? 'All checks passing' : data?.status === 'error' ? 'Needs attention' : 'Review warnings'}</span></div><div className="mt-4 divide-y divide-slate-100">{checks.map((item) => <div key={item.id} className="flex items-center gap-3 py-3"><span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold ${item.status === 'healthy' ? 'bg-emerald-50 text-emerald-700' : item.status === 'error' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>{item.status === 'healthy' ? '✓' : item.status === 'error' ? '!' : '•'}</span><span className="min-w-0 flex-1 text-sm font-medium text-slate-700">{item.label}</span><strong className={`tabular-nums text-sm ${item.value ? item.status === 'error' ? 'text-rose-700' : 'text-amber-700' : 'text-slate-500'}`}>{number(item.value)}</strong><span className="hidden w-16 text-right text-xs capitalize text-slate-400 sm:block">{item.status}</span></div>)}{!busy && !checks.length && !error && <p className="py-8 text-sm text-slate-500">No check results were returned.</p>}</div></article>
    </section>
    <section className="mt-4 grid gap-4 lg:grid-cols-[1fr_1fr]">
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="text-base font-bold text-slate-900">Connected data volume</h2><p className="mt-1 text-sm text-slate-500">Current source row counts; records remain in PostgreSQL.</p><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Customers', data?.records?.customers], ['Products', data?.records?.products], ['Orders', data?.records?.orders], ['Order items', data?.records?.orderItems]].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 p-3"><strong className="block text-xl tabular-nums text-slate-900">{busy ? '—' : number(value)}</strong><span className="text-xs text-slate-500">{label}</span></div>)}</div><p className="mt-4 text-xs text-slate-500">Latest order date: <strong className="text-slate-700">{data?.latestOrderDate ? new Date(`${data.latestOrderDate}T00:00:00`).toLocaleDateString() : 'No orders found'}</strong></p></article>
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="text-base font-bold text-slate-900">Semantic model</h2><p className="mt-1 text-sm text-slate-500">The application reads this documented contract using a restricted database role.</p><div className="mt-4 grid gap-2 sm:grid-cols-2">{[['customers', 'customer identity, region, creation date'], ['products', 'catalog, category, unit price'], ['orders', 'date, customer, completion status'], ['order_items', 'products, quantity, transaction price']].map(([table, description]) => <div key={table} className="rounded-xl bg-slate-50 px-3.5 py-3"><code className="text-xs font-bold text-slate-800">{table}</code><p className="mt-1 text-xs text-slate-500">{description}</p></div>)}</div><p className="mt-3 text-xs leading-5 text-slate-500">Revenue is calculated from completed order line items. The assistant does not infer profit, margin, or inventory without those source fields.</p></article>
    </section>
  </>;
}

export function BackupOperationsPage() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true); setError('');
    fetch('/api/backups/status', { credentials: 'same-origin', signal: controller.signal }).then(json).then(setData)
      .catch((caught) => { if (caught.name !== 'AbortError') setError(caught.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [revision]);
  async function runBackup() {
    setRunning(true); setError(''); setNotice('');
    try {
      const result = await json(await fetch('/api/backups/run', { method: 'POST', credentials: 'same-origin' }));
      setData(result.status); setNotice(`Encrypted snapshot created with ${number(result.backup.records)} records.`);
    } catch (caught) { setError(caught.message); }
    finally { setRunning(false); }
  }
  return <>
    <SectionTitle eyebrow="DATA OPERATIONS" title="Backup operations" description="Monitor encrypted snapshots and create an on-demand recovery point."
      action={<button onClick={() => setRevision((value) => value + 1)} disabled={busy || running} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50">Refresh status ↻</button>} />
    {error && <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}{notice && <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
    <section className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(280px,.7fr)]">
      <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[.12em] text-slate-500">Automated protection</p><h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">{data?.error ? 'Backup needs attention' : data?.latest ? 'Snapshots are being retained' : 'Waiting for first snapshot'}</h2><p className="mt-2 max-w-xl text-sm leading-6 text-slate-500">A repeatable-read database snapshot is serialized as JSON, encrypted with AES-256-GCM, and stored in the server backup volume.</p></div><span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${data?.error ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>{busy ? 'Checking' : data?.error ? 'Attention required' : 'Encryption enabled'}</span></div><div className="mt-6 grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-slate-50 p-4"><span className="text-xs text-slate-500">Schedule</span><strong className="mt-1 block text-lg text-slate-900">Every {data?.intervalHours ?? '—'} hours</strong></div><div className="rounded-xl bg-slate-50 p-4"><span className="text-xs text-slate-500">Retention</span><strong className="mt-1 block text-lg text-slate-900">{data?.retentionCount ?? '—'} snapshots</strong></div><div className="rounded-xl bg-slate-50 p-4"><span className="text-xs text-slate-500">Most recent</span><strong className="mt-1 block truncate text-sm text-slate-900">{data?.latest ? new Date(data.latest.createdAt).toLocaleString() : 'Not available'}</strong></div></div><button onClick={runBackup} disabled={running || busy} className="mt-5 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-slate-700 disabled:opacity-50">{running ? 'Creating encrypted snapshot…' : 'Create snapshot now ↗'}</button><p className="mt-3 text-xs leading-5 text-slate-500">Manual snapshots use the same encryption key and retention rules as scheduled snapshots. Keep the key in your secret manager.</p></article>
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex items-center justify-between gap-3"><div><h2 className="text-base font-bold text-slate-900">Recent snapshots</h2><p className="mt-1 text-sm text-slate-500">Encrypted files on the server volume</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{data?.recent?.length || 0}</span></div><div className="mt-4 divide-y divide-slate-100">{(data?.recent || []).map((backup) => <div key={backup.filename} className="flex items-center gap-3 py-3"><span className="grid h-9 w-9 place-items-center rounded-xl bg-teal-50 text-sm font-bold text-teal-800">J</span><div className="min-w-0 flex-1"><strong className="block truncate text-xs font-semibold text-slate-800">{backup.filename}</strong><small className="text-xs text-slate-500">{new Date(backup.createdAt).toLocaleString()}</small></div><span className="shrink-0 text-xs tabular-nums text-slate-500">{(backup.sizeBytes / 1024).toFixed(1)} KB</span></div>)}{!data?.recent?.length && <p className="py-10 text-center text-sm text-slate-500">No snapshot files are available yet.</p>}</div></article>
    </section>
    <section className="mt-4 grid gap-4 md:grid-cols-2"><article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="text-sm font-bold text-slate-900">Restore workflow</h2><p className="mt-2 text-sm leading-6 text-slate-500">Restore is an explicit administrator operation. Validate a snapshot with the restore tool in dry-run mode, then provide the exact database name to confirm an overwrite.</p><code className="mt-3 block overflow-x-auto rounded-xl bg-slate-950 p-3 text-xs text-slate-100">npm run restore -- &lt;snapshot&gt; --dry-run</code></article><article className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5"><h2 className="text-sm font-bold text-amber-950">Recovery key reminder</h2><p className="mt-2 text-sm leading-6 text-amber-900/75">Snapshots cannot be decrypted without <code>BACKUP_ENCRYPTION_KEY</code>. Store an independent copy outside this app host. The key is never shown in this dashboard.</p></article></section>
  </>;
}

export function TransactionsPage({ currency }) {
  const [draft, setDraft] = useState({ q: '', region: '', status: 'all', from: '', to: '', sort: 'date_desc' });
  const [filters, setFilters] = useState(draft);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    const query = new URLSearchParams({ ...filters, page: String(page), pageSize: String(pageSize) });
    fetch(`/api/orders?${query}`, { signal: controller.signal, credentials: 'same-origin' })
      .then(json).then(setData).catch((caught) => { if (caught.name !== 'AbortError') setError(caught.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [filters, page, pageSize]);

  async function exportOrders() {
    setExporting(true);
    setError('');
    try {
      const query = new URLSearchParams(filters);
      const response = await fetch(`/api/orders/export.csv?${query}`, { credentials: 'same-origin' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || 'The order export could not be generated.');
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'northstar-orders.csv';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (caught) {
      setError(caught.message || 'The order export could not be generated.');
    } finally {
      setExporting(false);
    }
  }

  return <>
    <SectionTitle eyebrow="DATA EXPLORER" title="Orders" description="Search, filter, sort, and export the transactions behind your metrics."
      action={<button onClick={exportOrders} disabled={!data?.total || exporting} className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-45">{exporting ? 'Preparing export…' : 'Export filtered orders ↓'}</button>} />
    <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm md:p-5">
      <form onSubmit={(event) => { event.preventDefault(); setPage(1); setFilters({ ...draft }); }} className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(180px,1fr)_130px_130px_145px_145px_155px_auto]">
        <label className="grid gap-1.5 text-xs font-medium text-slate-600">Search orders or customers<input value={draft.q} onChange={(event) => setDraft((current) => ({ ...current, q: event.target.value }))} maxLength={100} placeholder="Customer name or order number" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-400 focus:ring-2 focus:ring-teal-100" /></label>
        <label className="grid gap-1.5 text-xs font-medium text-slate-600">Region contains<input value={draft.region} onChange={(event) => setDraft((current) => ({ ...current, region: event.target.value }))} maxLength={80} placeholder="Any region" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-400 focus:ring-2 focus:ring-teal-100" /></label>
        <label className="grid gap-1.5 text-xs font-medium text-slate-600">Status<select value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value }))} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="all">All statuses</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="refunded">Refunded</option></select></label>
        <label className="grid gap-1.5 text-xs font-medium text-slate-600">From<input type="date" value={draft.from} onChange={(event) => setDraft((current) => ({ ...current, from: event.target.value }))} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-xs font-medium text-slate-600">To<input type="date" value={draft.to} onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" /></label>
        <label className="grid gap-1.5 text-xs font-medium text-slate-600">Sort by<select value={draft.sort} onChange={(event) => setDraft((current) => ({ ...current, sort: event.target.value }))} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="date_desc">Newest first</option><option value="date_asc">Oldest first</option><option value="amount_desc">Largest amount</option></select></label>
        <button className="self-end rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700">Apply</button>
      </form>
      {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{error}</p>}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4"><h2 className="font-display text-base font-bold">Transaction history</h2><p className="text-xs text-slate-500">{busy ? 'Refreshing…' : `${number(data?.total)} orders found`}</p></div>
      <div className="mt-3 overflow-x-auto rounded-xl border border-slate-100">
        <table className="min-w-[760px] w-full text-left text-sm">
          <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-[.1em] text-slate-500"><tr><th className="px-4 py-3">Order</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Region</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Items</th><th className="px-4 py-3 text-right">Amount</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{data?.orders?.map((order) => <tr key={order.order_id} className="hover:bg-slate-50/70"><td className="px-4 py-3.5"><strong className="block text-sm text-slate-700">#{order.order_id}</strong><small className="text-xs text-slate-400">{new Date(`${order.ordered_at}T00:00:00`).toLocaleDateString()}</small></td><td className="px-4 py-3.5 font-medium text-slate-700">{order.customer_name}</td><td className="px-4 py-3.5 text-slate-500">{order.region}</td><td className="px-4 py-3.5"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium capitalize ${order.status === 'completed' ? 'bg-emerald-50 text-emerald-700' : order.status === 'cancelled' ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-700'}`}>{order.status}</span></td><td className="px-4 py-3.5 text-slate-500">{number(order.line_items)} lines · {number(order.units)} units</td><td className="px-4 py-3.5 text-right font-semibold tabular-nums text-slate-800">{money(order.amount, currency)}</td></tr>)}</tbody>
        </table>
        {!busy && !error && !data?.orders?.length && <p className="p-10 text-center text-sm text-slate-400">No orders match these filters.</p>}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><p className="text-xs text-slate-500">Page {data?.page || page} of {Math.max(1, data?.totalPages || 0)}</p><label className="flex items-center gap-2 text-xs text-slate-500">Rows<select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"><option value={20}>20</option><option value={50}>50</option><option value={100}>100</option></select></label></div><div className="flex gap-2"><button onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1 || busy} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 disabled:opacity-40">← Previous</button><button onClick={() => setPage((current) => current + 1)} disabled={!data || page >= data.totalPages || busy} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 disabled:opacity-40">Next →</button></div></div>
    </section>
  </>;
}

export function AssistantPage({ messages, asking, onAsk, mode, dataNotice }) {
  const [question, setQuestion] = useState('');
  const suggestions = [
    'Compare revenue by region this year', 'Which products sold the fewest units?',
    'Show monthly revenue for the last 12 months', 'Who are our top 10 customers by revenue?',
    'What was the average order value last month?', 'Show revenue by product in the last 90 days',
    'How much did we lose to refunds and cancellations?', 'How many cancelled orders did we have last month?',
  ];

  function submit(event) {
    event.preventDefault();
    if (!question.trim() || asking) return;
    onAsk(question);
    setQuestion('');
  }

  return <>
    <SectionTitle eyebrow="NORTHSTAR INTELLIGENCE" title="Ask your business" description="Explore approved business measures with explainable, read-only answers." />
    <section className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex min-h-[560px] flex-col rounded-2xl border border-slate-200/80 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4"><div><h2 className="font-display font-bold">Business analyst</h2><p className="mt-1 text-xs text-slate-500">{mode === 'ai' ? 'AI-assisted planner · approved database fields only' : 'Local database analyst · safe, predefined queries'}</p></div><span className="flex items-center gap-2 text-xs text-emerald-700"><i className="h-2 w-2 rounded-full bg-emerald-400"/>Database ready</span></div>
        <div className="flex-1 space-y-5 overflow-y-auto p-5" aria-live="polite">
          {!messages.length && <div className="max-w-xl py-8"><div className="mb-4 grid h-11 w-11 place-items-center rounded-2xl bg-teal-100 text-xl text-teal-700">✳</div><h3 className="font-display text-lg font-bold text-slate-800">What would you like to understand?</h3><p className="mt-2 text-sm leading-6 text-slate-500">Ask about revenue, order status, cancellations and refunds, customers, product prices, or trends. Supported answers show their definition and the SQL used.</p></div>}
          {messages.map((message) => <div key={message.id} className="space-y-3">
            <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-teal-600 px-4 py-3 text-sm leading-6 text-white">{message.question}</div>
            <div className="max-w-[94%] rounded-2xl rounded-bl-md border border-slate-100 bg-slate-50 px-4 py-3.5 text-sm leading-6 text-slate-700">
              {message.loading ? <span className="text-slate-500">Analyzing your question…</span> : <><p>{message.result?.answer}</p>{message.result?.definition && <p className="mt-2 text-xs text-slate-500">{message.result.definition}</p>}{message.result?.rows?.length > 0 && <div className="mt-3 grid gap-1.5">{message.result.rows.slice(0, 10).map((row, index) => <div key={`${row.label}-${index}`} className="flex justify-between gap-4 border-t border-slate-200/70 pt-1.5 text-xs"><span className="truncate font-medium">{row.label}</span><span className="shrink-0 tabular-nums">{row.value}</span></div>)}</div>}{message.result?.sql && <details className="mt-3"><summary className="cursor-pointer text-xs font-semibold text-teal-700">View generated SQL</summary><pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 p-3 text-[11px] leading-5 text-slate-100">{message.result.sql}</pre></details>}</>}
            </div>
          </div>)}
        </div>
        <div className="border-t border-slate-100 p-4">
          {!messages.length && <div className="mb-3 flex flex-wrap gap-2">{suggestions.map((text) => <button key={text} onClick={() => { onAsk(text); }} disabled={asking} className="rounded-full border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 hover:border-teal-200 hover:text-teal-700 disabled:opacity-45">{text}</button>)}</div>}
          <form onSubmit={submit} className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2 focus-within:border-teal-400 focus-within:ring-2 focus-within:ring-teal-100"><input value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={300} aria-label="Ask your business" placeholder="Ask a question about your business…" className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm outline-none"/><button disabled={!question.trim() || asking} className="rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-45">{asking ? 'Working…' : 'Ask ↗'}</button></form>
        </div>
      </div>
      <aside className="h-fit rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <p className="text-[10px] font-bold tracking-[.15em] text-slate-400">CONNECTED DATA</p><div className="mt-4 grid gap-3 text-sm"><div><strong className="text-slate-700">Measures</strong><p className="mt-1 text-xs leading-5 text-slate-500">Completed sales, orders, active/registered/new customers, units, and average order value</p></div><div><strong className="text-slate-700">Order value</strong><p className="mt-1 text-xs leading-5 text-slate-500">Cancelled/refunded gross value and counts. It cannot calculate profit without product costs or expenses.</p></div><div><strong className="text-slate-700">Catalog & breakdowns</strong><p className="mt-1 text-xs leading-5 text-slate-500">Listed product prices; month, product, category, customer, region, and order status</p></div><div><strong className="text-slate-700">Safe by design</strong><p className="mt-1 text-xs leading-5 text-slate-500">Questions map to predefined read-only SQL. It cannot create arbitrary SQL or access other tables.</p></div></div>
        <p className="mt-5 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">{dataNotice} If a field is missing, I’ll say what the database does not contain instead of guessing.</p>
      </aside>
    </section>
  </>;
}
