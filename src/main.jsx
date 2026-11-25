import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import OpticalRefractionRuntime from './optical-refraction.jsx';
import { AnalyticsPage, AssistantPage, BackupOperationsPage, DataQualityPage, ReportsPage, TransactionsPage } from './features.jsx';

const navItems = [
  ['overview', 'Overview', '◫'], ['analytics', 'Analytics', '▥'],
  ['transactions', 'Orders', '▤'], ['quality', 'Data health', '✓'],
  ['reports', 'Reports', '◷'], ['assistant', 'AI analyst', '✳'],
  ['backups', 'Backups', '⤓'],
];
const pageNames = Object.fromEntries(navItems.map(([id, label]) => [id, label]));

function pageFromHash() {
  const page = window.location.hash.slice(1);
  return pageNames[page] ? page : 'overview';
}

const prompts = [
  ['↗', 'Revenue last month', 'How much revenue did we generate last month?'],
  ['♙', 'Top customers', 'Who are our top 10 customers by revenue?'],
  ['↓', 'Lowest-selling product', 'Which product sold the fewest units?'],
  ['⌁', 'Revenue by region', 'Show completed revenue by region last month'],
  ['▥', 'Monthly trend', 'Show monthly revenue for the last 12 months'],
  ['◇', 'Average order value', 'What was the average order value last month?'],
];

function apiJson(response) {
  return response.json().catch(() => ({})).then((data) => {
    if (!response.ok) {
      const error = new Error(data.error || 'The request could not be completed.');
      error.status = response.status;
      throw error;
    }
    return data;
  });
}

function money(value, currency = 'USD', maximumFractionDigits = 0) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits }).format(Number(value ?? 0));
  } catch {
    return `${currency} ${Number(value ?? 0).toLocaleString()}`;
  }
}

function number(value) {
  return Number(value ?? 0).toLocaleString();
}

function Icon({ children, className = '' }) {
  return <span className={`inline-grid h-8 w-8 place-items-center rounded-xl bg-white/70 text-teal-600 shadow-sm ${className}`}>{children}</span>;
}

function MetricCard({ label, value, note, glyph, tone = 'teal', change }) {
  const tones = {
    teal: 'bg-teal-100 text-teal-600',
    blue: 'bg-sky-100 text-sky-600',
    mint: 'bg-emerald-100 text-emerald-600',
    amber: 'bg-amber-100 text-amber-600',
  };
  return <article className="rounded-2xl border border-white/80 bg-white/80 p-4 shadow-sm">
    <div className="flex items-center justify-between">
      <span className="text-[10px] font-bold tracking-[.14em] text-slate-500">{label}</span>
      <Icon className={tones[tone]}>{glyph}</Icon>
    </div>
    <div className="mt-3 font-display text-2xl font-bold tracking-tight text-slate-800">{value ?? '—'}</div>
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1"><p className="text-[10px] text-slate-400">{note}</p>{change != null && <span className={`text-[10px] font-semibold ${Number(change) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{Number(change) >= 0 ? '↑' : '↓'} {Math.abs(Number(change))}% vs prior month</span>}</div>
  </article>;
}

function RevenueChart({ data, months, onMonthsChange, currency }) {
  const points = data?.points || [];
  const width = 640;
  const height = 230;
  const left = 16;
  const right = 8;
  const top = 14;
  const bottom = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const values = points.map((point) => Number(point.revenue));
  const maximum = Math.max(1, ...values);
  const slot = points.length ? plotWidth / points.length : plotWidth;
  const barWidth = Math.min(44, slot * 0.56);
  const gridLines = [0, 1, 2, 3];
  const axisMoney = (value) => value === 0 ? '0' : new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value);

  return <article id="revenue" className="rounded-2xl border border-white/80 bg-white/85 p-5 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="font-display text-sm font-bold">Revenue over time</h2>
        <p className="mt-1 text-[10px] text-slate-400">Completed orders · database values</p>
      </div>
      <label className="flex items-center gap-2 text-[10px] text-slate-500">
        <span>Range</span>
        <select value={months} onChange={(event) => onMonthsChange(Number(event.target.value))} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10px]">
          <option value="6">6 months</option>
          <option value="12">12 months</option>
        </select>
      </label>
    </div>
    {points.length ? <div className="mt-4">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${months}-month completed revenue chart in ${currency}`} className="revenue-chart w-full">
        {gridLines.map((line) => {
          const y = top + (plotHeight * line) / 3;
          const value = maximum * (1 - line / 3);
          return <g key={line}>
            <line x1={left} x2={width - right} y1={y} y2={y} stroke="#e9eaf2" strokeDasharray={line ? '3 4' : undefined} />
            <text x={left} y={y - 4} textAnchor="start" fill="#9aa3b4" fontSize="9">{axisMoney(value)}</text>
          </g>;
        })}
        {points.map((point, index) => {
          const value = Number(point.revenue);
          const barHeight = Math.max(value > 0 ? 2 : 0, (value / maximum) * (plotHeight - 8));
          const x = left + slot * index + (slot - barWidth) / 2;
          const y = top + plotHeight - barHeight;
          const label = new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(`${point.month}T00:00:00Z`));
          return <g key={point.month}>
            <rect x={x} y={y} width={barWidth} height={barHeight} rx="5" fill="url(#revenueBar)" />
            <title>{`${point.label}: ${money(point.revenue, currency, 2)} · ${number(point.orders)} orders`}</title>
            <text x={x + barWidth / 2} y={height - 10} textAnchor="middle" fill="#9099ab" fontSize="9">{label}</text>
          </g>;
        })}
        <defs><linearGradient id="revenueBar" x1="0" y1="1" x2="0" y2="0"><stop stopColor="#b8aaff"/><stop offset="1" stopColor="#725ce9"/></linearGradient></defs>
      </svg>
      <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-[9px] text-slate-400">
        <span>{points[0]?.label} – {points.at(-1)?.label}</span>
        <span>{number(points.reduce((sum, point) => sum + Number(point.orders), 0))} completed orders</span>
      </div>
    </div> : <p className="py-16 text-center text-xs text-slate-400">Revenue history is unavailable.</p>}
  </article>;
}

function GlassIorControl({ value, onChange }) {
  return <div className="glass-ior-control">
    <label htmlFor="glass-ior">
      <span>Glass refraction <small>IOR</small></span>
      <output htmlFor="glass-ior">{value.toFixed(2)}</output>
    </label>
    <input id="glass-ior" type="range" min="1" max="1.8" step="0.01" value={value} onChange={(event) => onChange(Number(event.target.value))} aria-label="Glass index of refraction" />
  </div>;
}

function LoginScreen({ onSignedIn }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signIn(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const session = await apiJson(await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username, password }),
      }));
      setPassword('');
      onSignedIn(session);
    } catch (caught) {
      setError(caught.message || 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="login-page">
    <section className="login-card">
      <div className="mb-6 flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-teal-600 font-display text-xl font-extrabold text-white">N</span>
        <div><p className="font-display text-lg font-extrabold">Northstar</p><p className="text-[11px] text-slate-500">Secure analytics workspace</p></div>
      </div>
      <h1 className="font-display text-xl font-bold">Sign in to your workspace</h1>
      <p className="mt-2 text-xs leading-5 text-slate-500">Your sign-in is required before the dashboard can access analytics or backup status.</p>
      <form onSubmit={signIn} className="mt-6 grid gap-4">
        <label className="grid gap-1.5 text-[11px] font-semibold text-slate-600">Username
          <input autoComplete="username" required maxLength={100} value={username} onChange={(event) => setUsername(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-teal-400 focus:ring-2 focus:ring-teal-100" />
        </label>
        <label className="grid gap-1.5 text-[11px] font-semibold text-slate-600">Password
          <input type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={(event) => setPassword(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-teal-400 focus:ring-2 focus:ring-teal-100" />
        </label>
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
        <button disabled={busy} className="rounded-xl bg-teal-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-teal-200 disabled:opacity-60">{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </section>
  </main>;
}

function App() {
  const [activePage, setActivePage] = useState(pageFromHash);
  const [session, setSession] = useState(null);
  const [sessionError, setSessionError] = useState('');
  const [workspace, setWorkspace] = useState(null);
  const [metrics, setMetrics] = useState(null);
  const [products, setProducts] = useState([]);
  const [underperforming, setUnderperforming] = useState([]);
  const [recentOrders, setRecentOrders] = useState([]);
  const [trend, setTrend] = useState(null);
  const [trendMonths, setTrendMonths] = useState(6);
  const [connection, setConnection] = useState('Checking data connection');
  const [backup, setBackup] = useState('Checking encrypted backup…');
  const [backupProblem, setBackupProblem] = useState(false);
  const [dashboardProblem, setDashboardProblem] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);
  const [conversation, setConversation] = useState([]);
  const [asking, setAsking] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteSearch, setPaletteSearch] = useState('');
  const [activePrompt, setActivePrompt] = useState(0);
  const [optics, setOptics] = useState(null);
  const [glassIor, setGlassIor] = useState(1.46);
  const paletteRef = useRef(null);
  const paletteInputRef = useRef(null);

  function navigate(page, event) {
    event?.preventDefault();
    if (!pageNames[page]) return;
    setActivePage(page);
    setPaletteOpen(false);
    if (window.location.hash !== `#${page}`) window.history.pushState({ page }, '', `#${page}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  const dateLabel = useMemo(() => {
    try { return new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: workspace?.timeZone || 'UTC' }).format(new Date()); }
    catch { return new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date()); }
  }, [workspace?.timeZone]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/session', { credentials: 'same-origin' })
      .then(apiJson)
      .then((result) => { if (!cancelled) setSession(result); })
      .catch((error) => { if (!cancelled) setSessionError(error.message); });
    fetch('/api/config').then(apiJson).then((config) => { if (!cancelled) setWorkspace(config); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const syncPage = () => setActivePage(pageFromHash());
    window.addEventListener('popstate', syncPage);
    window.addEventListener('hashchange', syncPage);
    return () => {
      window.removeEventListener('popstate', syncPage);
      window.removeEventListener('hashchange', syncPage);
    };
  }, []);

  useEffect(() => {
    if (!session?.authenticated) return undefined;
    let cancelled = false;
    let loading = false;
    async function refreshDashboard() {
      if (loading || cancelled) return;
      loading = true;
      try {
        const [healthResponse, summaryResponse, productResponse, underperformingResponse, trendResponse, backupResponse, ordersResponse] = await Promise.all([
          fetch('/health'), fetch('/api/analytics/summary'), fetch('/api/analytics/products/top'),
          fetch('/api/analytics/products/underperforming'), fetch(`/api/analytics/revenue/trend?months=${trendMonths}`),
          fetch('/api/backups/status'), fetch('/api/orders?page=1&pageSize=20&sort=date_desc'),
        ]);
        const [health, summary, productData, underperformingData, trendData, orderData] = await Promise.all([
          apiJson(healthResponse), apiJson(summaryResponse), apiJson(productResponse), apiJson(underperformingResponse), apiJson(trendResponse), apiJson(ordersResponse),
        ]);
        const backupData = backupResponse.ok ? await backupResponse.json() : null;
        if (cancelled) return;
        setConnection(health.database === 'connected' ? 'Data connected' : 'Data unavailable');
        setMetrics(summary);
        setProducts(productData.products || []);
        setUnderperforming(underperformingData.products || []);
        setTrend(trendData);
        setRecentOrders(orderData.orders || []);
        setBackup(backupData?.latest ? `Encrypted backup · ${new Date(backupData.latest.createdAt).toLocaleString()}` : 'Encrypted backup is waiting for its first snapshot');
        setBackupProblem(Boolean(backupData?.error) || !backupResponse.ok);
        setDashboardProblem('');
      } catch (error) {
        if (cancelled) return;
        if (error.status === 401) setSession((current) => current ? { ...current, authenticated: false } : current);
        setConnection('Data unavailable');
        setDashboardProblem(error.message || 'Analytics could not be loaded.');
      } finally {
        loading = false;
      }
    }
    void refreshDashboard();
    const interval = window.setInterval(refreshDashboard, 60_000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [session?.authenticated, trendMonths]);

  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((value) => !value);
      }
      if (event.key === 'Escape') setPaletteOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!paletteOpen) return undefined;
    const previouslyFocused = document.activeElement;
    window.requestAnimationFrame(() => paletteInputRef.current?.focus());
    return () => previouslyFocused?.focus?.();
  }, [paletteOpen]);

  async function ask(text) {
    const safeQuestion = text.trim();
    if (!safeQuestion || asking) return;
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setConversation((current) => [...current, { id, question: safeQuestion, loading: true }].slice(-20));
    setPaletteOpen(false);
    setQuestion(safeQuestion);
    setAsking(true);
    setAnswer(null);
    try {
      const result = await apiJson(await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ question: safeQuestion }),
      }));
      setAnswer(result);
      setConversation((current) => current.map((message) => message.id === id ? { ...message, loading: false, result } : message));
    } catch (error) {
      if (error.status === 401) setSession((current) => current ? { ...current, authenticated: false } : current);
      const result = { answer: error.message || 'Unable to answer that question.' };
      setAnswer(result);
      setConversation((current) => current.map((message) => message.id === id ? { ...message, loading: false, result } : message));
    } finally {
      setAsking(false);
      window.setTimeout(() => document.querySelector(activePage === 'assistant' ? '#assistant-thread' : '#ask')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
    }
  }

  async function signOut() {
    try {
      await apiJson(await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }));
      setSession((current) => current ? { ...current, authenticated: false } : current);
      setAnswer(null);
      setPaletteOpen(false);
    } catch {
      setDashboardProblem('Sign out could not be confirmed. Close this browser session before leaving the device.');
    }
  }

  const paletteActions = [
    ...navItems.map(([id, label, icon]) => ({ type: 'page', id, icon, label: `Open ${label}`, detail: `Go to ${label.toLowerCase()}` })),
    ...prompts.map(([icon, label, prompt]) => ({ type: 'question', icon, label, detail: prompt, prompt })),
  ];
  const filteredPrompts = paletteActions.filter((item) => `${item.label} ${item.detail}`.toLowerCase().includes(paletteSearch.toLowerCase()));
  const opticalLabel = optics === false ? 'WebGL refraction unavailable' : optics ? 'WebGL lens refraction active' : 'Checking refraction…';
  const currency = metrics?.currency || workspace?.currency || 'USD';
  const assistantMode = workspace?.assistantMode || 'guided';

  if (sessionError) return <main className="grid min-h-screen place-items-center p-6"><p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">Could not reach the application server: {sessionError}</p></main>;
  if (!session) return <main className="grid min-h-screen place-items-center text-sm text-slate-500">Loading secure workspace…</main>;
  if (session.enabled && !session.authenticated) return <LoginScreen onSignedIn={setSession} />;

  return <>
    <OpticalRefractionRuntime onStatus={setOptics} />
    <div id="workspace-shell" className="workspace-shell min-h-screen text-slate-800">
      <aside data-liquid-glass data-ior={glassIor.toFixed(2)} className="workspace-sidebar fixed inset-y-0 left-0 z-20 flex w-[256px] flex-col border-r border-white/10 bg-slate-950/90 px-4 py-7 max-[1080px]:w-[220px] max-[760px]:inset-x-0 max-[760px]:bottom-0 max-[760px]:top-auto max-[760px]:z-30 max-[760px]:h-[70px] max-[760px]:w-full max-[760px]:border-r-0 max-[760px]:border-t max-[760px]:px-2 max-[760px]:py-2">
        <button type="button" onClick={(event) => navigate('overview', event)} className="mb-8 flex items-center gap-2.5 px-1 text-left font-display text-lg font-extrabold tracking-tight text-white max-[760px]:hidden" aria-label="Northstar overview"><span className="grid h-9 w-9 place-items-center rounded-xl bg-teal-400 text-slate-950 shadow-lg shadow-teal-500/20">N</span><span>northstar<span className="text-teal-300">.</span></span></button>
        <div className="workspace-switcher mb-7 flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-2 max-[760px]:hidden"><span className="grid h-8 w-8 place-items-center rounded-lg bg-teal-400/15 font-bold text-teal-200">{(workspace?.workspaceName || 'Northstar').slice(0, 1)}</span><span className="min-w-0"><strong className="block truncate text-[11px] text-slate-100">{workspace?.workspaceName || 'Analytics workspace'}</strong><small className="text-[10px] text-slate-400">Connected workspace</small></span></div>
        <p className="mb-2 px-2 text-[9px] font-bold tracking-[.16em] text-slate-500 max-[760px]:hidden">WORKSPACE</p>
        <nav aria-label="Workspace navigation" className="workspace-nav grid gap-1">{navItems.map(([id, label, icon]) => <a key={id} href={`#${id}`} onClick={(event) => navigate(id, event)} title={label} aria-label={label} aria-current={activePage === id ? 'page' : undefined} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-xs transition ${activePage === id ? 'border border-white/10 bg-white/10 font-semibold text-white shadow-sm' : 'text-slate-400 hover:bg-white/5 hover:text-white'}`}><span className="grid w-4 place-items-center text-sm">{icon}</span><span className="max-[760px]:hidden">{label}</span></a>)}</nav>
        <div className="mt-6 rounded-2xl border border-white/10 bg-white/5 p-3 max-[760px]:hidden"><p className="text-[9px] font-bold tracking-[.12em] text-teal-300">DATABASE STATUS</p><div className="mt-2 flex items-center gap-2 text-[11px] font-medium text-slate-100"><i className={`h-2 w-2 rounded-full ${connection === 'Data connected' ? 'bg-emerald-400' : 'bg-amber-400'}`} />{connection}</div><p className="mt-1 text-[10px] leading-4 text-slate-400">Metrics refresh automatically every minute.</p></div>
        <div className="mt-auto flex items-center gap-2 border-t border-white/10 pt-4 max-[760px]:hidden"><span className="grid h-8 w-8 place-items-center rounded-full bg-teal-400/15 text-xs font-bold text-teal-200">{(session.username || 'U').slice(0, 1).toUpperCase()}</span><span className="min-w-0 flex-1"><strong className="block truncate text-[11px] text-slate-100">{session.username || 'User'}</strong><small className="text-[10px] text-slate-400">Workspace admin</small></span>{session.enabled && <button onClick={signOut} className="rounded-lg px-2 py-1 text-[10px] text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Sign out" title="Sign out">↗ Sign out</button>}</div>
      </aside>

      <main id="top" className="workspace-main ml-[256px] px-8 max-[1080px]:ml-[220px] max-[760px]:ml-0 max-[760px]:px-4 max-[760px]:pb-24">
        <header className="workspace-header flex min-h-[72px] items-center justify-between gap-3 border-b border-slate-200/75"><span className="truncate text-sm text-slate-500">{workspace?.workspaceName || 'Workspace'} <span className="px-2 text-slate-300">/</span><strong className="text-slate-800">{pageNames[activePage]}</strong></span><div className="flex shrink-0 items-center gap-3"><span className={`hidden items-center gap-2 text-xs sm:flex ${connection === 'Data connected' ? 'text-emerald-700' : 'text-amber-700'}`}><i className={`h-2 w-2 rounded-full ${connection === 'Data connected' ? 'bg-emerald-400' : 'bg-amber-400'}`}/>{connection}</span><button data-liquid-glass data-ior={glassIor.toFixed(2)} aria-label="Open command palette" onClick={() => setPaletteOpen(true)} className="rounded-xl border border-white/80 bg-white/50 px-3.5 py-2 text-xs font-medium text-slate-700">⌘K <span className="ml-1 text-slate-400">Search</span></button><span className="grid h-9 w-9 place-items-center rounded-full bg-teal-100 text-xs font-bold text-teal-800">{(session.username || 'U').slice(0, 1).toUpperCase()}</span></div></header>
        {dashboardProblem && <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">{dashboardProblem}</div>}
        {activePage === 'overview' && <div className="pb-4">
          <section className="flex items-end justify-between gap-4 py-7 max-[760px]:items-start"><div><p className="mb-2 text-[10px] font-bold tracking-[.13em] text-slate-400">{dateLabel.toLocaleUpperCase()} <span className="px-2 text-slate-300">/</span> BUSINESS OVERVIEW</p><h1 className="font-display text-3xl font-bold tracking-tight text-slate-800 max-[760px]:text-xl">Good day, {session.username || 'there'} <span className="text-amber-400">✳</span></h1><p className="mt-1.5 text-sm text-slate-500">A live view of revenue, customers, orders, and product health.</p></div><span className="rounded-xl border border-white/80 bg-white/55 px-3 py-2 text-xs text-slate-600">Previous calendar month</span></section>
          <section id="metrics" aria-label="Key business metrics" className="grid grid-cols-4 gap-3 max-[1050px]:grid-cols-2 max-[460px]:grid-cols-1">
            <MetricCard label="TOTAL REVENUE" value={metrics && money(metrics.revenue, currency)} note="Previous calendar month" glyph="↗" tone="teal" change={metrics?.revenueChangePercent} />
            <MetricCard label="ORDERS" value={metrics?.orders?.toLocaleString()} note="Completed orders last month" glyph="▣" tone="blue" change={metrics?.ordersChangePercent} />
            <MetricCard label="AVG. ORDER VALUE" value={metrics && money(metrics.averageOrderValue, currency, 2)} note="Average completed order" glyph="◇" tone="mint" />
            <MetricCard label="ACTIVE CUSTOMERS" value={metrics?.customers?.toLocaleString()} note="With completed orders last month" glyph="♙" tone="amber" />
          </section>
          <section className="mt-4 grid grid-cols-[1.6fr_1fr] gap-4 max-[900px]:grid-cols-1">
            <RevenueChart data={trend} months={trendMonths} onMonthsChange={setTrendMonths} currency={currency} />
            <article id="products" className="rounded-2xl border border-white/80 bg-white/85 p-5 shadow-sm"><div className="flex items-center justify-between"><div><h2 className="font-display text-base font-bold">Top products</h2><p className="mt-1 text-xs text-slate-400">By completed-order revenue · all time</p></div><span className="flex items-center gap-1.5 text-[9px] font-bold tracking-widest text-emerald-600"><i className="h-1.5 w-1.5 rounded-full bg-emerald-400"/>LIVE</span></div><div className="mt-3 divide-y divide-slate-100">{products.map((product, index) => <div key={product.product_id} className="flex items-center gap-2.5 py-2.5"><Icon className={['bg-amber-50 text-amber-600', 'bg-blue-50 text-blue-600', 'bg-teal-50 text-teal-600', 'bg-emerald-50 text-emerald-600'][index % 4]}>{['◉', '◒', '▤', '⌁'][index % 4]}</Icon><div className="min-w-0 flex-1"><strong className="block truncate text-xs">{product.product_name}</strong><small className="text-[10px] text-slate-400">{product.category} · {number(product.units_sold)} units</small></div><strong className="text-xs">{money(product.revenue, currency, 2)}</strong></div>)}</div>{!products.length && <p className="py-8 text-center text-xs text-slate-400">No completed product sales yet.</p>}<p className="mt-2 text-[10px] text-slate-400">Based on completed orders</p></article>
          </section>
          <section className="mt-4 grid grid-cols-[1.35fr_1fr] gap-4 max-[900px]:grid-cols-1">
            <article className="rounded-2xl border border-white/80 bg-white/85 p-5 shadow-sm"><div className="flex items-center justify-between gap-3"><div><p className="text-[10px] font-bold tracking-[.13em] text-teal-600">ORDER OPERATIONS</p><h2 className="mt-1 font-display text-base font-bold">Recent transactions</h2></div><button onClick={(event) => navigate('transactions', event)} className="rounded-lg px-3 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50">All orders ↗</button></div><div className="mt-3 divide-y divide-slate-100">{recentOrders.slice(0, 5).map((order) => <div key={order.order_id} className="flex items-center gap-3 py-3"><span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl text-xs font-bold ${order.status === 'completed' ? 'bg-emerald-50 text-emerald-700' : order.status === 'refunded' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>{order.status === 'completed' ? '✓' : order.status === 'refunded' ? '↩' : '—'}</span><div className="min-w-0 flex-1"><strong className="block truncate text-xs text-slate-700">{order.customer_name}</strong><small className="text-[10px] text-slate-400">Order #{order.order_id} · {new Date(`${order.ordered_at}T00:00:00`).toLocaleDateString()}</small></div><span className="mr-2 rounded-full bg-slate-50 px-2 py-1 text-[9px] capitalize text-slate-500">{order.status}</span><strong className="text-xs tabular-nums">{money(order.amount, currency, 2)}</strong></div>)}</div>{!recentOrders.length && <p className="py-8 text-center text-xs text-slate-400">No orders are available.</p>}</article>
            <article className="rounded-2xl border border-amber-100 bg-gradient-to-br from-amber-50/90 to-white p-5 shadow-sm"><div className="flex items-center justify-between"><div><p className="text-[10px] font-bold tracking-[.13em] text-amber-700">PRODUCT HEALTH</p><h2 className="mt-1 font-display text-base font-bold">Needs a closer look</h2></div><span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-100 text-lg text-amber-700">⌁</span></div><p className="mt-2 text-xs leading-5 text-slate-500">Lowest unit sales across completed orders, ranked from your live product catalog.</p>{underperforming.slice(0, 3).map((product, index) => <div key={product.product_id} className="mt-3 flex items-center justify-between gap-3 border-t border-amber-100/80 pt-3"><div className="min-w-0"><strong className="block truncate text-xs text-slate-700">{product.product_name}</strong><small className="text-[10px] text-slate-500">{product.category}{index === 0 ? ' · lowest units' : ''}</small></div><span className="shrink-0 text-right"><strong className="block text-xs tabular-nums">{number(product.units_sold)} units</strong><small className="text-[10px] text-slate-500">{money(product.revenue, currency, 2)}</small></span></div>)}{!underperforming.length && <p className="py-6 text-center text-xs text-slate-400">Product health data is unavailable.</p>}<button onClick={(event) => navigate('analytics', event)} className="mt-4 w-full rounded-xl border border-amber-200 bg-white/75 px-3 py-2.5 text-xs font-semibold text-amber-800 hover:bg-white">Explore product performance ↗</button></article>
          </section>
          <section id="ask" className="mt-4 grid grid-cols-[38px_1fr] gap-3 rounded-2xl border border-teal-200/70 bg-gradient-to-r from-teal-50/90 to-white/85 p-5 shadow-sm"><div className="grid h-9 w-9 place-items-center rounded-xl bg-teal-100 text-lg text-teal-600">✳</div><div><div className="flex flex-wrap items-center gap-2"><h2 className="font-display text-base font-bold">Ask your data</h2><span className="rounded bg-teal-100 px-1.5 py-0.5 text-[9px] font-bold tracking-widest text-teal-600">{assistantMode === 'ai' ? 'AI-ASSISTED PLANNER' : 'DATABASE ASSISTANT'}</span></div><p className="mt-1 text-xs text-slate-500">Answers come from your connected data. Missing fields and unsupported questions are called out clearly.</p>{workspace?.assistantDataNotice && <p className="mt-1 text-[10px] leading-4 text-slate-400">{workspace.assistantDataNotice}</p>}<div className="mt-3 flex flex-wrap gap-2">{prompts.slice(0, 3).map(([icon, label, text]) => <button key={label} onClick={() => ask(text)} disabled={asking} className="rounded-full border border-teal-100 bg-white/80 px-3 py-2 text-[10px] font-medium text-teal-700 disabled:opacity-50">{icon} &nbsp;{label}</button>)}<button onClick={(event) => navigate('assistant', event)} className="rounded-full px-3 py-2 text-[10px] font-semibold text-teal-700 hover:bg-white/70">Open analyst ↗</button></div></div>
            <form onSubmit={(event) => { event.preventDefault(); void ask(question); }} className="col-span-2 mt-1 flex flex-wrap items-center gap-2 rounded-2xl border border-white/90 bg-white/45 p-2 shadow-sm" data-liquid-glass data-ior={glassIor.toFixed(2)}><input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask about revenue, orders, customers, or products…" maxLength={300} aria-label="Ask a question about your business" className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm outline-none placeholder:text-slate-400"/><button disabled={asking || !question.trim()} aria-label="Submit question" className="rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-bold text-white shadow-md shadow-teal-300/40 disabled:opacity-60">{asking ? '…' : 'Ask ↗'}</button>{(asking || answer) && <div aria-live="polite" className="basis-full rounded-xl border border-white/80 bg-white/75 px-3 py-3 text-sm text-slate-700">{asking ? 'Querying approved business metrics…' : answer?.answer}{answer?.definition && <small className="mt-1 block text-xs text-slate-400">{answer.definition}</small>}{answer?.sql && <details className="mt-2"><summary className="cursor-pointer text-xs font-semibold text-teal-700">View generated SQL</summary><pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 p-3 text-[10px] leading-4 text-slate-100">{answer.sql}</pre></details>}</div>}</form>
          </section>
        </div>}
        {activePage === 'analytics' && <div className="py-7"><AnalyticsPage currency={currency} /></div>}
        {activePage === 'transactions' && <div className="py-7"><TransactionsPage currency={currency} /></div>}
        {activePage === 'quality' && <div className="py-7"><DataQualityPage /></div>}
        {activePage === 'reports' && <div className="py-7"><ReportsPage currency={currency} /></div>}
        {activePage === 'assistant' && <div id="assistant-thread" className="py-7"><AssistantPage messages={conversation} asking={asking} onAsk={ask} mode={assistantMode} dataNotice={workspace?.assistantDataNotice || 'Data remains in your connected PostgreSQL database.'} /></div>}
        {activePage === 'backups' && <div className="py-7"><BackupOperationsPage /></div>}

        <footer className="flex flex-wrap justify-between gap-3 border-t border-slate-200/60 py-5 text-[10px] text-slate-400"><span>{workspace?.workspaceName || 'Northstar Analytics'} · {session.username || 'User'}</span><span className={backupProblem ? 'text-amber-700' : ''}>{backupProblem ? 'Backup needs attention · ' : ''}{backup}</span></footer>
      </main>
    </div>

    {paletteOpen && <div className="palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPaletteOpen(false); }}>
      <section ref={paletteRef} role="dialog" aria-modal="true" aria-labelledby="palette-title" className="command-palette" data-liquid-glass data-ior={glassIor.toFixed(2)} onKeyDown={(event) => {
        if (event.key === 'Tab') {
          const controls = paletteRef.current?.querySelectorAll('input,button,select,[tabindex]:not([tabindex="-1"])');
          if (!controls?.length) return;
          const first = controls[0]; const last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      }}>
        <div className="mb-4 flex items-start justify-between">
          <div><p className="text-[9px] font-bold tracking-[.18em] text-teal-600">NORTHSTAR COMMAND</p><h2 id="palette-title" className="mt-1.5 font-display text-lg font-bold">What would you like to explore?</h2></div>
          <button onClick={() => setPaletteOpen(false)} className="rounded-lg border px-2 py-1 text-[10px] text-slate-500">Esc</button>
        </div>
        <input ref={paletteInputRef} value={paletteSearch} onChange={(event) => { setPaletteSearch(event.target.value); setActivePrompt(0); }} onKeyDown={(event) => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setActivePrompt((index) => Math.min(index + 1, Math.max(filteredPrompts.length - 1, 0))); }
          if (event.key === 'ArrowUp') { event.preventDefault(); setActivePrompt((index) => Math.max(index - 1, 0)); }
          if (event.key === 'Enter' && filteredPrompts[activePrompt]) { event.preventDefault(); const action = filteredPrompts[activePrompt]; if (action.type === 'page') navigate(action.id); else void ask(action.prompt); }
        }} placeholder="Search a question or action…" aria-label="Search suggested questions" className="w-full rounded-xl border border-white/90 bg-white/50 px-3 py-3 text-xs outline-none focus:border-teal-300" />
        <div className="palette-questions mt-3 grid gap-1.5" role="listbox" aria-label="Suggested business questions and workspace pages">{filteredPrompts.map((item, index) => <button key={`${item.type}-${item.label}`} role="option" aria-selected={activePrompt === index} onMouseEnter={() => setActivePrompt(index)} onClick={() => { if (item.type === 'page') navigate(item.id); else void ask(item.prompt); }} className={`palette-action flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2 text-left text-teal-600 transition ${activePrompt === index ? 'border-teal-200 bg-white/65' : 'border-transparent bg-white/25'}`}><span>{item.icon}</span><span className="min-w-0 flex-1"><strong className="block text-[11px] font-semibold text-slate-700">{item.label}</strong><small className="text-[9px] text-slate-400">{item.detail}</small></span><kbd className="rounded bg-white/60 px-1.5 py-1 text-[9px] text-slate-500">{index + 1}</kbd></button>)}</div>
        <GlassIorControl value={glassIor} onChange={setGlassIor} />
        <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-white/80 pt-3 text-[9px] text-slate-500"><span>↑↓ Navigate</span><span>↵ Select</span><span>Esc Close</span><span className={`optics-status ml-auto ${optics === false ? 'text-amber-700' : 'text-emerald-700'}`}>{opticalLabel}</span></div>
      </section>
    </div>}
  </>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
