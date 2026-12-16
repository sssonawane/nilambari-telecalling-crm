-- Row Level Security as a second protection layer on caller-owned tables.
-- The API sets app.user_id and app.role inside each request transaction.
-- The policies are effective when the application connects as a non-superuser
-- role without BYPASSRLS (see docs/DEPLOYMENT.md). Server-side checks are
-- always applied in the API as well.

ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE id_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Staff (OWNER, ADMIN) have full access.
CREATE POLICY leads_staff ON leads FOR ALL
  USING (current_setting('app.role', true) IN ('OWNER','ADMIN'))
  WITH CHECK (current_setting('app.role', true) IN ('OWNER','ADMIN'));
CREATE POLICY leads_caller ON leads FOR ALL
  USING (caller_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (caller_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY daily_reports_staff ON daily_reports FOR ALL
  USING (current_setting('app.role', true) IN ('OWNER','ADMIN'))
  WITH CHECK (current_setting('app.role', true) IN ('OWNER','ADMIN'));
CREATE POLICY daily_reports_caller ON daily_reports FOR ALL
  USING (caller_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (caller_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY id_reg_staff ON id_registrations FOR ALL
  USING (current_setting('app.role', true) IN ('OWNER','ADMIN'))
  WITH CHECK (current_setting('app.role', true) IN ('OWNER','ADMIN'));
CREATE POLICY id_reg_caller_select ON id_registrations FOR SELECT
  USING (caller_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY id_reg_caller_insert ON id_registrations FOR INSERT
  WITH CHECK (
    caller_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    AND status = 'SUBMITTED'
    AND verified_by IS NULL
    AND verified_at IS NULL
    AND official_id_reference IS NULL
  );

CREATE POLICY commissions_staff ON commissions FOR ALL
  USING (current_setting('app.role', true) IN ('OWNER','ADMIN'))
  WITH CHECK (current_setting('app.role', true) IN ('OWNER','ADMIN'));
CREATE POLICY commissions_caller_select ON commissions FOR SELECT
  USING (caller_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY payments_staff ON payments FOR ALL
  USING (current_setting('app.role', true) IN ('OWNER','ADMIN'))
  WITH CHECK (current_setting('app.role', true) IN ('OWNER','ADMIN'));
CREATE POLICY payments_caller_select ON payments FOR SELECT
  USING (caller_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY audit_staff_select ON audit_logs FOR SELECT
  USING (current_setting('app.role', true) IN ('OWNER','ADMIN'));
CREATE POLICY audit_caller_select ON audit_logs FOR SELECT
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

-- Audit rows can only be inserted.
CREATE POLICY audit_insert ON audit_logs FOR INSERT WITH CHECK (true);
