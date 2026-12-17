-- Optional OTP / manual mobile verification for caller registrations.
-- Existing rows are not changed; mobile_verification_status stays NULL until set.
ALTER TABLE users ADD COLUMN IF NOT EXISTS mobile_verification_status text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mobile_verified_by uuid REFERENCES users(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS mobile_verified_at timestamptz;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_mobile_verification_status_check;
ALTER TABLE users ADD CONSTRAINT users_mobile_verification_status_check
  CHECK (mobile_verification_status IS NULL OR mobile_verification_status IN ('PENDING_OTP','PENDING_MANUAL_VERIFICATION','VERIFIED'));

CREATE INDEX IF NOT EXISTS users_mobile_verification_status_idx ON users(mobile_verification_status);
