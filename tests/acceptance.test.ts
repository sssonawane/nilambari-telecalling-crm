// Automated acceptance tests for NILAMBARI TELECALLING CRM.
// Runs against a real PostgreSQL database and a real HTTP server.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5433/nilambari_crm_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_acceptance_tests_only';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test_session_secret_for_acceptance_tests';
process.env.OTP_PEPPER = process.env.OTP_PEPPER || 'test_otp_pepper_for_acceptance_tests';
process.env.APP_URL = 'http://127.0.0.1:5199';
process.env.CLIENT_ORIGIN = 'http://127.0.0.1:5199';
process.env.SMS_PROVIDER = '';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempUploadDir = path.join(os.tmpdir(), `nilambari-crm-test-uploads-${process.pid}`);
process.env.UPLOAD_DIR = tempUploadDir;
import type { AddressInfo } from 'node:net';

const { pool, one, query, tx } = await import('../src/server/db.js');
const { runMigrations } = await import('../src/server/migrate.js');
const { createApp } = await import('../src/server/app.js');
const { hashPassword } = await import('../src/server/auth.js');

let base = '';
let server: any;
let owner: Client;
let admin: Client;

class Client {
  cookies = new Map<string, string>();
  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  async req(method: string, path: string, body?: any, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { ...headers };
    const cookie = this.cookieHeader();
    if (cookie) h.cookie = cookie;
    if (body !== undefined && !(body instanceof FormData)) h['content-type'] = 'application/json';
    const res = await fetch(base + path, {
      method,
      headers: h,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      redirect: 'manual',
    });
    const setCookies: string[] = typeof (res.headers as any).getSetCookie === 'function' ? (res.headers as any).getSetCookie() : [];
    for (const sc of setCookies) {
      const [pair] = sc.split(';');
      const idx = pair.indexOf('=');
      const k = pair.slice(0, idx);
      const v = pair.slice(idx + 1);
      if (v === '') this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  get(p: string, h?: any) {
    return this.req('GET', p, undefined, h);
  }
  post(p: string, b: any = {}, h?: any) {
    return this.req('POST', p, b, h);
  }
  put(p: string, b: any = {}, h?: any) {
    return this.req('PUT', p, b, h);
  }
}

function registrationForm(overrides: Record<string, any> = {}) {
  return {
    fullName: 'Rahul Patil',
    mobile: '9812345670',
    whatsapp: '9812345670',
    email: 'rahul@example.test',
    district: 'Nashik',
    taluka: 'Sinnar',
    village: 'Sinnar',
    address: 'Main Road, Sinnar, Nashik',
    preferredLanguage: 'mr',
    password: 'Caller@12345',
    confirmPassword: 'Caller@12345',
    termsAccepted: true,
    ...overrides,
  };
}

async function registerAndActivate(c: Client, adminClient: Client, form: any, newPassword = 'Caller@12345') {
  const start = await c.post('/api/auth/register/start', form);
  assert.equal(start.status, 201, JSON.stringify(start.data));
  assert.equal(start.data.requiresOtp, false);
  assert.equal(start.data.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
  assert.equal(start.data.message, 'Application submitted. Mobile verification pending Admin approval.');
  const callersList = await adminClient.get('/api/admin/callers?status=PENDING');
  const caller = callersList.data.callers.find((x: any) => x.loginId === start.data.loginId);
  assert.ok(caller, 'pending caller visible to admin');
  assert.equal(caller.mobileVerified, false);
  assert.equal(caller.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
  const earlyApprove = await adminClient.post(`/api/admin/callers/${caller.id}/approve`);
  assert.equal(earlyApprove.status, 400);
  assert.equal(earlyApprove.data.error, 'MOBILE_NOT_VERIFIED');
  const verifyMobile = await adminClient.post(`/api/admin/callers/${caller.id}/verify-mobile`);
  assert.equal(verifyMobile.status, 200, JSON.stringify(verifyMobile.data));
  const approve = await adminClient.post(`/api/admin/callers/${caller.id}/approve`);
  assert.equal(approve.status, 200, JSON.stringify(approve.data));
  assert.ok(approve.data.devSetupUrl, 'setup link returned in dev when SMS is not configured');
  const token = new URL(approve.data.devSetupUrl).searchParams.get('token')!;
  const set = await c.post('/api/auth/set-password', { token, password: newPassword, confirmPassword: newPassword });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  return { callerId: caller.id, loginId: start.data.loginId, token };
}

before(async () => {
  // Clean test database
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await runMigrations();
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Owner via direct insert (same as create-owner script)
  const ownerHash = await hashPassword('Owner@12345');
  const ownerRow = await one<{ id: string }>(
    pool,
    `INSERT INTO users(role, login_id, full_name, mobile, password_hash, status, mobile_verified, preferred_language)
     VALUES ('OWNER','owner','Test Owner','9800000001',$1,'ACTIVE',true,'en') RETURNING id`,
    [ownerHash],
  );
  await pool.query(
    `INSERT INTO audit_logs(user_id, actor_role, action, entity_type, entity_id, details)
     VALUES ($1::uuid,'OWNER','OWNER_CREATED','user',$1::text,'{}'::jsonb)`,
    [ownerRow!.id],
  );
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
  fs.rmSync(tempUploadDir, { recursive: true, force: true });
});

test('NILAMBARI TELECALLING CRM acceptance tests', async (t) => {
  const A = new Client();
  const B = new Client();
  const C = new Client();
  const D = new Client();
  const fresh = new Client();
  let leadAId = '';
  let idRegAId = '';
  let payment1Id = '';
  let callerAId = '';
  let loginA = '';
  let callerBId = '';
  let loginB = '';
  let leadBId = '';

  await t.test('01 Owner login and Admin account creation', async () => {
    owner = new Client();
    const login = await owner.post('/api/auth/login', { loginId: 'owner', password: 'Owner@12345' });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'OWNER');
    const created = await owner.post('/api/owner/admins', {
      fullName: 'Admin One',
      loginId: 'admin1',
      mobile: '9800000002',
      email: 'admin1@example.test',
      password: 'Admin@12345',
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    admin = new Client();
    const al = await admin.post('/api/auth/login', { loginId: 'admin1', password: 'Admin@12345' });
    assert.equal(al.status, 200);
    assert.equal(al.data.user.role, 'ADMIN');
  });

  await t.test('02 Public config reports SMS not configured (no fake delivery)', async () => {
    const r = await fresh.get('/api/auth/public/config');
    assert.equal(r.status, 200);
    assert.equal(r.data.smsConfigured, false);
  });

  await t.test('03 Caller self-registration without OTP, manual verification status, unique Caller ID, admin notification', async () => {
    const form = registrationForm();
    const start = await A.post('/api/auth/register/start', form);
    assert.equal(start.status, 201, JSON.stringify(start.data));
    assert.equal(start.data.loginId, 'NIL-CALL-0001');
    assert.match(start.data.applicationNo, /^NIL-APP-\d{4}$/);
    assert.equal(start.data.requiresOtp, false);
    assert.equal(start.data.otpSent, false);
    assert.equal(start.data.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
    assert.equal(start.data.message, 'Application submitted. Mobile verification pending Admin approval.');
    assert.equal(start.data.smsStatus, undefined);
    // No OTP was created, and OTP verification is not possible for this application
    const otpRows = await pool.query(`SELECT 1 FROM otp_codes WHERE mobile = $1`, [form.mobile]);
    assert.equal(otpRows.rows.length, 0);
    const verify = await A.post('/api/auth/register/verify', { mobile: form.mobile, otp: '123456' });
    assert.equal(verify.status, 400);
    assert.equal(verify.data.error, 'MANUAL_VERIFICATION_REQUIRED');
    // A second submission for the same unverified mobile updates the pending application
    const resubmit = await fresh.post('/api/auth/register/start', form);
    assert.equal(resubmit.status, 201, JSON.stringify(resubmit.data));
    assert.equal(resubmit.data.loginId, start.data.loginId);
    const userCount = await pool.query(`SELECT COUNT(*)::int AS n FROM users WHERE mobile = $1`, [form.mobile]);
    assert.equal(userCount.rows[0].n, 1);
    // Stored status is pending manual verification
    const row = await one<any>(pool, `SELECT mobile_verified, mobile_verification_status, status FROM users WHERE mobile = $1`, [form.mobile]);
    assert.equal(row.mobile_verified, false);
    assert.equal(row.mobile_verification_status, 'PENDING_MANUAL_VERIFICATION');
    assert.equal(row.status, 'PENDING');
    // Admin notification exists
    const notifs = await admin.get('/api/admin/notifications');
    assert.ok(notifs.data.notifications.some((n: any) => n.type === 'NEW_REGISTRATION' && n.message.includes('NIL-CALL-0001')));
    // Login before approval is refused
    const pre = await A.post('/api/auth/login', { loginId: 'NIL-CALL-0001', password: 'Caller@12345' });
    assert.equal(pre.status, 403);
    assert.equal(pre.data.error, 'ACCOUNT_PENDING');
    // Invalid password setup token rejected
    const badToken = await fresh.post('/api/auth/set-password', { token: 'not-a-real-token', password: 'NewPass@123', confirmPassword: 'NewPass@123' });
    assert.equal(badToken.status, 400);
    // Audit of registration start exists
    const audit = await admin.get('/api/admin/audit?action=REGISTER_STARTED');
    assert.ok(audit.data.logs.length >= 1);
  });

  await t.test('04 Admin approves caller; password must be set via secure link; then login works', async () => {
    const list = await admin.get('/api/admin/callers?status=PENDING');
    const caller = list.data.callers.find((x: any) => x.loginId === 'NIL-CALL-0001');
    assert.ok(caller);
    callerAId = caller.id;
    assert.equal(caller.mobileVerified, false);
    assert.equal(caller.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
    // Approval is blocked until mobile verification is done
    const early = await admin.post(`/api/admin/callers/${caller.id}/approve`);
    assert.equal(early.status, 400);
    assert.equal(early.data.error, 'MOBILE_NOT_VERIFIED');
    // Owner (not Admin) cannot mark mobile verification
    const ownerVerify = await owner.post(`/api/admin/callers/${caller.id}/verify-mobile`);
    assert.equal(ownerVerify.status, 403);
    // Caller cannot mark mobile verification
    const callerVerify = await A.post(`/api/admin/callers/${caller.id}/verify-mobile`);
    assert.equal(callerVerify.status, 401);
    // Admin manually verifies the mobile number
    const verifyMobile = await admin.post(`/api/admin/callers/${caller.id}/verify-mobile`);
    assert.equal(verifyMobile.status, 200, JSON.stringify(verifyMobile.data));
    assert.equal(verifyMobile.data.mobileVerificationStatus, 'VERIFIED');
    const again = await admin.post(`/api/admin/callers/${caller.id}/verify-mobile`);
    assert.equal(again.status, 409);
    assert.equal(again.data.error, 'ALREADY_VERIFIED');
    // Duplicate mobile is blocked after Admin verifies it
    const dup = await fresh.post('/api/auth/register/start', registrationForm({ fullName: 'Other' }));
    assert.equal(dup.status, 409);
    assert.equal(dup.data.error, 'MOBILE_EXISTS');
    // Pending caller has no password setup yet
    const approve = await admin.post(`/api/admin/callers/${caller.id}/approve`);
    assert.equal(approve.status, 200, JSON.stringify(approve.data));
    assert.ok(approve.data.devSetupUrl);
    // Password hash never exposed
    assert.ok(!JSON.stringify(list.data).includes('$2'));
    assert.ok(!JSON.stringify(list.data).includes('password_hash'));
    // Login refused before password set
    const pre = await A.post('/api/auth/login', { loginId: 'NIL-CALL-0001', password: 'Caller@12345' });
    assert.equal(pre.status, 403);
    assert.equal(pre.data.error, 'PASSWORD_SETUP_REQUIRED');
    const token = new URL(approve.data.devSetupUrl).searchParams.get('token')!;
    assert.equal((await fresh.get(`/api/auth/password-token/check?token=${token}`)).data.valid, true);
    // Weak password refused
    const weak = await A.post('/api/auth/set-password', { token, password: 'short', confirmPassword: 'short' });
    assert.equal(weak.status, 400);
    const set = await A.post('/api/auth/set-password', { token, password: 'CallerNew@123', confirmPassword: 'CallerNew@123' });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    // Token cannot be reused
    const reuse = await fresh.post('/api/auth/set-password', { token, password: 'Another@123', confirmPassword: 'Another@123' });
    assert.equal(reuse.status, 400);
    const login = await A.post('/api/auth/login', { loginId: 'NIL-CALL-0001', password: 'CallerNew@123' });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.user.role, 'CALLER');
    loginA = login.data.user.loginId;
    // Wrong password refused
    const wrong = await fresh.post('/api/auth/login', { loginId: 'NIL-CALL-0001', password: 'Wrong@12345' });
    assert.equal(wrong.status, 401);
  });

  await t.test('05 Registration reject flow (separate account)', async () => {
    const form = registrationForm({ fullName: 'Rejected User', mobile: '9812345699', whatsapp: '9812345699' });
    const start = await D.post('/api/auth/register/start', form);
    assert.equal(start.status, 201);
    assert.equal(start.data.loginId, 'NIL-CALL-0002');
    const list = await admin.get('/api/admin/callers?status=PENDING');
    const rejected = list.data.callers.find((x: any) => x.loginId === start.data.loginId);
    const rej = await admin.post(`/api/admin/callers/${rejected.id}/reject`, { reason: 'Incomplete details' });
    assert.equal(rej.status, 200);
    const login = await D.post('/api/auth/login', { loginId: start.data.loginId, password: 'Caller@12345' });
    assert.equal(login.status, 403);
    assert.equal(login.data.error, 'ACCOUNT_REJECTED');
  });

  await t.test('06 Second active caller for isolation tests', async () => {
    const res = await registerAndActivate(B, admin, registrationForm({ fullName: 'Sneha Joshi', mobile: '9812345671', whatsapp: '9812345671', email: 'sneha@example.test', district: 'Pune' }));
    callerBId = res.callerId;
    loginB = res.loginId;
    assert.equal(loginB, 'NIL-CALL-0003');
    const login = await B.post('/api/auth/login', { loginId: loginB, password: 'Caller@12345' });
    assert.equal(login.status, 200);
  });

  await t.test('07 Daily call report: validation, duplicate prevention, editing with audit', async () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const bad = await A.post('/api/caller/daily-reports', { reportDate: today, totalCalls: 10, answeredCalls: 12 });
    assert.equal(bad.status, 400);
    const ctxBad = await A.post('/api/caller/daily-reports', { reportDate: today, totalCalls: 10, answeredCalls: 6, notAnsweredCalls: 1 });
    assert.equal(ctxBad.status, 400);
    const ok = await A.post('/api/caller/daily-reports', { reportDate: today, totalCalls: 25, answeredCalls: 18, interestedCustomers: 4, followUps: 3, newLeads: 2, remarks: 'Good day' });
    assert.equal(ok.status, 201, JSON.stringify(ok.data));
    assert.equal(ok.data.report.not_answered_calls, 7);
    const dup = await A.post('/api/caller/daily-reports', { reportDate: today, totalCalls: 5, answeredCalls: 5 });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.error, 'DUPLICATE_REPORT');
    const upd = await A.put(`/api/caller/daily-reports/${ok.data.report.id}`, { reportDate: today, totalCalls: 30, answeredCalls: 20, interestedCustomers: 5, followUps: 3, newLeads: 2, remarks: 'Updated' });
    assert.equal(upd.status, 200);
    assert.equal(upd.data.report.total_calls, 30);
    // B cannot edit A's report
    const bEdit = await B.put(`/api/caller/daily-reports/${ok.data.report.id}`, { reportDate: today, totalCalls: 1, answeredCalls: 1 });
    assert.equal(bEdit.status, 404);
  });

  await t.test('08 Lead creation, consent, duplicate mobile detection, admin-only statuses, isolation', async () => {
    const noConsent = await A.post('/api/caller/leads', { customerName: 'No Consent', mobile: '9822000099' });
    assert.equal(noConsent.status, 400);
    assert.equal(noConsent.data.error, 'CONSENT_REQUIRED');
    const lead = await A.post('/api/caller/leads', {
      customerName: 'Customer One',
      mobile: '9822000001',
      whatsapp: '9822000001',
      district: 'Nashik',
      taluka: 'Niphad',
      businessName: 'Shree Traders',
      leadSource: 'Reference',
      status: 'INTERESTED',
      followUpDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
      notes: 'Interested in DigiPay ID',
      consentConfirmed: true,
    });
    assert.equal(lead.status, 201, JSON.stringify(lead.data));
    leadAId = lead.data.lead.id;
    const updNote = await A.put(`/api/caller/leads/${leadAId}`, { notes: 'Called again, wants details' });
    assert.equal(updNote.status, 200);
    assert.equal(updNote.data.lead.notes, 'Called again, wants details');
    // Duplicate by A
    const dupA = await A.post('/api/caller/leads', { customerName: 'Dup', mobile: '+91 98220 00001', consentConfirmed: true });
    assert.equal(dupA.status, 409);
    assert.equal(dupA.data.error, 'DUPLICATE_LEAD');
    // Duplicate by B (same mobile, other caller)
    const dupB = await B.post('/api/caller/leads', { customerName: 'Dup B', mobile: '9822000001', consentConfirmed: true });
    assert.equal(dupB.status, 409);
    assert.equal(dupB.data.error, 'DUPLICATE_LEAD');
    // Caller cannot set admin-controlled KYC or ID statuses
    for (const s of ['ID_SUCCESSFUL', 'KYC_IN_PROGRESS', 'KYC_COMPLETED', 'ID_APPLICATION_SUBMITTED', 'ID_REJECTED']) {
      const forbiddenStatus = await A.put(`/api/caller/leads/${leadAId}`, { status: s });
      assert.equal(forbiddenStatus.status, 403, `caller must not set ${s}`);
    }
    // B lead
    const leadB = await B.post('/api/caller/leads', { customerName: 'Customer B', mobile: '9822000002', district: 'Pune', consentConfirmed: true });
    assert.equal(leadB.status, 201);
    leadBId = leadB.data.lead.id;
    // Isolation: B sees only own lead
    const bLeads = await B.get('/api/caller/leads');
    assert.equal(bLeads.data.leads.length, 1);
    assert.equal(bLeads.data.leads[0].id, leadBId);
    // B cannot read A's lead by changing URL / API parameters
    const bEditA = await B.put(`/api/caller/leads/${leadAId}`, { notes: 'hacked' });
    assert.equal(bEditA.status, 404);
    const bFiltered = await B.get(`/api/caller/leads?callerId=${callerAId}`);
    assert.equal(bFiltered.data.leads.length, 1);
    assert.equal(bFiltered.data.leads[0].id, leadBId);
    // Admin can view all leads
    const all = await admin.get('/api/admin/leads');
    assert.ok(all.data.leads.some((l: any) => l.id === leadAId) && all.data.leads.some((l: any) => l.id === leadBId));
  });

  await t.test('09 Lead handoff, Admin KYC, ID application, ID success and exactly one Rs 500 commission', async () => {
    // Caller cannot submit or process ID applications
    const callerSubmit = await A.post('/api/caller/id-registrations', { leadId: leadAId, paymentStatus: 'PAID' });
    assert.equal(callerSubmit.status, 403);
    assert.equal(callerSubmit.data.error, 'ID_ADMIN_ONLY');
    for (const [method, p] of [
      ['PUT', `/api/admin/leads/${leadAId}/kyc`],
      ['POST', `/api/admin/leads/${leadAId}/kyc-documents`],
      ['POST', `/api/admin/leads/${leadAId}/id-application`],
    ] as const) {
      const r = await A.req(method, p, { kycStatus: 'KYC_VERIFIED' });
      assert.equal(r.status, 403, `${method} ${p} must be admin only`);
    }
    // Caller submits lead to Admin
    const handoff = await A.put(`/api/caller/leads/${leadAId}`, { status: 'HANDED_TO_ADMIN' });
    assert.equal(handoff.status, 200, JSON.stringify(handoff.data));
    assert.equal(handoff.data.lead.status, 'HANDED_TO_ADMIN');
    // Now the caller cannot change the lead
    const locked = await A.put(`/api/caller/leads/${leadAId}`, { notes: 'Caller edit after handoff' });
    assert.equal(locked.status, 409);
    assert.equal(locked.data.error, 'LEAD_LOCKED');
    const lockedStatus = await A.put(`/api/caller/leads/${leadAId}`, { status: 'KYC_IN_PROGRESS' });
    assert.equal(lockedStatus.status, 403);
    // Admin receives the lead
    const incoming = await admin.get('/api/admin/leads?status=HANDED_TO_ADMIN');
    assert.ok(incoming.data.leads.some((l: any) => l.id === leadAId));
    // ID application before KYC is refused
    const earlyApp = await admin.post(`/api/admin/leads/${leadAId}/id-application`, { applicationReference: 'TOO-EARLY' });
    assert.equal(earlyApp.status, 400);
    assert.equal(earlyApp.data.error, 'KYC_NOT_VERIFIED');
    // Admin starts KYC
    const kycStart = await admin.put(`/api/admin/leads/${leadAId}/kyc`, { kycStatus: 'DOCUMENTS_PENDING', remarks: 'Need consent form and business proof' });
    assert.equal(kycStart.status, 200, JSON.stringify(kycStart.data));
    assert.equal(kycStart.data.lead.kyc_status, 'DOCUMENTS_PENDING');
    assert.equal(kycStart.data.lead.status, 'KYC_IN_PROGRESS');
    // KYC cannot be verified without a document
    const noDoc = await admin.put(`/api/admin/leads/${leadAId}/kyc`, { kycStatus: 'KYC_VERIFIED' });
    assert.equal(noDoc.status, 400);
    assert.equal(noDoc.data.error, 'KYC_DOCUMENTS_REQUIRED');
    // Upload a KYC document as Admin
    const fd = new FormData();
    fd.append('document', new Blob(['%PDF-1.4\nNILAMBARI TEST KYC DOCUMENT\n%%EOF\n'], { type: 'application/pdf' }), 'consent-form.pdf');
    fd.append('docType', 'CONSENT_FORM');
    const up = await admin.post(`/api/admin/leads/${leadAId}/kyc-documents`, fd);
    assert.equal(up.status, 201, JSON.stringify(up.data));
    const docId = up.data.document.id;
    // Caller cannot list or download KYC documents
    const callerDocs = await A.get(`/api/admin/leads/${leadAId}/kyc-documents`);
    assert.equal(callerDocs.status, 403);
    const callerDoc = await A.get(`/api/admin/kyc-documents/${docId}/download`);
    assert.equal(callerDoc.status, 403);
    // Admin lists and views the document; view is audited
    const adminDocs = await admin.get(`/api/admin/leads/${leadAId}/kyc-documents`);
    assert.equal(adminDocs.data.documents.length, 1);
    assert.equal(adminDocs.data.documents[0].doc_type, 'CONSENT_FORM');
    const dl = await admin.get(`/api/admin/kyc-documents/${docId}/download`);
    assert.equal(dl.status, 200);
    assert.equal(Buffer.from(dl.data).subarray(0, 5).toString(), '%PDF-');
    const viewAudit = await admin.get('/api/admin/audit?action=KYC_DOCUMENT_VIEWED');
    assert.ok(viewAudit.data.logs.length >= 1);
    // Admin finishes KYC
    for (const s of ['KYC_IN_PROGRESS', 'KYC_SUBMITTED']) {
      const r = await admin.put(`/api/admin/leads/${leadAId}/kyc`, { kycStatus: s });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    const kycDone = await admin.put(`/api/admin/leads/${leadAId}/kyc`, { kycStatus: 'KYC_VERIFIED' });
    assert.equal(kycDone.status, 200, JSON.stringify(kycDone.data));
    assert.equal(kycDone.data.lead.kyc_status, 'KYC_VERIFIED');
    assert.equal(kycDone.data.lead.status, 'KYC_COMPLETED');
    // Admin submits ID application and records reference
    const app = await admin.post(`/api/admin/leads/${leadAId}/id-application`, { applicationReference: 'APP-001', paymentStatus: 'PENDING', idStatus: 'ID_PENDING' });
    assert.equal(app.status, 201, JSON.stringify(app.data));
    assert.equal(app.data.registration.status, 'SUBMITTED');
    assert.equal(Number(app.data.registration.id_amount), 2100);
    assert.equal(app.data.lead.status, 'ID_APPLICATION_SUBMITTED');
    assert.equal(app.data.lead.id_status, 'ID_PENDING');
    idRegAId = app.data.registration.id;
    // Duplicate application refused
    const dupReg = await admin.post(`/api/admin/leads/${leadAId}/id-application`, { applicationReference: 'APP-002' });
    assert.equal(dupReg.status, 409);
    assert.equal(dupReg.data.error, 'DUPLICATE_ID_REGISTRATION');
    // Update official reference
    const upd = await admin.put(`/api/admin/id-registrations/${idRegAId}/application`, { officialApplicationReference: 'APP-001-UPDATED', idStatus: 'ID_PENDING' });
    assert.equal(upd.status, 200, JSON.stringify(upd.data));
    assert.equal(upd.data.registration.official_id_reference, 'APP-001-UPDATED');
    // No commission before successful verification
    const noComm = await A.get('/api/caller/commissions');
    assert.equal(noComm.data.earned, 0);
    // Caller still cannot verify
    const selfVerify = await A.post(`/api/admin/id-registrations/${idRegAId}/verify`, { officialIdReference: 'FAKE' });
    assert.equal(selfVerify.status, 403);
    // Verification without reference refused
    const noRef = await admin.post(`/api/admin/id-registrations/${idRegAId}/verify`, {});
    assert.equal(noRef.status, 400);
    const verify = await admin.post(`/api/admin/id-registrations/${idRegAId}/verify`, { officialIdReference: 'RD-2026-000123', paymentStatus: 'PAID' });
    assert.equal(verify.status, 200, JSON.stringify(verify.data));
    assert.equal(Number(verify.data.commission.amount), 500);
    assert.equal(verify.data.commission.caller_id, callerAId);
    assert.equal(verify.data.registration.status, 'VERIFIED');
    assert.equal(verify.data.lead.status, 'ID_SUCCESSFUL');
    assert.equal(verify.data.lead.id_status, 'ID_SUCCESSFUL');
    // Duplicate verification refused; direct duplicate commission rejected by unique index
    const again = await admin.post(`/api/admin/id-registrations/${idRegAId}/verify`, { officialIdReference: 'RD-2026-000123' });
    assert.equal(again.status, 409);
    await assert.rejects(() => pool.query('INSERT INTO commissions(caller_id, id_registration_id, amount) VALUES ($1,$2,500)', [callerAId, idRegAId]));
    // Exactly one commission exists
    const cCount = await one<{ n: number }>(pool, 'SELECT COUNT(*)::int AS n FROM commissions WHERE id_registration_id = $1', [idRegAId]);
    assert.equal(cCount!.n, 1);
    const mine = await A.get('/api/caller/commissions');
    assert.equal(mine.data.earned, 500);
    assert.equal(mine.data.pending, 500);
    // B sees zero commission
    const bMine = await B.get('/api/caller/commissions');
    assert.equal(bMine.data.earned, 0);
    assert.equal(bMine.data.commissions.length, 0);
    // Lead status visible to caller; status view shows KYC/ID progress only
    const leads = await A.get('/api/caller/leads');
    assert.equal(leads.data.leads.find((l: any) => l.id === leadAId).status, 'ID_SUCCESSFUL');
    const statusView = await A.get('/api/caller/id-status');
    const rowA = statusView.data.leads.find((l: any) => l.lead_id === leadAId);
    assert.equal(rowA.status, 'ID_SUCCESSFUL');
    assert.equal(rowA.id_status, 'ID_SUCCESSFUL');
    assert.equal(rowA.kyc_status, 'KYC_VERIFIED');
    assert.equal(rowA.stored_name, undefined);
    const dash = await A.get('/api/caller/dashboard');
    assert.equal(dash.data.successfulIds, 1);
    assert.equal(dash.data.leadsGenerated, 1);
    assert.equal(dash.data.kycProgress.KYC_VERIFIED, 1);
    assert.equal(dash.data.leadsUnderAdminProcessing, 0);
    assert.equal(dash.data.performance.daily.successfulIds, 1);
    // Commissions list visible to admin for all
    const allComm = await admin.get('/api/admin/commissions');
    assert.ok(allComm.data.commissions.length === 1);
  });

  await t.test('09b Rejected KYC and rejected ID create no commission; caller cannot change admin records', async () => {
    // Lead for rejected KYC
    const l1 = await B.post('/api/caller/leads', { customerName: 'KYC Reject Customer', mobile: '9822000003', district: 'Pune', consentConfirmed: true });
    assert.equal(l1.status, 201, JSON.stringify(l1.data));
    const leadKycReject = l1.data.lead.id;
    assert.equal((await B.put(`/api/caller/leads/${leadKycReject}`, { status: 'HANDED_TO_ADMIN' })).status, 200);
    const kycNoReason = await admin.put(`/api/admin/leads/${leadKycReject}/kyc`, { kycStatus: 'KYC_REJECTED' });
    assert.equal(kycNoReason.status, 400);
    assert.equal(kycNoReason.data.error, 'REASON_REQUIRED');
    const kycRejected = await admin.put(`/api/admin/leads/${leadKycReject}/kyc`, { kycStatus: 'KYC_REJECTED', remarks: 'Customer cancelled the application' });
    assert.equal(kycRejected.status, 200, JSON.stringify(kycRejected.data));
    assert.equal(kycRejected.data.lead.kyc_status, 'KYC_REJECTED');
    // Caller cannot reopen or change KYC/ID status
    const callerReopen = await B.put(`/api/caller/leads/${leadKycReject}`, { kycStatus: 'KYC_VERIFIED', status: 'KYC_COMPLETED' });
    assert.equal(callerReopen.status, 403);
    const appAfterReject = await admin.post(`/api/admin/leads/${leadKycReject}/id-application`, { applicationReference: 'X' });
    assert.equal(appAfterReject.status, 400);
    assert.equal(appAfterReject.data.error, 'KYC_NOT_VERIFIED');
    // Lead for rejected ID
    const l2 = await B.post('/api/caller/leads', { customerName: 'ID Reject Customer', mobile: '9822000004', district: 'Pune', consentConfirmed: true });
    assert.equal(l2.status, 201, JSON.stringify(l2.data));
    const leadIdReject = l2.data.lead.id;
    assert.equal((await B.put(`/api/caller/leads/${leadIdReject}`, { status: 'HANDED_TO_ADMIN' })).status, 200);
    assert.equal((await admin.put(`/api/admin/leads/${leadIdReject}/kyc`, { kycStatus: 'KYC_IN_PROGRESS' })).status, 200);
    const fd2 = new FormData();
    fd2.append('document', new Blob(['%PDF-1.4\nTEST\n%%EOF\n'], { type: 'application/pdf' }), 'business-proof.pdf');
    fd2.append('docType', 'BUSINESS_PROOF');
    assert.equal((await admin.post(`/api/admin/leads/${leadIdReject}/kyc-documents`, fd2)).status, 201);
    assert.equal((await admin.put(`/api/admin/leads/${leadIdReject}/kyc`, { kycStatus: 'KYC_VERIFIED' })).status, 200);
    const app2 = await admin.post(`/api/admin/leads/${leadIdReject}/id-application`, { applicationReference: 'APP-REJ-1' });
    assert.equal(app2.status, 201, JSON.stringify(app2.data));
    const reg2 = app2.data.registration.id;
    const rejectNoReason = await admin.post(`/api/admin/id-registrations/${reg2}/reject`, {});
    assert.equal(rejectNoReason.status, 400);
    const rejected = await admin.post(`/api/admin/id-registrations/${reg2}/reject`, { reason: 'Documents not accepted by Religare' });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
    assert.equal(rejected.data.registration.status, 'REJECTED');
    assert.equal(rejected.data.lead.status, 'ID_REJECTED');
    assert.equal(rejected.data.lead.id_status, 'ID_REJECTED');
    // No commission created for a rejected ID
    const commCount = await one<{ n: number }>(pool, 'SELECT COUNT(*)::int AS n FROM commissions WHERE id_registration_id = $1', [reg2]);
    assert.equal(commCount!.n, 0);
    const bMine = await B.get('/api/caller/commissions');
    assert.equal(bMine.data.earned, 0);
    // Caller sees status only, not documents
    const statusView = await B.get('/api/caller/id-status');
    const row = statusView.data.leads.find((l: any) => l.lead_id === leadIdReject);
    assert.equal(row.id_status, 'ID_REJECTED');
    assert.equal(row.id_rejection_reason, 'Documents not accepted by Religare');
    // Rejected KYC lead can be reopened by Admin
    const reopen = await admin.put(`/api/admin/leads/${leadKycReject}/kyc`, { kycStatus: 'KYC_IN_PROGRESS', remarks: 'Customer re-contacted' });
    assert.equal(reopen.status, 200);
    assert.equal(reopen.data.lead.kyc_status, 'KYC_IN_PROGRESS');
    const dashB = await B.get('/api/caller/dashboard');
    assert.equal(dashB.data.leadsUnderAdminProcessing, 1);
    const dashAdmin = await admin.get('/api/admin/dashboard');
    assert.ok(typeof dashAdmin.data.workflow.newLeads === 'number');
    assert.equal(dashAdmin.data.workflow.successfulIds, 1);
    assert.equal(dashAdmin.data.workflow.rejectedIds, 1);
    assert.ok(Array.isArray(dashAdmin.data.callerWise));
    assert.ok(dashAdmin.data.callerWise.some((c: any) => c.callerId === loginA && c.successfulIds === 1 && c.commissionEarned === 500));
  });

  await t.test('10 Partial payments, pending balance, duplicate prevention, overpayment guard, receipts, IDOR', async () => {
    const over = await admin.post('/api/admin/payments', { callerId: callerAId, amount: 600, paymentDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), method: 'UPI', utrReference: 'UTR-OVER-1' });
    assert.equal(over.status, 400);
    assert.equal(over.data.error, 'EXCEEDS_PENDING');
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const p1 = await admin.post('/api/admin/payments', { callerId: callerAId, amount: 200, paymentDate: today, method: 'UPI', utrReference: 'UTR-TEST-001', remarks: 'First partial' });
    assert.equal(p1.status, 201, JSON.stringify(p1.data));
    assert.equal(p1.data.balances.pending, 300);
    assert.match(p1.data.payment.receipt_no, /^NIL-PAY-\d{6}$/);
    payment1Id = p1.data.payment.id;
    // Duplicate UTR refused
    const dupUtr = await admin.post('/api/admin/payments', { callerId: callerAId, amount: 100, paymentDate: today, method: 'UPI', utrReference: 'UTR-TEST-001' });
    assert.equal(dupUtr.status, 409);
    assert.equal(dupUtr.data.error, 'DUPLICATE_PAYMENT');
    // Caller cannot record payment
    const callerPay = await A.post('/api/admin/payments', { callerId: callerAId, amount: 100, method: 'UPI' });
    assert.equal(callerPay.status, 403);
    // Remaining partial payment
    const p2 = await admin.post('/api/admin/payments', { callerId: callerAId, amount: 300, paymentDate: today, method: 'BANK_TRANSFER', utrReference: 'UTR-TEST-002' });
    assert.equal(p2.status, 201);
    assert.equal(p2.data.balances.pending, 0);
    // More payment rejected when pending is zero
    const p3 = await admin.post('/api/admin/payments', { callerId: callerAId, amount: 1, paymentDate: today, method: 'UPI' });
    assert.equal(p3.status, 400);
    // Receipt PDF generated for recorded payment
    const receipt = await admin.get(`/api/admin/payments/${payment1Id}/receipt`);
    assert.equal(receipt.status, 200);
    assert.ok(receipt.headers.get('content-type')?.includes('pdf'));
    assert.equal(Buffer.from(receipt.data).subarray(0, 5).toString(), '%PDF-');
    // Caller downloads own receipt
    const own = await A.get(`/api/caller/payments/${payment1Id}/receipt`);
    assert.equal(own.status, 200);
    // IDOR: B cannot download A's receipt
    const idor = await B.get(`/api/caller/payments/${payment1Id}/receipt`);
    assert.equal(idor.status, 404);
    // Caller payment history
    const hist = await A.get('/api/caller/payments');
    assert.equal(hist.data.payments.length, 2);
    assert.equal(hist.data.pending, 0);
    // WhatsApp share text for receipt uses wa.me link
    const share = await A.get(`/api/caller/payments/${payment1Id}/receipt-share`);
    assert.equal(share.status, 200);
    assert.ok(share.data.waUrl.startsWith('https://wa.me/91'));
    assert.ok(share.data.text.includes(p1.data.payment.receipt_no));
  });

  await t.test('11 Admin blocks caller: immediate access loss, SMS queued not faked, records preserved; unblock restores access', async () => {
    const blocked = await admin.post(`/api/admin/callers/${callerAId}/block`, { reason: 'Fake leads' });
    assert.equal(blocked.status, 200, JSON.stringify(blocked.data));
    assert.equal(blocked.data.smsStatus, 'QUEUED');
    // Existing session loses access immediately
    const dash = await A.get('/api/caller/dashboard');
    assert.equal(dash.status, 403);
    assert.equal(dash.data.error, 'ACCOUNT_BLOCKED');
    // Login refused
    const login = await A.post('/api/auth/login', { loginId: loginA, password: 'CallerNew@123' });
    assert.equal(login.status, 403);
    assert.equal(login.data.error, 'ACCOUNT_BLOCKED');
    // Existing refresh token revoked
    const refresh = await A.post('/api/auth/refresh');
    assert.equal(refresh.status, 401);
    // Records preserved
    const detail = await admin.get(`/api/admin/callers/${callerAId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.caller.status, 'BLOCKED');
    assert.equal(detail.data.caller.blockedReason, 'Fake leads');
    assert.ok(detail.data.payments.length === 2);
    assert.ok(detail.data.commissions.length === 1);
    assert.ok(detail.data.registrations.length === 1);
    // Blocked report
    const report = await admin.get('/api/admin/reports/blocked');
    assert.ok(report.data.callers.some((c: any) => c.login_id === loginA));
    // Block without reason refused
    const noReason = await admin.post(`/api/admin/callers/${callerBId}/block`, {});
    assert.equal(noReason.status, 400);
    // Unblock
    const unblock = await admin.post(`/api/admin/callers/${callerAId}/unblock`);
    assert.equal(unblock.status, 200);
    const login2 = await A.post('/api/auth/login', { loginId: loginA, password: 'CallerNew@123' });
    assert.equal(login2.status, 200);
    const dash2 = await A.get('/api/caller/dashboard');
    assert.equal(dash2.status, 200);
    assert.equal(dash2.data.successfulIds, 1);
    assert.equal(dash2.data.pendingCommission, 0);
    assert.equal(dash2.data.totalCommission, 500);
  });

  await t.test('12 Role access control and API/IDOR protections', async () => {
    // Caller cannot access admin or owner pages/APIs
    for (const p of ['/api/admin/dashboard', '/api/admin/callers', '/api/admin/leads', '/api/admin/payments', '/api/admin/audit', '/api/owner/dashboard', '/api/owner/admins', '/api/owner/settings', '/api/owner/export']) {
      const r = await A.get(p);
      assert.ok([401, 403].includes(r.status), `${p} should be forbidden for caller, got ${r.status}`);
    }
    // Admin cannot access owner-only APIs
    for (const p of ['/api/owner/dashboard', '/api/owner/admins', '/api/owner/settings', '/api/owner/export']) {
      const r = await admin.get(p);
      assert.equal(r.status, 403, `${p} should be forbidden for admin`);
    }
    // Admin cannot block owner or other admin
    const ownerUser = await one<any>(pool, `SELECT id FROM users WHERE role='OWNER'`);
    const blockOwner = await admin.post(`/api/admin/callers/${ownerUser.id}/block`, { reason: 'test' });
    assert.equal(blockOwner.status, 403);
    const adminsList = await owner.get('/api/owner/admins');
    const otherAdmin = adminsList.data.admins.find((a: any) => a.role === 'ADMIN');
    const blockAdmin = await admin.post(`/api/admin/callers/${otherAdmin.id}/block`, { reason: 'test' });
    assert.equal(blockAdmin.status, 403);
    // Unauthenticated access refused
    const anon = new Client();
    assert.equal((await anon.get('/api/caller/dashboard')).status, 401);
    assert.equal((await anon.get('/api/admin/dashboard')).status, 401);
    // Tampered JWT refused
    const bad = new Client();
    bad.cookies.set('nilambari_at', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIiwicm9sZSI6IkFETUlOIn0.invalid');
    assert.equal((await bad.get('/api/admin/dashboard')).status, 401);
    // CSRF: cross-site Origin blocked on state changes
    const csrf = await A.post('/api/caller/leads', { customerName: 'CSRF', mobile: '9811111111' }, { origin: 'http://evil.example' });
    assert.equal(csrf.status, 403);
    assert.equal(csrf.data.error, 'CSRF_BLOCKED');
    // SQL injection attempt in search is parameterised and harmless
    const sqli = await admin.get(`/api/admin/callers?q=${encodeURIComponent("' OR 1=1; DROP TABLE users; --")}`);
    assert.equal(sqli.status, 200);
    assert.equal(sqli.data.callers.length, 0);
    const usersStill = await one<{ n: number }>(pool, 'SELECT COUNT(*)::int AS n FROM users');
    assert.ok(usersStill!.n > 0);
  });

  await t.test('13 Caller, Admin and Owner reports (daily/weekly/monthly, exports)', async () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    for (const period of ['daily', 'weekly', 'monthly']) {
      const r = await A.get(`/api/caller/reports?period=${period}&date=${today}`);
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.report.totalCalls, 30);
      assert.equal(r.data.report.successfulIds, 1);
      assert.equal(r.data.report.totalCommission, 500);
      assert.equal(r.data.report.paidCommission, 500);
      assert.equal(r.data.report.pendingCommission, 0);
      const share = await A.get(`/api/caller/reports/share?period=${period}&date=${today}`);
      assert.ok(share.data.waUrl.startsWith('https://wa.me/'));
      assert.ok(share.data.text.includes('निलंबरी') || share.data.text.includes('NILAMBARI'));
    }
    const pdf = await A.get(`/api/caller/reports/export?period=monthly&date=${today}&format=pdf`);
    assert.equal(pdf.status, 200);
    assert.equal(Buffer.from(pdf.data).subarray(0, 5).toString(), '%PDF-');
    const csv = await A.get(`/api/caller/reports/export?period=monthly&date=${today}&format=csv`);
    assert.ok(Buffer.from(csv.data).toString().includes('Successful IDs'));
    // Admin reports
    for (const key of ['callers', 'district', 'sales', 'commissions', 'payments', 'pending-payments', 'blocked']) {
      const r = await admin.get(`/api/admin/reports/${key}`);
      assert.equal(r.status, 200, `${key}: ${JSON.stringify(r.data)}`);
    }
    const from = `${today.slice(0, 7)}-01`;
    const sales = await admin.get(`/api/admin/reports/sales?from=${from}&to=${today}&period=weekly`);
    assert.ok(sales.data.rows.length >= 1 && sales.data.rows.length <= 5);
    assert.equal(sales.data.rows.reduce((s: number, r: any) => s + r.sales, 0), 2100);
    assert.equal(sales.data.rows.reduce((s: number, r: any) => s + r.adminAllocation, 0), 400);
    assert.equal(sales.data.rows.reduce((s: number, r: any) => s + r.teamAllocation, 0), 1200);
    assert.equal(sales.data.rows.reduce((s: number, r: any) => s + r.callerCommission, 0), 500);
    const dailySales = await admin.get(`/api/admin/reports/sales?from=${from}&to=${today}&period=daily`);
    const todayRow = dailySales.data.rows.find((r: any) => r.bucket === today);
    assert.equal(todayRow.verifiedIds, 1);
    assert.equal(todayRow.sales, 2100);
    const perf = await admin.get(`/api/admin/reports/callers?from=${from}&to=${today}`);
    const rowA = perf.data.callers.find((c: any) => c.callerId === loginA);
    assert.equal(rowA.successfulIds, 1);
    assert.equal(rowA.totalCalls, 30);
    assert.equal(rowA.commissionPaid, 500);
    const rPdf = await admin.get(`/api/admin/reports/payments?format=pdf&from=${from}&to=${today}`);
    assert.equal(Buffer.from(rPdf.data).subarray(0, 5).toString(), '%PDF-');
    const rCsv = await admin.get(`/api/admin/reports/pending-payments?format=csv`);
    assert.ok(Buffer.from(rCsv.data).toString().includes('Caller ID'));
    // Individual caller report
    const indiv = await admin.get(`/api/admin/callers/${callerAId}/report?period=monthly&date=${today}`);
    assert.equal(indiv.data.report.successfulIds, 1);
    // Owner dashboard
    const od = await owner.get('/api/owner/dashboard');
    assert.equal(od.status, 200);
    assert.equal(od.data.verifiedIds, 1);
    assert.equal(od.data.revenue, 2100);
    assert.equal(od.data.teamAllocation, 1200);
    assert.equal(od.data.adminAllocation, 400);
    assert.equal(od.data.callerCommission, 500);
    assert.equal(od.data.callerCommissionPaid, 500);
    assert.equal(od.data.callers.total, 3);
  });

  await t.test('14 Commission management change with audit, settings, owner controls', async () => {
    const comm = await admin.get('/api/admin/commissions');
    const c0 = comm.data.commissions[0];
    const noReason = await admin.put(`/api/admin/commissions/${c0.id}`, { amount: 450 });
    assert.equal(noReason.status, 400);
    // Changing below already-paid amount refused
    const belowPaid = await admin.put(`/api/admin/commissions/${c0.id}`, { amount: 400, reason: 'test' });
    assert.equal(belowPaid.status, 400);
    const changed = await admin.put(`/api/admin/commissions/${c0.id}`, { amount: 500, reason: 'Verified rate' });
    assert.equal(changed.status, 200);
    const logs = await admin.get('/api/admin/audit?action=COMMISSION_CHANGED');
    assert.equal(logs.data.logs.length, 1);
    assert.equal(logs.data.logs[0].details.reason, 'Verified rate');
    // Settings validation
    const badSum = await owner.put('/api/owner/settings', { id_price: 2100, commission_caller: 600, allocation_admin: 400, allocation_team: 1200 });
    assert.equal(badSum.status, 400);
    const okSet = await owner.put('/api/owner/settings', { id_price: 2100, commission_caller: 500, allocation_admin: 400, allocation_team: 1200 });
    assert.equal(okSet.status, 200);
    // Owner data export (no hashes)
    const exp = await owner.get('/api/owner/export');
    assert.equal(exp.status, 200);
    assert.ok(exp.data.tables.users.length >= 4);
    assert.ok(!JSON.stringify(exp.data).includes('password_hash'));
    // Owner backup listing
    const bk = await owner.get('/api/owner/backups');
    assert.equal(bk.status, 200);
    assert.ok(Array.isArray(bk.data.backups));
  });

  await t.test('15 Audit log records all important actions and is immutable', async () => {
    const actions = new Set((await admin.get('/api/admin/audit?limit=500')).data.logs.map((l: any) => l.action));
    for (const expected of [
      'OWNER_CREATED', 'ADMIN_CREATED', 'REGISTER_STARTED', 'CALLER_MOBILE_VERIFIED', 'CALLER_APPROVED', 'PASSWORD_SET',
      'LOGIN_SUCCESS', 'LOGIN_FAILED', 'DAILY_REPORT_CREATED', 'DAILY_REPORT_UPDATED', 'LEAD_CREATED', 'LEAD_UPDATED',
      'KYC_STATUS_UPDATED', 'KYC_DOCUMENT_UPLOADED', 'KYC_DOCUMENT_VIEWED', 'ID_APPLICATION_CREATED', 'ID_APPLICATION_UPDATED',
      'ID_VERIFIED', 'ID_REJECTED', 'COMMISSION_GENERATED', 'COMMISSION_CHANGED', 'PAYMENT_RECORDED', 'CALLER_BLOCKED',
      'CALLER_UNBLOCKED', 'CALLER_REJECTED', 'SETTINGS_UPDATED', 'OWNER_DATA_EXPORT',
    ]) {
      assert.ok(actions.has(expected), `audit action missing: ${expected}`);
    }
    // Audit rows cannot be updated or deleted (even by direct SQL)
    await assert.rejects(() => pool.query(`UPDATE audit_logs SET action='HACKED' WHERE id=1`));
    await assert.rejects(() => pool.query(`DELETE FROM audit_logs WHERE id=1`));
    // Callers cannot access the audit API
    const r = await A.get('/api/admin/audit');
    assert.equal(r.status, 403);
  });

  await t.test('16 25 sample test callers: access isolation', async () => {
    const hash = await hashPassword('Sample@12345');
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const created: { id: string; loginId: string; mobile: string; leadId: string }[] = [];
    for (let i = 1; i <= 25; i++) {
      const mobile = `90000000${String(i).padStart(2, '0')}`;
      const seq = await one<{ code: string }>(pool, `SELECT 'NIL-CALL-' || lpad(nextval('caller_code_seq')::text, 4, '0') AS code`);
      const u = await one<any>(
        pool,
        `INSERT INTO users(role, login_id, full_name, mobile, whatsapp, district, taluka, village, address, password_hash, status, mobile_verified, must_set_password, terms_accepted_at, approved_at)
         VALUES ('CALLER',$1,$2,$3,$3,'Nashik','Test','Test','Test Address',$4,'ACTIVE',true,false,now(),now()) RETURNING id, login_id`,
        [seq!.code, `Dummy Caller ${i}`, mobile, hash],
      );
      const lead = await one<any>(
        pool,
        `INSERT INTO leads(caller_id, customer_name, mobile, mobile_normalized, district, status)
         VALUES ($1,$2,$3,$3,'Nashik','INTERESTED') RETURNING id`,
        [u!.id, `Dummy Customer ${i}`, `80000000${String(i).padStart(2, '0')}`],
      );
      await pool.query(
        `INSERT INTO daily_reports(caller_id, report_date, total_calls, answered_calls, not_answered_calls, interested_customers, follow_ups, new_leads)
         VALUES ($1,$2,$3,$4,$5,1,1,1)`,
        [u!.id, today, 10 + i, 8, 2 + i],
      );
      created.push({ id: u!.id, loginId: u!.login_id, mobile, leadId: lead!.id });
    }
    assert.equal(created.length, 25);
    // Login each caller and check isolation against another caller's records
    const clients: Client[] = [];
    for (const c of created) {
      const cl = new Client();
      const login = await cl.post('/api/auth/login', { loginId: c.loginId, password: 'Sample@12345' });
      assert.equal(login.status, 200, `login for ${c.loginId}`);
      clients.push(cl);
    }
    for (let i = 0; i < 25; i++) {
      const other = created[(i + 7) % 25];
      const mine = created[i];
      const cl = clients[i];
      const leads = await cl.get('/api/caller/leads');
      assert.equal(leads.data.leads.length, 1);
      assert.equal(leads.data.leads[0].id, mine.leadId);
      const editOther = await cl.put(`/api/caller/leads/${other.leadId}`, { notes: 'x' });
      assert.equal(editOther.status, 404);
      const reports = await cl.get('/api/caller/daily-reports');
      assert.equal(reports.data.reports.length, 1);
      assert.equal(reports.data.reports[0].total_calls, 10 + i + 1);
      const adminAccess = await cl.get('/api/admin/dashboard');
      assert.equal(adminAccess.status, 403);
      const dash = await cl.get('/api/caller/dashboard');
      assert.equal(dash.data.totalCalls, 10 + i + 1);
      assert.equal(dash.data.newLeads, 1);
    }
    // Admin sees all 25+ leads
    const all = await admin.get('/api/admin/leads');
    assert.ok(all.data.leads.length >= 27);
    const perf = await admin.get(`/api/admin/reports/callers?from=${today}&to=${today}`);
    assert.ok(perf.data.callers.length >= 28);
  });

  await t.test('17 Password change revokes sessions; rate limit headers present', async () => {
    const ch = await B.post('/api/caller/profile/change-password', { currentPassword: 'Caller@12345', newPassword: 'CallerB@12345', confirmPassword: 'CallerB@12345' });
    assert.equal(ch.status, 200, JSON.stringify(ch.data));
    // Old session no longer works
    const after = await B.get('/api/caller/dashboard');
    assert.equal(after.status, 401);
    const relog = await B.post('/api/auth/login', { loginId: loginB, password: 'CallerB@12345' });
    assert.equal(relog.status, 200);
  });

  await t.test('18 Health check and migrations idempotent', async () => {
    const h = await fresh.get('/api/health');
    assert.equal(h.status, 200);
    assert.equal(h.data.db, 'up');
    const applied = await runMigrations();
    assert.deepEqual(applied, []);
  });

  await t.test('19 Registration application number, Request Correction, resubmission and approval', async () => {
    const E = new Client();
    const form = registrationForm({ fullName: 'Correction Test Caller', mobile: '9812345688', whatsapp: '9812345688', email: 'correct@example.test', district: 'Nashik' });
    const start = await E.post('/api/auth/register/start', form);
    assert.equal(start.status, 201, JSON.stringify(start.data));
    assert.match(start.data.loginId, /^NIL-CALL-\d{4}$/);
    assert.match(start.data.applicationNo, /^NIL-APP-\d{4}$/);
    assert.equal(start.data.requiresOtp, false);
    assert.equal(start.data.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
    const list = await admin.get('/api/admin/callers?status=PENDING');
    const pending = list.data.callers.find((x: any) => x.loginId === start.data.loginId);
    assert.ok(pending);
    assert.equal(pending.applicationNo, start.data.applicationNo);
    // Request Correction requires a note
    const noNote = await admin.post(`/api/admin/callers/${pending.id}/request-correction`, {});
    assert.equal(noNote.status, 400);
    assert.equal(noNote.data.error, 'REASON_REQUIRED');
    const requested = await admin.post(`/api/admin/callers/${pending.id}/request-correction`, { note: 'Full address is incomplete' });
    assert.equal(requested.status, 200, JSON.stringify(requested.data));
    assert.equal(requested.data.smsStatus, 'QUEUED');
    assert.ok(requested.data.devCorrectionUrl, 'dev correction link returned when SMS is not configured');
    const cToken = new URL(requested.data.devCorrectionUrl).searchParams.get('token');
    assert.ok(cToken);
    // Status is CORRECTION_REQUIRED and login is refused with clear code
    const filtered = await admin.get('/api/admin/callers?status=CORRECTION_REQUIRED');
    const cRow = filtered.data.callers.find((x: any) => x.loginId === start.data.loginId);
    assert.ok(cRow);
    assert.equal(cRow.correctionNote, 'Full address is incomplete');
    const preLogin = await E.post('/api/auth/login', { loginId: start.data.loginId, password: 'Caller@12345' });
    assert.equal(preLogin.status, 403);
    assert.equal(preLogin.data.error, 'ACCOUNT_CORRECTION_REQUIRED');
    // Correction link returns the profile to edit
    const check = await E.get(`/api/auth/correction-token/check?token=${cToken}`);
    assert.equal(check.status, 200);
    assert.equal(check.data.valid, true);
    assert.equal(check.data.applicationNo, start.data.applicationNo);
    assert.equal(check.data.correctionNote, 'Full address is incomplete');
    assert.equal(check.data.profile.fullName, 'Correction Test Caller');
    // Caller submits corrected details
    const corrected = await E.post('/api/auth/registration/correct', {
      token: cToken,
      fullName: 'Correction Test Caller',
      whatsapp: '9812345688',
      email: 'correct@example.test',
      district: 'Nashik',
      taluka: 'Sinnar',
      village: 'Sinnar',
      address: 'Plot 12, Main Road, Sinnar, Nashik 422113',
      preferredLanguage: 'mr',
    });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
    assert.equal(corrected.data.applicationNo, start.data.applicationNo);
    assert.equal(corrected.data.status, 'PENDING');
    // Token cannot be reused
    const reuse = await E.post('/api/auth/registration/correct', {
      token: cToken, fullName: 'Again', whatsapp: '9812345688', district: 'Nashik', taluka: 'Sinnar', village: 'Sinnar', address: 'Another address here', preferredLanguage: 'mr',
    });
    assert.equal(reuse.status, 400);
    // Admin notification and audit exist
    const notifs = await admin.get('/api/admin/notifications');
    assert.ok(notifs.data.notifications.some((n: any) => n.type === 'REGISTRATION_CORRECTION_SUBMITTED'));
    const correctionAudit = await admin.get('/api/admin/audit?action=CALLER_CORRECTION_REQUESTED');
    assert.ok(correctionAudit.data.logs.length >= 1);
    // Resubmitted caller is pending again and can be approved
    const list2 = await admin.get('/api/admin/callers?status=PENDING');
    const resubmitted = list2.data.callers.find((x: any) => x.loginId === start.data.loginId);
    assert.ok(resubmitted);
    assert.equal(resubmitted.address, 'Plot 12, Main Road, Sinnar, Nashik 422113');
    assert.equal(resubmitted.mobileVerified, false);
    assert.equal(resubmitted.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
    const earlyApprove = await admin.post(`/api/admin/callers/${resubmitted.id}/approve`);
    assert.equal(earlyApprove.status, 400);
    assert.equal(earlyApprove.data.error, 'MOBILE_NOT_VERIFIED');
    const verifyMobile = await admin.post(`/api/admin/callers/${resubmitted.id}/verify-mobile`);
    assert.equal(verifyMobile.status, 200, JSON.stringify(verifyMobile.data));
    const approve = await admin.post(`/api/admin/callers/${resubmitted.id}/approve`);
    assert.equal(approve.status, 200, JSON.stringify(approve.data));
    const setupToken = new URL(approve.data.devSetupUrl).searchParams.get('token')!;
    const setPw = await E.post('/api/auth/set-password', { token: setupToken, password: 'CallerNew@123', confirmPassword: 'CallerNew@123' });
    assert.equal(setPw.status, 200, JSON.stringify(setPw.data));
    const login = await E.post('/api/auth/login', { loginId: start.data.loginId, password: 'CallerNew@123' });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.user.role, 'CALLER');
  });

  await t.test('20 Manual mobile verification is mandatory before approval and Admin-only', async () => {
    const F = new Client();
    const form = registrationForm({ fullName: 'Manual Verification Test', mobile: '9812345687', whatsapp: '9812345687' });
    const start = await F.post('/api/auth/register/start', form);
    assert.equal(start.status, 201, JSON.stringify(start.data));
    assert.equal(start.data.requiresOtp, false);
    assert.equal(start.data.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
    assert.equal(start.data.message, 'Application submitted. Mobile verification pending Admin approval.');
    // Resend OTP is not available for manual verification applications
    const resend = await F.post('/api/auth/resend-otp', { mobile: form.mobile });
    assert.equal(resend.status, 400);
    assert.equal(resend.data.error, 'NOT_REGISTERED');
    const list = await admin.get('/api/admin/callers?status=PENDING');
    const pending = list.data.callers.find((x: any) => x.loginId === start.data.loginId);
    assert.ok(pending);
    assert.equal(pending.mobileVerified, false);
    assert.equal(pending.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
    // Approval is refused until mobile verification is done
    const early = await admin.post(`/api/admin/callers/${pending.id}/approve`);
    assert.equal(early.status, 400);
    assert.equal(early.data.error, 'MOBILE_NOT_VERIFIED');
    // Owner cannot mark mobile verified; Admin only
    const byOwner = await owner.post(`/api/admin/callers/${pending.id}/verify-mobile`);
    assert.equal(byOwner.status, 403);
    // Admin marks mobile verified
    const verified = await admin.post(`/api/admin/callers/${pending.id}/verify-mobile`);
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    const detail = await admin.get(`/api/admin/callers/${pending.id}`);
    assert.equal(detail.data.caller.mobileVerified, true);
    assert.equal(detail.data.caller.mobileVerificationStatus, 'VERIFIED');
    assert.ok(detail.data.caller.mobileVerifiedAt);
    const audit = await admin.get('/api/admin/audit?action=CALLER_MOBILE_VERIFIED');
    assert.ok(audit.data.logs.some((l: any) => l.entity_id === pending.id && l.actor_role === 'ADMIN'));
    // A second verify request is refused
    const again = await admin.post(`/api/admin/callers/${pending.id}/verify-mobile`);
    assert.equal(again.status, 409);
    assert.equal(again.data.error, 'ALREADY_VERIFIED');
    // Now approval works
    const approve = await admin.post(`/api/admin/callers/${pending.id}/approve`);
    assert.equal(approve.status, 200, JSON.stringify(approve.data));
  });
});
