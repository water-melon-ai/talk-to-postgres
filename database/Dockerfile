FROM postgres:16-alpine

COPY 000_create_reader.sh /docker-entrypoint-initdb.d/000_create_reader.sh
COPY 001_demo_schema.sql /docker-entrypoint-initdb.d/001_demo_schema.sql
COPY 002_demo_readonly_grants.sql /docker-entrypoint-initdb.d/002_demo_readonly_grants.sql
RUN chmod 0555 /docker-entrypoint-initdb.d/000_create_reader.sh
