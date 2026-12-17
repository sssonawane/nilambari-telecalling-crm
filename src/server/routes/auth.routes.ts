import { Router } from 'express';
import { config, smsConfigured, whatsappConfigured } from '../config.js';
import { one, pool, query, tx } from '../db.js';
import {
  REFRESH_COOKIE,
  authenticate,
  clearAuthCookies,
  createSession,
  hashOtp,
  hashPassword,
  issueAccessAndRefresh,
  randomOtp,
  randomToken,
  revokeAllSessions,
  safeEqualHex,
  setAuthCookies,
  sha256,
  verifyPassword,
} from '../auth.js';
import { audit, notifyAdmins } from '../audit.js';
import { bad, conflict, HttpError, normalizeMobile, str, unauthorized } from '../http.js';
import { authLimiter, otpLimiter } from '../middleware.js';
import { sendSms, smsTemplates } from '../sms.js';
import { storePhotoDataUrl } from '../uploads.js';
import { firstZodError, passwordSchema, registrationSchema, correctionSchema } from '../validation.js';

const router = Router();

router.get('/public/config', (_req, res) => {
  res.json({
    appName: 'NILAMBARI TELECALLING CRM',
    smsConfigured: smsConfigured(),
    whatsappConfigured: whatsappConfigured(),
    appUrl: config.appUrl,
  });
});

function publicUser(u: any) {
  return {
    id: u.id,
    role: u.role,
    loginId: u.login_id,
    fullName: u.full_name,
    mobile: u.mobile,
    whatsapp: u.whatsapp,
    email: u.email,
    district: u.district,
    taluka: u.taluka,
    village: u.village,
    address: u.address,
    preferredLanguage: u.preferred_language,
    status: u.status,
    hasPhoto: Boolean(u.photo_path),
  };
}

async function createOtp(c: any, userId: string, mobile: string, purpose: 'REGISTER' | 'SET_PASSWORD'): Promise<string> {
  const code = randomOtp();
  await c.query(
    `UPDATE otp_codes SET consumed_at = now() WHERE mobile = $1 AND purpose = $2 AND consumed_at IS NULL`,
    [mobile, purpose],
  );
  await c.query(
    `INSERT INTO otp_codes(mobile, user_id, purpose, code_hash, expires_at)
     VALUES ($1,$2,$3,$4, now() + ($5 || ' minutes')::interval)`,
    [mobile, userId, purpose, hashOtp(mobile, purpose, code), String(config.otpExpiryMinutes)],
  );
  return code;
}

function devOtpAllowed(): boolean {
  return !config.isProd && !smsConfigured();
}

// ---------------------------------------------------------------------------
// Self registration
// ---------------------------------------------------------------------------
router.post('/register/start', otpLimiter, async (req, res) => {
  const parsed = registrationSchema.safeParse(req.body);
  if (!parsed.success) throw bad(firstZodError(parsed.error), 'VALIDATION_ERROR');
  const data = parsed.data;
  if (data.password !== data.confirmPassword) throw bad('Passwords do not match', 'PASSWORD_MISMATCH');
  const mobile = normalizeMobile(data.mobile);
  const whatsapp = normalizeMobile(data.whatsapp);
  if (!mobile) throw bad('Enter a valid 10-digit Indian mobile number', 'INVALID_MOBILE');
  if (!whatsapp) throw bad('Enter a valid 10-digit WhatsApp number', 'INVALID_WHATSAPP');

  const passwordHash = await hashPassword(data.password);
  const email = str(data.email, 200);

  const result = await tx(null, async (c) => {
    const existing = await one<any>(c, 'SELECT * FROM users WHERE mobile = $1 FOR UPDATE', [mobile]);
    if (existing) {
      if (existing.mobile_verified) {
        throw conflict('This mobile number is already registered. Please log in.', 'MOBILE_EXISTS');
      }
      if (existing.role !== 'CALLER' || existing.status !== 'PENDING') {
        throw conflict('This mobile number is not available for registration.', 'MOBILE_EXISTS');
      }
      // Unverified pending registration: replace it with the fresh form data.
      await c.query('DELETE FROM otp_codes WHERE mobile = $1 AND user_id = $2', [mobile, existing.id]);
      await c.query('DELETE FROM admin_notifications WHERE entity_type = $1 AND entity_id = $2', ['user', existing.id]);
      await c.query('DELETE FROM users WHERE id = $1', [existing.id]);
    }
    const seq = await one<{ code: string }>(c, `SELECT 'NIL-CALL-' || lpad(nextval('caller_code_seq')::text, 4, '0') AS code`);
    const loginId = seq!.code;
    const appSeq = await one<{ no: string }>(c, `SELECT 'NIL-APP-' || lpad(nextval('application_no_seq')::text, 4, '0') AS no`);
    const applicationNo = appSeq!.no;
    const inserted = await one<any>(
      c,
      `INSERT INTO users(role, login_id, application_no, full_name, mobile, whatsapp, email, district, taluka, village, address,
                         preferred_language, password_hash, status, mobile_verified, terms_accepted_at)
       VALUES ('CALLER',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'PENDING',false,now())
       RETURNING *`,
      [
        loginId,
        applicationNo,
        data.fullName,
        mobile,
        whatsapp,
        email,
        data.district,
        data.taluka,
        data.village,
        data.address,
        data.preferredLanguage,
        passwordHash,
      ],
    );
    let photoPath: string | null = null;
    if (data.photoDataUrl) {
      photoPath = await storePhotoDataUrl(inserted.id, data.photoDataUrl);
      await c.query('UPDATE users SET photo_path = $1 WHERE id = $2', [photoPath, inserted.id]);
    }
    const code = await createOtp(c, inserted.id, mobile, 'REGISTER');
    await audit(c, {
      req,
      actorId: inserted.id,
      actorRole: 'CALLER',
      action: 'REGISTER_STARTED',
      entityType: 'user',
      entityId: inserted.id,
      details: { loginId, applicationNo, district: data.district },
    });
    const sms = await sendSms(c, mobile, smsTemplates.otp(code), 'OTP', { VAR1: code });
    return { loginId, applicationNo, userId: inserted.id, sms, code };
  });

  res.status(201).json({
    registrationId: result.userId,
    loginId: result.loginId,
    applicationNo: result.applicationNo,
    otpSent: result.sms.status === 'SENT',
    smsStatus: result.sms.status,
    ...(devOtpAllowed() ? { devOtp: result.code } : {}),
    message: result.sms.status === 'SENT' ? 'OTP sent to your mobile number. Enter it to verify.' : result.sms.configured ? 'OTP could not be sent by SMS. Please try again.' : 'SMS is not configured. OTP was not sent. Contact the administrator.',
  });
});

router.post('/register/verify', otpLimiter, async (req, res) => {
  const mobile = normalizeMobile(req.body?.mobile);
  const otp = str(req.body?.otp, 10);
  if (!mobile) throw bad('Enter a valid mobile number', 'INVALID_MOBILE');
  if (!otp || !/^\d{6}$/.test(otp)) throw bad('Enter the 6-digit OTP', 'INVALID_OTP');

  const result = await tx(null, async (c) => {
    const user = await one<any>(c, 'SELECT * FROM users WHERE mobile = $1 FOR UPDATE', [mobile]);
    if (!user) throw bad('Registration not found for this mobile number', 'NOT_REGISTERED');
    if (user.mobile_verified) throw conflict('Mobile number is already verified', 'ALREADY_VERIFIED');
    if (user.status !== 'PENDING') throw bad('This registration cannot be verified', 'INVALID_STATE');
    const row = await one<any>(
      c,
      `SELECT * FROM otp_codes WHERE mobile = $1 AND purpose = 'REGISTER' AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [mobile],
    );
    if (!row) throw bad('OTP not found. Please request a new OTP.', 'OTP_NOT_FOUND');
    if (new Date(row.expires_at).getTime() < Date.now()) throw bad('OTP expired. Please request a new OTP.', 'OTP_EXPIRED');
    if (row.attempts >= config.otpMaxAttempts) throw bad('Too many wrong attempts. Please request a new OTP.', 'OTP_LOCKED');
    const expected = hashOtp(mobile, 'REGISTER', otp);
    if (!safeEqualHex(row.code_hash, expected)) {
      await c.query('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
      await audit(c, { req, actorId: user.id, actorRole: 'CALLER', action: 'OTP_FAILED', entityType: 'user', entityId: user.id });
      // Return the error so the transaction commits the failed-attempt counter.
      return { error: bad('Incorrect OTP', 'INVALID_OTP') };
    }
    await c.query('UPDATE otp_codes SET consumed_at = now() WHERE id = $1', [row.id]);
    await c.query('UPDATE users SET mobile_verified = true WHERE id = $1', [user.id]);
    await notifyAdmins(
      c,
      'NEW_REGISTRATION',
      `New caller registration ${user.login_id} - ${user.full_name} (${user.district || 'Maharashtra'}) is pending approval.`,
      'user',
      user.id,
    );
    await audit(c, {
      req,
      actorId: user.id,
      actorRole: 'CALLER',
      action: 'REGISTER_VERIFIED',
      entityType: 'user',
      entityId: user.id,
      details: { loginId: user.login_id },
    });
    const sms = await sendSms(c, mobile, smsTemplates.registered(user.login_id), 'REGISTER_CONFIRM');
    return { loginId: user.login_id, applicationNo: user.application_no, sms };
  });
  if ('error' in result) throw result.error;

  res.json({
    verified: true,
    loginId: result.loginId,
    applicationNo: result.applicationNo,
    status: 'PENDING',
    message: `Mobile verified. Your Caller ID is ${result.loginId}. Your account is pending admin approval.`,
  });
});

router.post('/resend-otp', otpLimiter, async (req, res) => {
  const mobile = normalizeMobile(req.body?.mobile);
  if (!mobile) throw bad('Enter a valid mobile number', 'INVALID_MOBILE');
  const result = await tx(null, async (c) => {
    const user = await one<any>(c, 'SELECT * FROM users WHERE mobile = $1 FOR UPDATE', [mobile]);
    if (!user || user.role !== 'CALLER' || user.status !== 'PENDING' || user.mobile_verified) {
      throw bad('No pending registration found for this mobile number', 'NOT_REGISTERED');
    }
    const recent = await one<any>(
      c,
      `SELECT created_at FROM otp_codes WHERE mobile = $1 AND purpose = 'REGISTER' ORDER BY created_at DESC LIMIT 1`,
      [mobile],
    );
    if (recent && Date.now() - new Date(recent.created_at).getTime() < 60_000) {
      throw new HttpError(429, 'OTP_COOLDOWN', 'Please wait 60 seconds before requesting another OTP.');
    }
    const code = await createOtp(c, user.id, mobile, 'REGISTER');
    await audit(c, { req, actorId: user.id, actorRole: 'CALLER', action: 'OTP_RESENT', entityType: 'user', entityId: user.id });
    const sms = await sendSms(c, mobile, smsTemplates.otp(code), 'OTP', { VAR1: code });
    return { sms, code };
  });
  res.json({
    otpSent: result.sms.status === 'SENT',
    smsStatus: result.sms.status,
    ...(devOtpAllowed() ? { devOtp: result.code } : {}),
    message: result.sms.status === 'SENT' ? 'A new OTP has been sent.' : result.sms.configured ? 'OTP could not be sent by SMS. Please try again.' : 'SMS is not configured. OTP was not sent. Contact the administrator.',
  });
});

// ---------------------------------------------------------------------------
// Secure password setup (link sent after admin approval)
// ---------------------------------------------------------------------------
router.post('/set-password', authLimiter, async (req, res) => {
  const token = str(req.body?.token, 200);
  const password = String(req.body?.password ?? '');
  const confirm = String(req.body?.confirmPassword ?? '');
  if (!token) throw bad('Setup token is required', 'TOKEN_REQUIRED');
  const pw = passwordSchema.safeParse(password);
  if (!pw.success) throw bad(pw.error.issues[0].message, 'WEAK_PASSWORD');
  if (password !== confirm) throw bad('Passwords do not match', 'PASSWORD_MISMATCH');
  const hash = await hashPassword(password);
  const tokenHash = sha256(token);

  const result = await tx(null, async (c) => {
    const row = await one<any>(
      c,
      `SELECT pt.*, u.status, u.login_id, u.mobile, u.full_name FROM password_tokens pt
       JOIN users u ON u.id = pt.user_id WHERE pt.token_hash = $1 FOR UPDATE OF pt`,
      [tokenHash],
    );
    if (!row) throw bad('Invalid or expired setup link', 'INVALID_TOKEN');
    if (row.used_at) throw bad('This setup link was already used', 'TOKEN_USED');
    if (new Date(row.expires_at).getTime() < Date.now()) throw bad('This setup link has expired. Ask the admin to resend it.', 'TOKEN_EXPIRED');
    if (row.status !== 'ACTIVE') throw bad('Account is not active', 'ACCOUNT_INACTIVE');
    await c.query('UPDATE users SET password_hash = $1, must_set_password = false WHERE id = $2', [hash, row.user_id]);
    await c.query('UPDATE password_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [row.user_id]);
    await revokeAllSessions(c, row.user_id);
    await audit(c, {
      req,
      actorId: row.user_id,
      actorRole: 'CALLER',
      action: 'PASSWORD_SET',
      entityType: 'user',
      entityId: row.user_id,
    });
    return { loginId: row.login_id, mobile: row.mobile };
  });

  const sms = await tx(null, (c) => sendSms(c, result.mobile, 'NILAMBARI TEAM: Your password has been set successfully. You can now log in with your Login ID.', 'PASSWORD_SET'));
  res.json({ ok: true, loginId: result.loginId, smsStatus: sms.status, message: 'Password set successfully. Please log in.' });
});

router.get('/password-token/check', async (req, res) => {
  const token = str(req.query.token, 200);
  if (!token) throw bad('Token is required', 'TOKEN_REQUIRED');
  const row = await one<any>(
    pool,
    `SELECT pt.used_at, pt.expires_at, u.status, u.login_id FROM password_tokens pt
     JOIN users u ON u.id = pt.user_id WHERE pt.token_hash = $1`,
    [sha256(token)],
  );
  if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now() || row.status !== 'ACTIVE') {
    res.json({ valid: false });
    return;
  }
  res.json({ valid: true, loginId: row.login_id });
});

// ---------------------------------------------------------------------------
// Registration correction (Admin requests correction, caller edits and resubmits)
// ---------------------------------------------------------------------------
router.get('/correction-token/check', async (req, res) => {
  const token = str(req.query.token, 200);
  if (!token) throw bad('Token is required', 'TOKEN_REQUIRED');
  const row = await one<any>(
    pool,
    `SELECT ct.used_at, ct.expires_at, u.status, u.login_id, u.application_no, u.full_name, u.mobile, u.whatsapp,
            u.email, u.district, u.taluka, u.village, u.address, u.preferred_language, u.correction_note
     FROM correction_tokens ct JOIN users u ON u.id = ct.user_id
     WHERE ct.token_hash = $1`,
    [sha256(token)],
  );
  if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now() || row.status !== 'CORRECTION_REQUIRED') {
    res.json({ valid: false });
    return;
  }
  res.json({
    valid: true,
    loginId: row.login_id,
    applicationNo: row.application_no,
    correctionNote: row.correction_note || '',
    profile: {
      fullName: row.full_name,
      mobile: row.mobile,
      whatsapp: row.whatsapp || '',
      email: row.email || '',
      district: row.district || '',
      taluka: row.taluka || '',
      village: row.village || '',
      address: row.address || '',
      preferredLanguage: row.preferred_language || 'mr',
    },
  });
});

router.post('/registration/correct', authLimiter, async (req, res) => {
  const parsed = correctionSchema.safeParse(req.body);
  if (!parsed.success) throw bad(firstZodError(parsed.error), 'VALIDATION_ERROR');
  const data = parsed.data;
  const whatsapp = normalizeMobile(data.whatsapp);
  if (!whatsapp) throw bad('Enter a valid 10-digit WhatsApp number', 'INVALID_WHATSAPP');
  const tokenHash = sha256(data.token);
  const result = await tx(null, async (c) => {
    const row = await one<any>(
      c,
      `SELECT ct.*, u.status, u.login_id, u.application_no, u.mobile FROM correction_tokens ct
       JOIN users u ON u.id = ct.user_id WHERE ct.token_hash = $1 FOR UPDATE OF ct, u`,
      [tokenHash],
    );
    if (!row) throw bad('Invalid or expired correction link', 'INVALID_TOKEN');
    if (row.used_at) throw bad('This correction link was already used', 'TOKEN_USED');
    if (new Date(row.expires_at).getTime() < Date.now()) throw bad('This correction link has expired. Ask the admin to send a new link.', 'TOKEN_EXPIRED');
    if (row.status !== 'CORRECTION_REQUIRED') throw bad('This registration is not awaiting correction', 'INVALID_STATE');
    await c.query(
      `UPDATE users SET full_name=$1, whatsapp=$2, email=$3, district=$4, taluka=$5, village=$6, address=$7,
         preferred_language=$8, status='PENDING', correction_note=NULL, mobile_verified=true
       WHERE id=$9`,
      [data.fullName, whatsapp, str(data.email, 200), data.district, data.taluka, data.village, data.address, data.preferredLanguage, row.user_id],
    );
    await c.query('UPDATE correction_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [row.user_id]);
    await notifyAdmins(
      c,
      'REGISTRATION_CORRECTION_SUBMITTED',
      `Caller registration ${row.application_no || row.login_id} - ${data.fullName} was corrected and resubmitted for approval.`,
      'user',
      row.user_id,
    );
    await audit(c, {
      req,
      actorId: row.user_id,
      actorRole: 'CALLER',
      action: 'CALLER_CORRECTION_SUBMITTED',
      entityType: 'user',
      entityId: row.user_id,
      details: { loginId: row.login_id, applicationNo: row.application_no, district: data.district },
    });
    await sendSms(c, row.mobile, 'NILAMBARI TEAM: Your corrected registration is submitted and pending admin approval.', 'REGISTRATION_CORRECTED');
    return { loginId: row.login_id, applicationNo: row.application_no };
  });
  res.json({ ok: true, ...result, status: 'PENDING', message: 'Correction submitted. Your application is pending admin approval again.' });
});

// ---------------------------------------------------------------------------
// Login / refresh / logout / me
// ---------------------------------------------------------------------------
router.post('/login', authLimiter, async (req, res) => {
  const loginId = str(req.body?.loginId, 100);
  const password = String(req.body?.password ?? '');
  if (!loginId || !password) throw bad('Login ID and password are required', 'VALIDATION_ERROR');

  const user = await one<any>(pool, 'SELECT * FROM users WHERE upper(login_id) = upper($1)', [loginId]);
  const fail = async (reason: string) => {
    await tx(null, (c) =>
      audit(c, { req, actorId: user?.id ?? null, actorRole: user?.role ?? null, action: 'LOGIN_FAILED', entityType: 'user', entityId: user?.id ?? null, details: { loginId, reason } }),
    );
  };

  if (!user) {
    await fail('unknown_login_id');
    throw unauthorized('Invalid Login ID or password', 'INVALID_CREDENTIALS');
  }
  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    await fail('wrong_password');
    throw unauthorized('Invalid Login ID or password', 'INVALID_CREDENTIALS');
  }
  if (user.status === 'BLOCKED') {
    await fail('blocked');
    throw new HttpError(403, 'ACCOUNT_BLOCKED', 'Your account is blocked. Contact the admin.');
  }
  if (user.status !== 'ACTIVE') {
    await fail(`status_${user.status.toLowerCase()}`);
    const messages: Record<string, string> = {
      PENDING: 'Your account is pending admin approval.',
      REJECTED: 'Your registration was rejected. Contact the admin.',
      SUSPENDED: 'Your account is suspended. Contact the admin.',
      CORRECTION_REQUIRED: 'Your registration needs correction. Open the correction link sent by SMS, update your details and resubmit.',
    };
    throw new HttpError(403, `ACCOUNT_${user.status}`, messages[user.status] || 'Account is not active');
  }
  if (!user.mobile_verified) throw new HttpError(403, 'MOBILE_NOT_VERIFIED', 'Verify your mobile number first.');
  if (user.must_set_password) throw new HttpError(403, 'PASSWORD_SETUP_REQUIRED', 'Set your password using the link sent by SMS.');

  const result = await tx(null, async (c) => {
    const tokens = await issueAccessAndRefresh(c, user, req);
    await c.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    await audit(c, { req, actorId: user.id, actorRole: user.role, action: 'LOGIN_SUCCESS', entityType: 'user', entityId: user.id });
    return tokens;
  });
  setAuthCookies(res, result.accessToken, result.refreshToken);
  res.json({ user: publicUser(user) });
});

router.post('/refresh', authLimiter, async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE];
  if (!token) throw unauthorized('No refresh session', 'NO_SESSION');
  const result = await tx(null, async (c) => {
    const session = await one<any>(
      c,
      `SELECT s.*, u.status, u.token_version, u.role, u.mobile_verified, u.must_set_password, u.password_hash, u.login_id
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 FOR UPDATE OF s`,
      [sha256(token)],
    );
    if (!session || session.revoked_at || new Date(session.expires_at).getTime() < Date.now()) {
      throw unauthorized('Session expired. Please log in again.', 'SESSION_EXPIRED');
    }
    if (session.status !== 'ACTIVE' || session.must_set_password || !session.mobile_verified || !session.password_hash) {
      throw unauthorized('Account is not active', 'ACCOUNT_INACTIVE');
    }
    await c.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [session.id]);
    const tokens = await issueAccessAndRefresh(
      c,
      { id: session.user_id, role: session.role, token_version: session.token_version },
      req,
    );
    const user = await one<any>(c, 'SELECT * FROM users WHERE id = $1', [session.user_id]);
    return { ...tokens, user };
  });
  setAuthCookies(res, result.accessToken, result.refreshToken);
  res.json({ user: publicUser(result.user) });
});

router.post('/logout', async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE];
  if (token) {
    await tx(null, async (c) => {
      const session = await one<any>(
        c,
        `SELECT s.id, s.user_id, s.revoked_at, u.role FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 FOR UPDATE OF s`,
        [sha256(token)],
      );
      if (session && !session.revoked_at) {
        await c.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [session.id]);
        await audit(c, {
          req,
          actorId: session.user_id,
          actorRole: session.role,
          action: 'LOGOUT',
          entityType: 'user',
          entityId: session.user_id,
        });
      }
    });
  }
  clearAuthCookies(res);
  res.json({ ok: true });
});

router.get('/me', authenticate, async (req, res) => {
  const user = await one<any>(pool, 'SELECT * FROM users WHERE id = $1', [req.user!.id]);
  if (!user) throw unauthorized();
  res.json({ user: publicUser(user), smsConfigured: smsConfigured() });
});

export default router;
export { publicUser, createOtp };
