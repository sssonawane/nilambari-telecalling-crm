-- Run as PostgreSQL admin, for example:
-- sudo -u postgres psql -f deploy/scripts/setup-postgres.sql
--
-- Change both passwords before running.

CREATE ROLE nilambari_admin LOGIN PASSWORD 'change-this-admin-password'
  NOSUPERUSER CREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

CREATE DATABASE nilambari_crm OWNER nilambari_admin;

\c nilambari_crm

CREATE ROLE nilambari_app LOGIN PASSWORD 'change-this-app-password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

GRANT CONNECT ON DATABASE nilambari_crm TO nilambari_app;
GRANT USAGE ON SCHEMA public TO nilambari_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nilambari_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nilambari_app;

ALTER DEFAULT PRIVILEGES FOR ROLE nilambari_admin IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nilambari_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nilambari_admin IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO nilambari_app;

-- Do not grant CREATE on schema public to nilambari_app.
-- Keep nilambari_admin as owner of tables and schema.
