\getenv target_database POSTGRES_DB
SELECT format('GRANT CONNECT ON DATABASE %I TO northstar_reader', :'target_database') \gexec
\unset target_database
GRANT USAGE ON SCHEMA bi_demo TO northstar_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA bi_demo TO northstar_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA bi_demo GRANT SELECT ON TABLES TO northstar_reader;
