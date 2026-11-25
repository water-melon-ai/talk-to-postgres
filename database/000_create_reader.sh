#!/bin/sh
set -eu

: "${BI_APP_DB_PASSWORD:?BI_APP_DB_PASSWORD must be configured before initializing Postgres}"

psql --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv bi_app_password BI_APP_DB_PASSWORD
CREATE ROLE northstar_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'bi_app_password';
\unset bi_app_password
SQL
