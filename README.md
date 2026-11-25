# Northstar BI Assistant

A single-tenant React, Tailwind, Express, and PostgreSQL analytics workspace. It includes an operational dashboard, live analytics studio, searchable order explorer, persistent saved reports, a data-quality monitor, encrypted backup operations, an explainable natural-language assistant, a controlled restore tool, and a WebGL refraction lab.

## Local development

Requirements: Node.js 20.19 or later (or 22.12+) and PostgreSQL.

1. Copy `.env.example` to `.env` and set the local PostgreSQL host, database, username, and password. Keep `.env` private; it is ignored by Git and Docker builds.
2. Create a dedicated database named `bi_assistant_demo` (or use the one already created), then run `database/001_demo_schema.sql` in pgAdmin or with `psql`. The script creates and seeds the demo tables, the completed-order revenue view, indexes, and correct identity sequence values.
3. Generate a 32-byte backup key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and put that value in `BACKUP_ENCRYPTION_KEY`.
4. Run `npm install` once and `npm run dev`. The dashboard and API run together; the Vite URL is printed in the terminal. The optical test page is `/refraction-lab.html`.

On startup the API checks the configured schema and required fields, connects to PostgreSQL, and starts the encrypted backup scheduler. The workspace refreshes database metrics every minute. The overview shows previous-calendar-month metrics and change against the month before it, a six- or twelve-month revenue trend, top and lowest-selling products, and recent transactions. Months with no orders are zeroes from PostgreSQL, not placeholder chart values.

The analytics studio and report builder query live data grouped by month, product, category, customer, or region. They support revenue, orders, customers, units sold, and average order value over bounded date ranges. Reports can be saved, renamed, reopened, updated, deleted, and exported as CSV. Saved report definitions are held in an atomic, versioned JSON store outside the read-only business database. The order explorer supports customer/order search, status and date filters, sorting, pagination, and filtered CSV exports (up to 5,000 orders per export). Exports are escaped and protected against spreadsheet formula injection.

The data-health page runs seven explicit integrity checks and shows the connected row counts and last order date. Its score is the percentage of those checks passing; it does not certify business rules that are not represented in the configured semantic model. The backup operations page shows recent encrypted snapshots and can create an on-demand recovery point using the same AES-256-GCM key and retention policy as the automatic scheduler. The restore workflow remains an explicit administrator command.

## Assistant behavior and data handling

The assistant compiles validated analytics plans into fixed, read-only SQL queries. The model never returns SQL and cannot name arbitrary tables or columns. It answers questions about completed revenue/orders, customers, units, average order value, product catalog prices, new customer records, and cancelled/refunded orders. “How much did we lose?” is explicitly interpreted as cancelled/refunded gross order value and is labeled as distinct from profit or accounting loss. Results can be grouped by month, product, category, customer, or region, with bounded date ranges and row limits. Unsupported questions name the missing data instead of guessing. The generated SQL and metric definition are visible with each supported answer. The assistant page keeps the recent conversation in the active browser session; it does not persist chat history to the database.

The signed-in workspace APIs include `GET /api/analytics/summary`, `GET /api/analytics/revenue/trend`, `GET /api/analytics/breakdown`, `GET /api/analytics/quality`, `GET /api/analytics/products/top`, `GET /api/analytics/products/underperforming`, `GET /api/orders`, `GET /api/orders/export.csv`, saved-report CRUD at `/api/reports`, backup status at `GET /api/backups/status`, and manual snapshot creation at `POST /api/backups/run`. Analytics and transaction results remain subject to the same configured semantic schema and database permissions.

Without an AI key, the app runs in **guided mode** and handles common phrasing locally. To enable the optional OpenAI Responses API planner, configure `OPENAI_API_KEY`, `OPENAI_MODEL`, and set `AI_DATA_PROCESSING_ACK=true` only after deciding that sending questions to OpenAI is acceptable. The model receives the user's question and a fixed metric description; database records and query results stay in PostgreSQL. The API key stays server-side. If the acknowledgement is absent, the planner remains disabled. See the [OpenAI Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses) for the JSON-schema response format used for the query plan.

This version expects one PostgreSQL schema with `customers`, `products`, `orders`, `order_items`, and `completed_order_revenue` fields matching `database/001_demo_schema.sql`. To connect a company database, create a dedicated semantic schema or views with that shape, set `BI_SCHEMA`, and grant only schema `USAGE` and `SELECT`. It does not infer or query arbitrary database schemas.

## Production configuration

Production mode always enables username/password authentication. It refuses to start without a valid scrypt password hash and a 32-byte-or-longer hex session secret. Generate the password hash with `npm run auth:hash` (the terminal masks input). Generate a session secret and backup encryption key independently with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Store `AUTH_USERNAME`, `AUTH_PASSWORD_HASH`, `SESSION_SECRET`, `BACKUP_ENCRYPTION_KEY`, database credentials, and any AI key in the deployment platform's secret manager. Do not reuse keys. The session cookie is HTTP-only, SameSite, and Secure in production. The API rate-limits sign-in and assistant requests. Production startup rejects superuser or write-capable PostgreSQL roles; use a dedicated read-only account. If a managed PostgreSQL service requires TLS, set `PGSSL=true` and, when necessary, `PGSSL_CA` to its CA certificate path.

## Docker Compose deployment

The Compose stack is a single-instance VPS deployment starter with a local demo Postgres service. It binds the app to `127.0.0.1` by default and expects HTTPS to be terminated by a reverse proxy. Keep the database port private.

1. Create `.env` from `.env.example` and set `PGPASSWORD`, a different `BI_APP_DB_PASSWORD`, the backup key, login username/hash, and session secret. For a real deployment, replace all example values with independent secrets.
2. Run `docker compose up --build -d`.
3. Check `docker compose ps` and `curl http://127.0.0.1:3000/health` from the host. Place the service behind a TLS reverse proxy before exposing it publicly.

Postgres initializes the demo schema and `northstar_reader` account only when its volume is first created. The app runs as an unprivileged container user, connects through the reader role, has a read-only filesystem, and stores backups and saved report definitions in dedicated persistent volumes. The `restore` service is a separate administrative tool profile; it is not part of normal app startup.

## Encrypted JSON backups and restore

The scheduler snapshots the configured semantic tables inside one repeatable-read, read-only transaction. It serializes table rows as versioned JSON, encrypts them with AES-256-GCM, and atomically writes `.json.enc` files. It takes an initial snapshot when needed, checks on the configured interval, and prunes older files to the retention count. Backups contain data rows for the supported tables; the schema must be installed before restoring. Retain the encryption key separately from the encrypted backup volume. Losing the key makes snapshots unrecoverable.

List backup status at `GET /api/backups/status` after signing in. To validate a snapshot without committing changes:

```powershell
npm run restore -- bi-assistant-<timestamp>.json.enc --dry-run
```

To overwrite the configured database, the restore command requires the exact target database name:

```powershell
npm run restore -- bi-assistant-<timestamp>.json.enc --confirm-overwrite=bi_assistant_demo
```

The restore checks the encrypted envelope, database and schema names, row shapes, identity sequences, and row counts inside a transaction. For a production app using a read-only URL, set a separate `RESTORE_DATABASE_URL` with administrative privileges only for the restore command. Back up the database before overwriting it.

For the Compose deployment, use the administrative restore container and the persistent backup volume:

```powershell
docker compose --profile tools run --rm restore bi-assistant-<timestamp>.json.enc --dry-run
docker compose --profile tools run --rm restore bi-assistant-<timestamp>.json.enc --confirm-overwrite=bi_assistant_demo
```

## Build and checks

```powershell
npm test
npm run build
```

GitHub Actions runs the tests, builds both Vite pages, and builds the app and Postgres Docker images. This is a single-tenant deployment: it has one configured admin account and an in-memory rate limiter, not multi-tenant user provisioning or a distributed rate-limit store.
