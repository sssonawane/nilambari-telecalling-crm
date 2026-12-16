-- Registration audit trail: separate application number and correction workflow.

CREATE SEQUENCE IF NOT EXISTS application_no_seq START 1;

ALTER TABLE users ADD COLUMN IF NOT EXISTS application_no text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS correction_note text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS correction_requested_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS correction_requested_by uuid REFERENCES users(id);

-- Backfill existing callers from their caller reference ID number.
UPDATE users
SET application_no = 'NIL-APP-' || lpad(substring(login_id from '[0-9]+$'), 4, '0')
WHERE role = 'CALLER' AND application_no IS NULL AND login_id ~ '[0-9]+$';

DO $$
DECLARE maxn bigint;
BEGIN
  SELECT COALESCE(MAX(substring(application_no from '[0-9]+$')::bigint), 0) INTO maxn
  FROM users WHERE application_no ~ '^NIL-APP-[0-9]+$';
  IF maxn > 0 THEN
    PERFORM setval('application_no_seq', maxn + 1, false);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS users_application_no_unique ON users(application_no) WHERE application_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_login_id_unique ON users(login_id) WHERE login_id IS NOT NULL;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('PENDING','ACTIVE','REJECTED','BLOCKED','SUSPENDED','CORRECTION_REQUIRED'));

CREATE TABLE IF NOT EXISTS correction_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS correction_tokens_user_idx ON correction_tokens(user_id);
