// Optional OTP registration flow when REGISTRATION_OTP_ENABLED=true and an SMS
// provider is configured. Uses a local stub SMS gateway; no real SMS is sent.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5433/nilambari_crm_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_acceptance_tests_only';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test_session_secret_for_acceptance_tests';
process.env.OTP_PEPPER = process.env.OTP_PEPPER || 'test_otp_pepper_for_acceptance_tests';
process.env.APP_URL = 'http://127.0.0.1:5198';
process.env.CLIENT_ORIGIN = 'http://127.0.0.1:5198';
process.env.SMS_PROVIDER = 'custom';
process.env.SMS_API_KEY = 'test-stub-sms-key';
process.env.REGISTRATION_OTP_ENABLED = 'true';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const { pool, one } = await import('../src/server/db.js');
const { runMigrations } = await import('../src/server/migrate.js');
const { createApp } = await import('../src/server/app.js');
const { hashOtp, hashPassword } = await import('../src/server/auth.js');

let base = '';
let server: any;
let smsServer: any;
let failSms = false;
let admin: Client;

class Client {
  cookies = new Map<string, string>();
  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  async req(method: string, path: string, body?: any) {
    const h: Record<string, string> = {};
    const cookie = this.cookieHeader();
    if (cookie) h.cookie = cookie;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + path, {
      method,
      headers: h,
      body: body === undefined ? undefined : JSON.stringify(body),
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
    return { status: res.status, data };
  }
  get(p: string) {
    return this.req('GET', p);
  }
  post(p: string, b: any = {}) {
    return this.req('POST', p, b);
  }
}

function form(overrides: Record<string, any> = {}) {
  return {
    fullName: 'OTP Optional Caller',
    mobile: '9812345601',
    whatsapp: '9812345601',
    email: 'otp@example.test',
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

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await runMigrations();
  smsServer = http.createServer((_req, res) => {
    res.statusCode = failSms ? 500 : 200;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: !failSms }));
  });
  await new Promise<void>((resolve) => smsServer.listen(0, '127.0.0.1', () => resolve()));
  process.env.SMS_API_URL = `http://127.0.0.1:${(smsServer.address() as AddressInfo).port}/send`;
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const hash = await hashPassword('Admin@12345');
  await one(
    pool,
    `INSERT INTO users(role, login_id, full_name, mobile, password_hash, status, mobile_verified, mobile_verification_status, preferred_language)
     VALUES ('ADMIN','admin1','Stub Admin','9800000002',$1,'ACTIVE',true,'VERIFIED','en') RETURNING id`,
    [hash],
  );
  admin = new Client();
  const login = await admin.post('/api/auth/login', { loginId: 'admin1', password: 'Admin@12345' });
  assert.equal(login.status, 200, JSON.stringify(login.data));
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => smsServer.close(() => resolve()));
  await pool.end();
});

test('Registration OTP optional feature', async (t) => {
  await t.test('OTP enabled with working SMS: OTP flow, verification and approval', async () => {
    failSms = false;
    const c = new Client();
    const data = form();
    const start = await c.post('/api/auth/register/start', data);
    assert.equal(start.status, 201, JSON.stringify(start.data));
    assert.equal(start.data.requiresOtp, true);
    assert.equal(start.data.otpSent, true);
    assert.equal(start.data.mobileVerificationStatus, 'PENDING_OTP');
    assert.equal(start.data.smsStatus, 'SENT');
    const row = await one<any>(pool, `SELECT mobile_verified, mobile_verification_status FROM users WHERE mobile = $1`, [data.mobile]);
    assert.equal(row.mobile_verified, false);
    assert.equal(row.mobile_verification_status, 'PENDING_OTP');
    const otpRows = await pool.query(`SELECT id FROM otp_codes WHERE mobile = $1 AND purpose = 'REGISTER' AND consumed_at IS NULL`, [data.mobile]);
    assert.equal(otpRows.rows.length, 1);
    const queue = await one<any>(pool, `SELECT status, category FROM message_queue WHERE mobile = $1 AND category = 'OTP'`, [data.mobile]);
    assert.equal(queue.status, 'SENT');
    // Set a known OTP hash in the test database (the real code is never exposed by the API).
    await pool.query(`UPDATE otp_codes SET code_hash = $2 WHERE id = $1`, [otpRows.rows[0].id, hashOtp(data.mobile, 'REGISTER', '123456')]);
    const wrong = await c.post('/api/auth/register/verify', { mobile: data.mobile, otp: '000000' });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.data.error, 'INVALID_OTP');
    const verify = await c.post('/api/auth/register/verify', { mobile: data.mobile, otp: '123456' });
    assert.equal(verify.status, 200, JSON.stringify(verify.data));
    assert.equal(verify.data.verified, true);
    const afterVerify = await one<any>(pool, `SELECT mobile_verified, mobile_verification_status FROM users WHERE mobile = $1`, [data.mobile]);
    assert.equal(afterVerify.mobile_verified, true);
    assert.equal(afterVerify.mobile_verification_status, 'VERIFIED');
    const list = await admin.get('/api/admin/callers?status=PENDING');
    const caller = list.data.callers.find((x: any) => x.loginId === start.data.loginId);
    assert.ok(caller);
    assert.equal(caller.mobileVerificationStatus, 'VERIFIED');
    const approve = await admin.post(`/api/admin/callers/${caller.id}/approve`);
    assert.equal(approve.status, 200, JSON.stringify(approve.data));
  });

  await t.test('OTP enabled but SMS delivery fails: registration still completes and waits for Admin', async () => {
    failSms = true;
    const c = new Client();
    const data = form({ fullName: 'SMS Down Caller', mobile: '9812345602', whatsapp: '9812345602' });
    const start = await c.post('/api/auth/register/start', data);
    assert.equal(start.status, 201, JSON.stringify(start.data));
    assert.equal(start.data.requiresOtp, false);
    assert.equal(start.data.otpSent, false);
    assert.equal(start.data.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
    assert.equal(start.data.message, 'Application submitted. Mobile verification pending Admin approval.');
    const row = await one<any>(pool, `SELECT mobile_verified, mobile_verification_status, status FROM users WHERE mobile = $1`, [data.mobile]);
    assert.equal(row.mobile_verified, false);
    assert.equal(row.mobile_verification_status, 'PENDING_MANUAL_VERIFICATION');
    assert.equal(row.status, 'PENDING');
    const otpRows = await pool.query(`SELECT 1 FROM otp_codes WHERE mobile = $1`, [data.mobile]);
    assert.equal(otpRows.rows.length, 0);
    const queue = await one<any>(pool, `SELECT status FROM message_queue WHERE mobile = $1 AND category = 'OTP' ORDER BY created_at DESC LIMIT 1`, [data.mobile]);
    assert.equal(queue.status, 'FAILED');
    failSms = false;
    const resend = await c.post('/api/auth/resend-otp', { mobile: data.mobile });
    assert.equal(resend.status, 400);
    assert.equal(resend.data.error, 'NOT_REGISTERED');
    const list = await admin.get('/api/admin/callers?status=PENDING');
    const caller = list.data.callers.find((x: any) => x.loginId === start.data.loginId);
    assert.ok(caller);
    assert.equal(caller.mobileVerificationStatus, 'PENDING_MANUAL_VERIFICATION');
    const early = await admin.post(`/api/admin/callers/${caller.id}/approve`);
    assert.equal(early.status, 400);
    assert.equal(early.data.error, 'MOBILE_NOT_VERIFIED');
    const verifyMobile = await admin.post(`/api/admin/callers/${caller.id}/verify-mobile`);
    assert.equal(verifyMobile.status, 200, JSON.stringify(verifyMobile.data));
    const approve = await admin.post(`/api/admin/callers/${caller.id}/approve`);
    assert.equal(approve.status, 200, JSON.stringify(approve.data));
  });
});
