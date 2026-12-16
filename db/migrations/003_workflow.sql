-- Business workflow change:
-- Caller = lead generation only. Admin = KYC and ID processing.
-- Adds KYC status, ID status, KYC document storage, and database guards that
-- stop callers from changing admin-controlled records.

-- 1. Leads: new status list + KYC / ID workflow columns ----------------------
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_status_check;

UPDATE leads
SET status = CASE status
  WHEN 'NEW' THEN 'NEW_LEAD'
  WHEN 'FOLLOW-UP' THEN 'FOLLOW_UP'
  WHEN 'ID_PENDING' THEN 'HANDED_TO_ADMIN'
  WHEN 'REJECTED' THEN 'NOT_INTERESTED'
  ELSE status
END
WHERE status IN ('NEW', 'FOLLOW-UP', 'ID_PENDING', 'REJECTED');

ALTER TABLE leads ADD CONSTRAINT leads_status_check CHECK (status IN (
  'NEW_LEAD','CONTACTED','INTERESTED','FOLLOW_UP','HANDED_TO_ADMIN',
  'KYC_IN_PROGRESS','KYC_COMPLETED','ID_APPLICATION_SUBMITTED',
  'ID_SUCCESSFUL','ID_REJECTED','NOT_INTERESTED'
));

ALTER TABLE leads ADD COLUMN IF NOT EXISTS kyc_status text NOT NULL DEFAULT 'NOT_STARTED';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS kyc_remarks text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS kyc_updated_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS kyc_verified_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS id_status text NOT NULL DEFAULT 'NOT_APPLIED';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS id_application_reference text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS id_applied_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS id_verified_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS id_rejection_reason text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES users(id);

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_kyc_status_check;
ALTER TABLE leads ADD CONSTRAINT leads_kyc_status_check CHECK (kyc_status IN (
  'NOT_STARTED','DOCUMENTS_PENDING','KYC_IN_PROGRESS','KYC_SUBMITTED','KYC_VERIFIED','KYC_REJECTED'
));
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_id_status_check;
ALTER TABLE leads ADD CONSTRAINT leads_id_status_check CHECK (id_status IN (
  'NOT_APPLIED','APPLICATION_SUBMITTED','ID_PENDING','ID_SUCCESSFUL','ID_REJECTED'
));
CREATE INDEX IF NOT EXISTS leads_workflow_idx ON leads(kyc_status, id_status);
CREATE INDEX IF NOT EXISTS leads_assigned_idx ON leads(assigned_to);

-- 2. Sync workflow fields for existing ID records -----------------------------
UPDATE leads l
SET kyc_status = 'KYC_VERIFIED',
    kyc_verified_at = COALESCE(l.kyc_verified_at, ir.verified_at),
    kyc_updated_at = COALESCE(l.kyc_updated_at, ir.verified_at),
    id_status = 'ID_SUCCESSFUL',
    id_application_reference = COALESCE(ir.official_id_reference, l.id_application_reference),
    id_applied_at = COALESCE(l.id_applied_at, ir.application_date::timestamptz),
    id_verified_at = ir.verified_at,
    status = 'ID_SUCCESSFUL'
FROM id_registrations ir
WHERE ir.lead_id = l.id AND ir.status = 'VERIFIED';

UPDATE leads l
SET kyc_status = CASE WHEN l.kyc_status = 'NOT_STARTED' THEN 'KYC_IN_PROGRESS' ELSE l.kyc_status END,
    kyc_updated_at = COALESCE(l.kyc_updated_at, now()),
    id_status = 'APPLICATION_SUBMITTED',
    id_application_reference = COALESCE(ir.official_id_reference, l.id_application_reference),
    id_applied_at = COALESCE(l.id_applied_at, ir.application_date::timestamptz),
    status = 'ID_APPLICATION_SUBMITTED'
FROM id_registrations ir
WHERE ir.lead_id = l.id AND ir.status = 'SUBMITTED' AND l.status <> 'ID_SUCCESSFUL';

UPDATE leads l
SET id_status = 'ID_REJECTED',
    status = 'ID_REJECTED',
    id_rejection_reason = ir.rejection_reason
FROM id_registrations ir
WHERE ir.lead_id = l.id AND ir.status = 'REJECTED'
  AND l.status NOT IN ('ID_SUCCESSFUL');

-- Any lead marked handed to admin before this migration is in KYC processing.
UPDATE leads SET kyc_status = 'KYC_IN_PROGRESS', status = 'KYC_IN_PROGRESS', kyc_updated_at = now()
WHERE status = 'HANDED_TO_ADMIN' AND kyc_status = 'NOT_STARTED';

-- 3. KYC documents (admin only) ------------------------------------------------
CREATE TABLE IF NOT EXISTS kyc_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES users(id),
  doc_type text NOT NULL CHECK (doc_type IN ('CONSENT_FORM','BUSINESS_PROOF','ID_PROOF','ADDRESS_PROOF','PHOTO','OTHER')),
  original_name text NOT NULL,
  stored_name text NOT NULL UNIQUE,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kyc_documents_lead_idx ON kyc_documents(lead_id, created_at DESC);

ALTER TABLE kyc_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS kyc_documents_staff ON kyc_documents;
CREATE POLICY kyc_documents_staff ON kyc_documents FOR ALL
  USING (current_setting('app.role', true) IN ('OWNER','ADMIN'))
  WITH CHECK (current_setting('app.role', true) IN ('OWNER','ADMIN'));

-- Callers can read their own ID applications, but can never create or change them.
DROP POLICY IF EXISTS id_reg_caller_insert ON id_registrations;

-- 4. Database guards (second layer; API checks run first) ---------------------
CREATE OR REPLACE FUNCTION leads_caller_guard() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.role', true) = 'CALLER' THEN
    IF NEW.caller_id IS DISTINCT FROM OLD.caller_id
       OR NEW.kyc_status IS DISTINCT FROM OLD.kyc_status
       OR NEW.kyc_remarks IS DISTINCT FROM OLD.kyc_remarks
       OR NEW.kyc_updated_at IS DISTINCT FROM OLD.kyc_updated_at
       OR NEW.kyc_verified_at IS DISTINCT FROM OLD.kyc_verified_at
       OR NEW.id_status IS DISTINCT FROM OLD.id_status
       OR NEW.id_application_reference IS DISTINCT FROM OLD.id_application_reference
       OR NEW.id_applied_at IS DISTINCT FROM OLD.id_applied_at
       OR NEW.id_verified_at IS DISTINCT FROM OLD.id_verified_at
       OR NEW.id_rejection_reason IS DISTINCT FROM OLD.id_rejection_reason
       OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
       OR NEW.status IN ('KYC_IN_PROGRESS','KYC_COMPLETED','ID_APPLICATION_SUBMITTED','ID_SUCCESSFUL','ID_REJECTED')
       OR OLD.status IN ('HANDED_TO_ADMIN','KYC_IN_PROGRESS','KYC_COMPLETED','ID_APPLICATION_SUBMITTED','ID_SUCCESSFUL','ID_REJECTED')
    THEN
      RAISE EXCEPTION 'Callers cannot change admin-controlled lead records' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS leads_caller_guard_trg ON leads;
CREATE TRIGGER leads_caller_guard_trg BEFORE UPDATE ON leads
  FOR EACH ROW EXECUTE FUNCTION leads_caller_guard();

CREATE OR REPLACE FUNCTION caller_admin_only_guard() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.role', true) = 'CALLER' THEN
    RAISE EXCEPTION 'Callers cannot change admin-controlled records' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS id_reg_caller_guard_trg ON id_registrations;
CREATE TRIGGER id_reg_caller_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON id_registrations
  FOR EACH ROW EXECUTE FUNCTION caller_admin_only_guard();

DROP TRIGGER IF EXISTS commissions_caller_guard_trg ON commissions;
CREATE TRIGGER commissions_caller_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON commissions
  FOR EACH ROW EXECUTE FUNCTION caller_admin_only_guard();

DROP TRIGGER IF EXISTS payments_caller_guard_trg ON payments;
CREATE TRIGGER payments_caller_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION caller_admin_only_guard();

DROP TRIGGER IF EXISTS kyc_documents_caller_guard_trg ON kyc_documents;
CREATE TRIGGER kyc_documents_caller_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON kyc_documents
  FOR EACH ROW EXECUTE FUNCTION caller_admin_only_guard();
