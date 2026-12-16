-- NILAMBARI TELECALLING CRM - initial schema
-- All timestamps are timestamptz. Business dates are stored as date in Asia/Kolkata.

CREATE SEQUENCE IF NOT EXISTS caller_code_seq START 1;
CREATE SEQUENCE IF NOT EXISTS receipt_no_seq START 1;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('OWNER','ADMIN','CALLER')),
  login_id text UNIQUE,
  full_name text NOT NULL,
  mobile text NOT NULL UNIQUE,
  whatsapp text,
  email text,
  district text,
  taluka text,
  village text,
  address text,
  preferred_language text NOT NULL DEFAULT 'mr' CHECK (preferred_language IN ('mr','en')),
  photo_path text,
  password_hash text,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACTIVE','REJECTED','BLOCKED','SUSPENDED')),
  mobile_verified boolean NOT NULL DEFAULT false,
  must_set_password boolean NOT NULL DEFAULT false,
  terms_accepted_at timestamptz,
  token_version integer NOT NULL DEFAULT 0,
  rejected_reason text,
  blocked_reason text,
  blocked_by uuid REFERENCES users(id),
  blocked_at timestamptz,
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_caller_login CHECK (role <> 'CALLER' OR login_id IS NOT NULL),
  CONSTRAINT users_staff_login CHECK (role = 'CALLER' OR login_id IS NOT NULL)
);
CREATE INDEX users_role_status_idx ON users(role, status);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  ip text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE otp_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile text NOT NULL,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('REGISTER','SET_PASSWORD')),
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_codes_lookup_idx ON otp_codes(mobile, purpose, created_at DESC);

CREATE TABLE password_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_tokens_user_idx ON password_tokens(user_id);

CREATE TABLE leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  caller_id uuid NOT NULL REFERENCES users(id),
  customer_name text NOT NULL,
  mobile text NOT NULL,
  mobile_normalized text NOT NULL,
  whatsapp text,
  district text,
  taluka text,
  business_name text,
  lead_source text,
  lead_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  status text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','CONTACTED','INTERESTED','FOLLOW-UP','NOT_INTERESTED','ID_PENDING','ID_SUCCESSFUL','REJECTED')),
  follow_up_date date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX leads_mobile_unique ON leads(mobile_normalized);
CREATE INDEX leads_caller_idx ON leads(caller_id, lead_date DESC);
CREATE INDEX leads_followup_idx ON leads(caller_id, follow_up_date);

CREATE TABLE daily_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  caller_id uuid NOT NULL REFERENCES users(id),
  report_date date NOT NULL,
  total_calls integer NOT NULL CHECK (total_calls >= 0),
  answered_calls integer NOT NULL CHECK (answered_calls >= 0),
  not_answered_calls integer NOT NULL CHECK (not_answered_calls >= 0),
  interested_customers integer NOT NULL DEFAULT 0 CHECK (interested_customers >= 0),
  follow_ups integer NOT NULL DEFAULT 0 CHECK (follow_ups >= 0),
  new_leads integer NOT NULL DEFAULT 0 CHECK (new_leads >= 0),
  remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (caller_id, report_date),
  CHECK (answered_calls <= total_calls),
  CHECK (answered_calls + not_answered_calls = total_calls)
);

CREATE TABLE id_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name text NOT NULL,
  caller_id uuid NOT NULL REFERENCES users(id),
  lead_id uuid REFERENCES leads(id),
  application_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  payment_status text NOT NULL DEFAULT 'PENDING' CHECK (payment_status IN ('PENDING','PAID')),
  id_amount numeric(10,2) NOT NULL DEFAULT 2100 CHECK (id_amount > 0),
  status text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','VERIFIED','REJECTED')),
  official_id_reference text,
  verified_by uuid REFERENCES users(id),
  verified_at timestamptz,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX id_reg_caller_idx ON id_registrations(caller_id, created_at DESC);
CREATE UNIQUE INDEX id_reg_lead_active_unique ON id_registrations(lead_id)
  WHERE lead_id IS NOT NULL AND status <> 'REJECTED';

CREATE TABLE commissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  caller_id uuid NOT NULL REFERENCES users(id),
  id_registration_id uuid NOT NULL UNIQUE REFERENCES id_registrations(id),
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX commissions_caller_idx ON commissions(caller_id);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no text NOT NULL UNIQUE,
  caller_id uuid NOT NULL REFERENCES users(id),
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  payment_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  method text NOT NULL CHECK (method IN ('UPI','BANK_TRANSFER')),
  utr_reference text,
  remarks text,
  recorded_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_caller_idx ON payments(caller_id, payment_date DESC);
CREATE UNIQUE INDEX payments_utr_unique ON payments(lower(utr_reference))
  WHERE utr_reference IS NOT NULL AND utr_reference <> '';

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL,
  entity_type text,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs(created_at DESC);
CREATE INDEX audit_logs_user_idx ON audit_logs(user_id, created_at DESC);
CREATE INDEX audit_logs_entity_idx ON audit_logs(entity_type, entity_id);

-- Audit rows are append-only.
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();

CREATE TABLE admin_notifications (
  id bigserial PRIMARY KEY,
  type text NOT NULL,
  message text NOT NULL,
  entity_type text,
  entity_id text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_settings(key, value) VALUES
  ('id_price', '2100'::jsonb),
  ('commission_caller', '500'::jsonb),
  ('allocation_admin', '400'::jsonb),
  ('allocation_team', '1200'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE message_queue (
  id bigserial PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('SMS','WHATSAPP')),
  mobile text NOT NULL,
  body text NOT NULL,
  category text,
  status text NOT NULL CHECK (status IN ('SENT','QUEUED','FAILED')),
  provider text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_queue_created_idx ON message_queue(created_at DESC);

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER leads_touch BEFORE UPDATE ON leads FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER daily_reports_touch BEFORE UPDATE ON daily_reports FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
