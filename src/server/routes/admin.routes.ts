import { Router } from 'express';
import multer from 'multer';
import { config, smsConfigured, whatsappConfigured } from '../config.js';
import { one, query, tx } from '../db.js';
import { audit, notifyAdmins } from '../audit.js';
import { authenticate, randomToken, requireRole, revokeAllSessions, sha256 } from '../auth.js';
import {
  addDays,
  bad,
  conflict,
  forbidden,
  isValidDate,
  normalizeMobile,
  notFound,
  str,
  todayIST,
  toCsv,
} from '../http.js';
import { generateReportPdf } from '../pdf.js';
import { buildReceiptPdf } from '../receipts.js';
import {
  callerBalances,
  computeCallerReport,
  ensureSettings,
  periodRange,
  type Period,
} from '../reports.js';
import { sendSms, smsTemplates } from '../sms.js';
import { deleteKycDocument, getKycStream, getPhotoStream, storeKycDocument } from '../uploads.js';
import { firstZodError, leadSchema, kycStatuses, kycDocTypes } from '../validation.js';
import { sendExport } from './caller.routes.js';
import { publicUser } from './auth.routes.js';

const router = Router();
router.use(authenticate, requireRole('ADMIN', 'OWNER'));

const PAGE_LIMIT = 500;
const devLinkAllowed = () => !smsConfigured();
const devLinkUrl = (req: any, link: string) => link;
const kycUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const KYC_DOC_LABELS: Record<string, string> = {
  CONSENT_FORM: 'Customer Consent Form',
  BUSINESS_PROOF: 'Business Proof',
  ID_PROOF: 'ID Proof',
  ADDRESS_PROOF: 'Address Proof',
  PHOTO: 'Customer Photo',
  OTHER: 'Other Document',
};
/** Lead statuses Admin can set directly from the lead edit form. */
const ADMIN_DIRECT_LEAD_STATUSES = new Set(['NEW_LEAD', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP', 'NOT_INTERESTED', 'HANDED_TO_ADMIN']);

function callerRow(u: any) {
  const earned = Math.round(Number(u.earned || 0) * 100) / 100;
  const paid = Math.round(Number(u.paid || 0) * 100) / 100;
  return {
    id: u.id,
    loginId: u.login_id,
    applicationNo: u.application_no,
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
    mobileVerified: u.mobile_verified,
    mobileVerificationStatus: u.mobile_verification_status || (u.mobile_verified ? 'VERIFIED' : 'PENDING_MANUAL_VERIFICATION'),
    mobileVerifiedAt: u.mobile_verified_at || null,
    mustSetPassword: u.must_set_password,
    blockedReason: u.blocked_reason,
    blockedAt: u.blocked_at,
    rejectedReason: u.rejected_reason,
    correctionNote: u.correction_note,
    correctionRequestedAt: u.correction_requested_at,
    approvedAt: u.approved_at,
    lastLoginAt: u.last_login_at,
    createdAt: u.created_at,
    hasPhoto: Boolean(u.has_photo),
    leadsCount: Number(u.leads_count || 0),
    verifiedIds: Number(u.verified_ids || 0),
    totalCommission: earned,
    paidCommission: paid,
    pendingCommission: Math.round((earned - paid) * 100) / 100,
  };
}

async function createPasswordSetupLink(c: any, req: any, userId: string, action: string) {
  const token = randomToken(32);
  await c.query(
    `INSERT INTO password_tokens(user_id, token_hash, expires_at, created_by)
     VALUES ($1,$2, now() + ($3 || ' hours')::interval, $4)`,
    [userId, sha256(token), String(config.passwordTokenHours), req.user.id],
  );
  return `${config.appUrl}/set-password?token=${token}`;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
router.get('/dashboard', async (req, res) => {
  const today = todayIST();
  const data = await tx(req.user!, async (c) => {
    const settings = await ensureSettings(c);
    const callers = await one<any>(
      c,
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status='PENDING')::int AS pending,
              COUNT(*) FILTER (WHERE status='ACTIVE')::int AS active,
              COUNT(*) FILTER (WHERE status='BLOCKED')::int AS blocked,
              COUNT(*) FILTER (WHERE status='REJECTED')::int AS rejected,
              COUNT(*) FILTER (WHERE status='SUSPENDED')::int AS suspended
       FROM users WHERE role='CALLER'`,
    );
    const ids = await one<any>(
      c,
      `SELECT COUNT(*) FILTER (WHERE status='VERIFIED')::int AS verified,
              COUNT(*) FILTER (WHERE status='SUBMITTED')::int AS pending
       FROM id_registrations`,
    );
    const leads = await one<any>(
      c,
      `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE lead_date = $1)::int AS today FROM leads`,
      [today],
    );
    const calls = await one<any>(
      c,
      `SELECT COALESCE(SUM(total_calls),0)::int AS today_calls, COALESCE(SUM(answered_calls),0)::int AS today_answered
       FROM daily_reports WHERE report_date = $1`,
      [today],
    );
    const fin = await one<any>(
      c,
      `SELECT (SELECT COALESCE(SUM(amount),0)::float8 FROM commissions) AS earned,
              (SELECT COALESCE(SUM(amount),0)::float8 FROM payments) AS paid`,
    );
    const unread = await one<{ n: number }>(c, 'SELECT COUNT(*)::int AS n FROM admin_notifications WHERE read_at IS NULL');
    const wf = await one<any>(
      c,
      `SELECT COUNT(*) FILTER (WHERE status = 'NEW_LEAD')::int AS new_leads,
              COUNT(*) FILTER (WHERE status IN ('HANDED_TO_ADMIN','KYC_IN_PROGRESS','KYC_COMPLETED'))::int AS assigned,
              COUNT(*) FILTER (WHERE status = 'INTERESTED')::int AS interested,
              COUNT(*) FILTER (WHERE kyc_status IN ('DOCUMENTS_PENDING','KYC_IN_PROGRESS','KYC_SUBMITTED'))::int AS kyc_pending,
              COUNT(*) FILTER (WHERE kyc_status = 'DOCUMENTS_PENDING')::int AS documents_pending,
              COUNT(*) FILTER (WHERE kyc_status = 'KYC_VERIFIED')::int AS kyc_completed,
              COUNT(*) FILTER (WHERE id_status IN ('APPLICATION_SUBMITTED','ID_PENDING'))::int AS applications_submitted,
              COUNT(*) FILTER (WHERE id_status = 'ID_SUCCESSFUL')::int AS successful_ids,
              COUNT(*) FILTER (WHERE id_status = 'ID_REJECTED')::int AS rejected_ids,
              COUNT(*) FILTER (WHERE kyc_status = 'KYC_REJECTED')::int AS kyc_rejected
       FROM leads`,
    );
    const callerWiseRows = await query<any>(
      c,
      `SELECT u.id, u.login_id, u.full_name,
              COALESCE(l.successful_ids,0)::int AS successful_ids,
              COALESCE(cm.earned,0)::float8 AS earned,
              COALESCE(pm.paid,0)::float8 AS paid
       FROM users u
       LEFT JOIN (SELECT caller_id, COUNT(*)::int AS successful_ids FROM leads WHERE id_status = 'ID_SUCCESSFUL' GROUP BY caller_id) l ON l.caller_id = u.id
       LEFT JOIN (SELECT caller_id, SUM(amount)::float8 AS earned FROM commissions GROUP BY caller_id) cm ON cm.caller_id = u.id
       LEFT JOIN (SELECT caller_id, SUM(amount)::float8 AS paid FROM payments GROUP BY caller_id) pm ON pm.caller_id = u.id
       WHERE u.role = 'CALLER' AND (COALESCE(l.successful_ids,0) > 0 OR COALESCE(cm.earned,0) > 0)
       ORDER BY successful_ids DESC, earned DESC`,
    );
    const verified = ids?.verified ?? 0;
    const earned = Math.round((fin?.earned ?? 0) * 100) / 100;
    const paid = Math.round((fin?.paid ?? 0) * 100) / 100;
    return {
      today,
      callers: callers || { total: 0, pending: 0, active: 0, blocked: 0, rejected: 0, suspended: 0 },
      leads: leads || { total: 0, today: 0 },
      todayCalls: calls?.today_calls ?? 0,
      todayAnswered: calls?.today_answered ?? 0,
      verifiedIds: verified,
      pendingIds: ids?.pending ?? 0,
      totalRevenue: verified * settings.id_price,
      callerCommission: Math.round(earned * 100) / 100,
      paidCommission: paid,
      pendingCommission: Math.round((earned - paid) * 100) / 100,
      adminAllocation: verified * settings.allocation_admin,
      teamAllocation: verified * settings.allocation_team,
      unreadNotifications: unread?.n ?? 0,
      workflow: {
        newLeads: wf?.new_leads ?? 0,
        assignedForProcessing: wf?.assigned ?? 0,
        interestedCustomers: wf?.interested ?? 0,
        kycPending: wf?.kyc_pending ?? 0,
        documentsPending: wf?.documents_pending ?? 0,
        kycCompleted: wf?.kyc_completed ?? 0,
        kycRejected: wf?.kyc_rejected ?? 0,
        applicationsSubmitted: wf?.applications_submitted ?? 0,
        successfulIds: wf?.successful_ids ?? 0,
        rejectedIds: wf?.rejected_ids ?? 0,
      },
      callerWise: callerWiseRows.map((r) => ({
        callerId: r.login_id,
        name: r.full_name,
        successfulIds: r.successful_ids,
        commissionEarned: Math.round(r.earned * 100) / 100,
        commissionPaid: Math.round(r.paid * 100) / 100,
        pendingCommission: Math.round((r.earned - r.paid) * 100) / 100,
      })),
      settings,
      smsConfigured: smsConfigured(),
      whatsappConfigured: whatsappConfigured(),
    };
  });
  res.json(data);
});

router.get('/meta', (_req, res) => {
  res.json({ smsConfigured: smsConfigured(), whatsappConfigured: whatsappConfigured() });
});

// ---------------------------------------------------------------------------
// Caller management
// ---------------------------------------------------------------------------
router.get('/callers', async (req, res) => {
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  const q = str(req.query.q, 80);
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT u.*, (u.photo_path IS NOT NULL) AS has_photo,
              (SELECT COUNT(*)::int FROM leads l WHERE l.caller_id = u.id) AS leads_count,
              (SELECT COUNT(*)::int FROM id_registrations ir WHERE ir.caller_id = u.id AND ir.status = 'VERIFIED') AS verified_ids,
              COALESCE((SELECT SUM(amount)::float8 FROM commissions cm WHERE cm.caller_id = u.id), 0) AS earned,
              COALESCE((SELECT SUM(amount)::float8 FROM payments p WHERE p.caller_id = u.id), 0) AS paid
       FROM users u
       WHERE u.role = 'CALLER'
         AND ($1::text IS NULL OR u.status = $1)
         AND ($2::text IS NULL OR u.full_name ILIKE '%' || $2 || '%' OR u.login_id ILIKE '%' || $2 || '%'
              OR u.application_no ILIKE '%' || $2 || '%'
              OR u.mobile ILIKE '%' || $2 || '%' OR u.district ILIKE '%' || $2 || '%')
       ORDER BY u.created_at DESC LIMIT ${PAGE_LIMIT}`,
      [status, q],
    ),
  );
  res.json({ callers: rows.map(callerRow) });
});

router.get('/callers/:id', async (req, res) => {
  const data = await tx(req.user!, async (c) => {
    const u = await one<any>(
      c,
      `SELECT u.*, (u.photo_path IS NOT NULL) AS has_photo,
              (SELECT COUNT(*)::int FROM leads l WHERE l.caller_id = u.id) AS leads_count,
              (SELECT COUNT(*)::int FROM id_registrations ir WHERE ir.caller_id = u.id AND ir.status = 'VERIFIED') AS verified_ids,
              COALESCE((SELECT SUM(amount)::float8 FROM commissions cm WHERE cm.caller_id = u.id), 0) AS earned,
              COALESCE((SELECT SUM(amount)::float8 FROM payments p WHERE p.caller_id = u.id), 0) AS paid
       FROM users u WHERE u.id = $1 AND u.role = 'CALLER'`,
      [req.params.id],
    );
    if (!u) throw notFound('Caller not found');
    const payments = await query<any>(c, 'SELECT * FROM payments WHERE caller_id = $1 ORDER BY payment_date DESC, created_at DESC', [u.id]);
    const commissions = await query<any>(
      c,
      `SELECT cm.*, ir.customer_name, ir.official_id_reference, ir.verified_at
       FROM commissions cm JOIN id_registrations ir ON ir.id = cm.id_registration_id
       WHERE cm.caller_id = $1 ORDER BY cm.created_at DESC`,
      [u.id],
    );
    const registrations = await query<any>(
      c,
      `SELECT ir.*, l.mobile AS customer_mobile FROM id_registrations ir LEFT JOIN leads l ON l.id = ir.lead_id
       WHERE ir.caller_id = $1 ORDER BY ir.created_at DESC LIMIT 100`,
      [u.id],
    );
    const daily = await query<any>(c, 'SELECT * FROM daily_reports WHERE caller_id = $1 ORDER BY report_date DESC LIMIT 30', [u.id]);
    const logs = await query<any>(
      c,
      `SELECT a.*, COALESCE(act.full_name, 'System') AS actor_name FROM audit_logs a
       LEFT JOIN users act ON act.id = a.user_id WHERE a.entity_id = $1 ORDER BY a.created_at DESC LIMIT 20`,
      [u.id],
    );
    return { caller: callerRow(u), payments, commissions, registrations, dailyReports: daily, auditLogs: logs };
  });
  res.json(data);
});

router.post('/callers/:id/verify-mobile', async (req, res) => {
  await tx(req.user!, async (c) => {
    const caller = await one<any>(c, 'SELECT * FROM users WHERE id = $1 AND role = $2 FOR UPDATE', [req.params.id, 'CALLER']);
    if (!caller) throw notFound('Caller not found');
    if (caller.mobile_verified) throw conflict('Mobile number is already verified', 'ALREADY_VERIFIED');
    await c.query(
      `UPDATE users SET mobile_verified = true, mobile_verification_status = 'VERIFIED',
         mobile_verified_by = $1, mobile_verified_at = now() WHERE id = $2`,
      [req.user!.id, caller.id],
    );
    await audit(c, {
      req,
      action: 'CALLER_MOBILE_VERIFIED',
      entityType: 'user',
      entityId: caller.id,
      details: { loginId: caller.login_id, method: 'ADMIN_MANUAL' },
    });
  });
  res.json({ ok: true, mobileVerificationStatus: 'VERIFIED', message: 'Mobile number marked verified.' });
});

router.post('/callers/:id/approve', async (req, res) => {
  const result = await tx(req.user!, async (c) => {
    const caller = await one<any>(c, 'SELECT * FROM users WHERE id = $1 AND role = $2 FOR UPDATE', [req.params.id, 'CALLER']);
    if (!caller) throw notFound('Caller not found');
    if (!['PENDING', 'REJECTED', 'CORRECTION_REQUIRED'].includes(caller.status)) throw conflict(`Caller is already ${caller.status}`, 'INVALID_STATE');
    if (!caller.mobile_verified) throw bad('Mobile verification is pending. Admin must mark the mobile number verified before approving.', 'MOBILE_NOT_VERIFIED');
    const link = await createPasswordSetupLink(c, req, caller.id, 'CALLER_APPROVED');
    await c.query(
      `UPDATE users SET status='ACTIVE', must_set_password=true, approved_by=$1, approved_at=now(),
         rejected_reason=NULL, blocked_reason=NULL, blocked_by=NULL, blocked_at=NULL,
         correction_note=NULL, correction_requested_at=NULL, correction_requested_by=NULL WHERE id=$2`,
      [req.user!.id, caller.id],
    );
    await revokeAllSessions(c, caller.id);
    await audit(c, { req, action: 'CALLER_APPROVED', entityType: 'user', entityId: caller.id, details: { loginId: caller.login_id } });
    const sms = await sendSms(c, caller.mobile, smsTemplates.approved(caller.login_id, link), 'ACCOUNT_APPROVED');
    return { loginId: caller.login_id, sms, link };
  });
  res.json({
    ok: true,
    smsStatus: result.sms.status,
    smsConfigured: result.sms.configured,
    ...(devLinkAllowed() ? { devSetupUrl: devLinkUrl(req, result.link) } : {}),
    message: result.sms.status === 'SENT' ? 'Caller approved. SMS with password setup link sent.' : 'Caller approved. SMS provider is not configured, so no SMS was sent.',
  });
});

router.post('/callers/:id/reject', async (req, res) => {
  const reason = str(req.body?.reason, 500);
  if (!reason) throw bad('Rejection reason is required', 'REASON_REQUIRED');
  await tx(req.user!, async (c) => {
    const caller = await one<any>(c, 'SELECT * FROM users WHERE id = $1 AND role = $2 FOR UPDATE', [req.params.id, 'CALLER']);
    if (!caller) throw notFound('Caller not found');
    if (!['PENDING', 'CORRECTION_REQUIRED'].includes(caller.status)) throw conflict(`Only a pending or correction-required caller can be rejected (current: ${caller.status})`, 'INVALID_STATE');
    await c.query(`UPDATE users SET status='REJECTED', rejected_reason=$1, approved_by=$2, approved_at=now() WHERE id=$3`, [reason, req.user!.id, caller.id]);
    await revokeAllSessions(c, caller.id);
    await audit(c, { req, action: 'CALLER_REJECTED', entityType: 'user', entityId: caller.id, details: { reason, loginId: caller.login_id } });
    await sendSms(c, caller.mobile, smsTemplates.rejected(caller.login_id), 'ACCOUNT_REJECTED');
  });
  res.json({ ok: true });
});

router.post('/callers/:id/block', async (req, res) => {
  const reason = str(req.body?.reason, 500);
  if (!reason || reason.length < 2) throw bad('Block reason is required', 'REASON_REQUIRED');
  const result = await tx(req.user!, async (c) => {
    const target = await one<any>(c, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!target) throw notFound('Account not found');
    if (target.role === 'OWNER') throw forbidden('The Company Owner account cannot be blocked', 'CANNOT_BLOCK_OWNER');
    if (target.role === 'ADMIN' && req.user!.role !== 'OWNER') throw forbidden('Only the Company Owner can block an Admin', 'CANNOT_BLOCK_ADMIN');
    if (target.id === req.user!.id) throw bad('You cannot block your own account', 'CANNOT_BLOCK_SELF');
    if (target.status === 'BLOCKED') throw conflict('Account is already blocked', 'ALREADY_BLOCKED');
    await c.query(
      `UPDATE users SET status='BLOCKED', blocked_reason=$1, blocked_by=$2, blocked_at=now() WHERE id=$3`,
      [reason, req.user!.id, target.id],
    );
    await revokeAllSessions(c, target.id);
    await audit(c, {
      req,
      action: target.role === 'CALLER' ? 'CALLER_BLOCKED' : 'ADMIN_BLOCKED',
      entityType: 'user',
      entityId: target.id,
      details: { reason, loginId: target.login_id, targetRole: target.role, previousStatus: target.status },
    });
    const sms = await sendSms(c, target.mobile, smsTemplates.blocked(reason), 'ACCOUNT_BLOCKED');
    return { sms };
  });
  res.json({ ok: true, smsStatus: result.sms.status });
});

router.post('/callers/:id/unblock', async (req, res) => {
  const result = await tx(req.user!, async (c) => {
    const target = await one<any>(c, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!target) throw notFound('Account not found');
    if (!['BLOCKED', 'SUSPENDED'].includes(target.status)) throw conflict('Account is not blocked', 'INVALID_STATE');
    if (target.role === 'ADMIN' && req.user!.role !== 'OWNER') throw forbidden('Only the Company Owner can unblock an Admin', 'CANNOT_BLOCK_ADMIN');
    await c.query(`UPDATE users SET status='ACTIVE', blocked_reason=NULL, blocked_by=NULL, blocked_at=NULL WHERE id=$1`, [target.id]);
    await revokeAllSessions(c, target.id);
    await audit(c, { req, action: target.role === 'CALLER' ? 'CALLER_UNBLOCKED' : 'ADMIN_UNBLOCKED', entityType: 'user', entityId: target.id, details: { loginId: target.login_id, previousReason: target.blocked_reason } });
    const sms = await sendSms(c, target.mobile, smsTemplates.unblocked(), 'ACCOUNT_UNBLOCKED');
    return { sms };
  });
  res.json({ ok: true, smsStatus: result.sms.status });
});

router.post('/callers/:id/request-correction', async (req, res) => {
  const note = str(req.body?.note, 500);
  if (!note || note.length < 2) throw bad('Correction note is required', 'REASON_REQUIRED');
  const result = await tx(req.user!, async (c) => {
    const caller = await one<any>(c, 'SELECT * FROM users WHERE id = $1 AND role = $2 FOR UPDATE', [req.params.id, 'CALLER']);
    if (!caller) throw notFound('Caller not found');
    if (!['PENDING', 'CORRECTION_REQUIRED'].includes(caller.status)) {
      throw conflict('Only a pending or correction-required caller can be asked for correction.', 'INVALID_STATE');
    }
    const token = randomToken(32);
    await c.query(
      `INSERT INTO correction_tokens(user_id, token_hash, expires_at, created_by)
       VALUES ($1,$2, now() + interval '7 days', $3)`,
      [caller.id, sha256(token), req.user!.id],
    );
    await c.query(
      `UPDATE users SET status='CORRECTION_REQUIRED', correction_note=$1, correction_requested_at=now(),
         correction_requested_by=$2 WHERE id=$3`,
      [note, req.user!.id, caller.id],
    );
    await revokeAllSessions(c, caller.id);
    const link = `${config.appUrl}/correct-registration?token=${token}`;
    await audit(c, {
      req,
      action: 'CALLER_CORRECTION_REQUESTED',
      entityType: 'user',
      entityId: caller.id,
      details: { note, loginId: caller.login_id, applicationNo: caller.application_no },
    });
    const sms = await sendSms(
      c,
      caller.mobile,
      `NILAMBARI TEAM: Registration ${caller.application_no || caller.login_id} needs correction. Update your details here: ${link}`,
      'REGISTRATION_CORRECTION',
    );
    return { sms, link, applicationNo: caller.application_no, loginId: caller.login_id };
  });
  res.json({
    ok: true,
    applicationNo: result.applicationNo,
    loginId: result.loginId,
    smsStatus: result.sms.status,
    ...(devLinkAllowed() ? { devCorrectionUrl: devLinkUrl(req, result.link) } : {}),
    message: result.sms.status === 'SENT' ? 'Correction request sent to caller by SMS.' : 'Correction requested. SMS provider is not configured, so no SMS was sent.',
  });
});

router.post('/callers/:id/reset-password-link', async (req, res) => {
  let smsStatus = 'queued';
  try {
    const result = await tx(req.user!, async (c) => {
      const target = await one<any>(c, 'SELECT * FROM users WHERE id = $1 AND role = $2 FOR UPDATE', [req.params.id, 'CALLER']);
      if (!target) throw notFound('Caller not found');
      if (target.status !== 'ACTIVE') throw conflict('Only active callers can get a new password link', 'INVALID_STATE');
      const link = await createPasswordSetupLink(c, req, target.id, 'PASSWORD_RESET_LINK');
      await c.query('UPDATE users SET must_set_password = true WHERE id = $1', [target.id]);
      await revokeAllSessions(c, target.id);
      await audit(c, { req, action: 'PASSWORD_RESET_LINK_ISSUED', entityType: 'user', entityId: target.id });
      const sms = await sendSms(c, target.mobile, smsTemplates.passwordSetup(link), 'PASSWORD_SETUP');
      return { sms, link };
    });
    smsStatus = result.sms?.status ?? 'queued';
    res.json({ ok: true, smsStatus, devSetupUrl: devLinkUrl(req, result.link) });
  } catch (err) {
    console.error('Reset password link error:', err);
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid input' });
  }
});

router.get('/callers/:id/photo', async (req, res) => {
  const u = await tx(req.user!, (c) => one<any>(c, 'SELECT photo_path FROM users WHERE id = $1', [req.params.id]));
  const photo = u?.photo_path ? await getPhotoStream(u.photo_path) : null;
  if (!photo) throw notFound('Photo not found');
  res.setHeader('Content-Type', photo.contentType);
  res.setHeader('Cache-Control', 'private, no-cache');
  photo.stream.pipe(res);
});

// ---------------------------------------------------------------------------
// Leads (all callers)
// ---------------------------------------------------------------------------
router.get('/leads', async (req, res) => {
  const callerId = req.query.callerId ? String(req.query.callerId) : null;
  const status = req.query.status ? String(req.query.status) : null;
  const q = str(req.query.q, 80);
  const from = isValidDate(req.query.from) ? req.query.from : null;
  const to = isValidDate(req.query.to) ? req.query.to : null;
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT l.*, u.full_name AS caller_name, u.login_id AS caller_login_id,
              (SELECT COUNT(*)::int FROM kyc_documents kd WHERE kd.lead_id = l.id) AS kyc_document_count,
              (SELECT ir.id FROM id_registrations ir WHERE ir.lead_id = l.id AND ir.status <> 'REJECTED' ORDER BY ir.created_at DESC LIMIT 1) AS active_registration_id
       FROM leads l JOIN users u ON u.id = l.caller_id
       WHERE ($1::uuid IS NULL OR l.caller_id = $1::uuid)
         AND ($2::text IS NULL OR l.status = $2)
         AND ($3::text IS NULL OR l.customer_name ILIKE '%' || $3 || '%' OR l.mobile ILIKE '%' || $3 || '%'
              OR l.business_name ILIKE '%' || $3 || '%' OR l.district ILIKE '%' || $3 || '%'
              OR u.login_id ILIKE '%' || $3 || '%' OR u.full_name ILIKE '%' || $3 || '%')
         AND ($4::date IS NULL OR l.lead_date >= $4::date)
         AND ($5::date IS NULL OR l.lead_date <= $5::date)
       ORDER BY l.created_at DESC LIMIT ${PAGE_LIMIT}`,
      [callerId, status, q, from, to],
    ),
  );
  res.json({ leads: rows });
});

router.put('/leads/:id', async (req, res) => {
  const parsed = leadSchema.partial().safeParse(req.body);
  if (!parsed.success) throw bad(firstZodError(parsed.error), 'VALIDATION_ERROR');
  const d = parsed.data;
  const updated = await tx(req.user!, async (c) => {
    const existing = await one<any>(c, 'SELECT * FROM leads WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!existing) throw notFound('Lead not found');
    if (d.status !== undefined && d.status !== existing.status && !ADMIN_DIRECT_LEAD_STATUSES.has(d.status)) {
      throw bad('KYC, ID application and ID statuses are changed only through the KYC & ID Processing workflow.', 'STATUS_NOT_ALLOWED');
    }
    let mobile = existing.mobile_normalized;
    if (d.mobile !== undefined) {
      const norm = normalizeMobile(d.mobile);
      if (!norm) throw bad('Invalid mobile number', 'INVALID_MOBILE');
      if (norm !== existing.mobile_normalized) {
        const dup = await one(c, 'SELECT id FROM leads WHERE mobile_normalized = $1 AND id <> $2', [norm, existing.id]);
        if (dup) throw conflict('This mobile number already exists in leads.', 'DUPLICATE_LEAD');
      }
      mobile = norm;
    }
    let whatsapp = existing.whatsapp;
    if (d.whatsapp !== undefined) whatsapp = d.whatsapp ? normalizeMobile(d.whatsapp) : null;
    const followUp = d.followUpDate !== undefined ? d.followUpDate || null : existing.follow_up_date;
    if (followUp && !isValidDate(followUp)) throw bad('Invalid follow-up date', 'INVALID_DATE');
    if (d.leadDate && !isValidDate(d.leadDate)) throw bad('Invalid lead date', 'INVALID_DATE');
    const r = await one<any>(
      c,
      `UPDATE leads SET customer_name=$1, mobile=$2, mobile_normalized=$3, whatsapp=$4, district=$5, taluka=$6,
         business_name=$7, lead_source=$8, lead_date=$9, status=$10, follow_up_date=$11, notes=$12
       WHERE id=$13 RETURNING *`,
      [
        d.customerName ?? existing.customer_name,
        mobile,
        mobile,
        whatsapp,
        d.district !== undefined ? str(d.district, 80) : existing.district,
        d.taluka !== undefined ? str(d.taluka, 80) : existing.taluka,
        d.businessName !== undefined ? str(d.businessName, 160) : existing.business_name,
        d.leadSource !== undefined ? str(d.leadSource, 80) : existing.lead_source,
        d.leadDate ?? existing.lead_date,
        d.status ?? existing.status,
        followUp,
        d.notes !== undefined ? str(d.notes, 2000) : existing.notes,
        existing.id,
      ],
    );
    await audit(c, { req, action: 'LEAD_UPDATED_BY_ADMIN', entityType: 'lead', entityId: existing.id, details: { before: { status: existing.status }, after: { status: r!.status }, callerId: existing.caller_id } });
    return r!;
  });
  res.json({ lead: updated });
});

// ---------------------------------------------------------------------------
// ID registrations and verification
// ---------------------------------------------------------------------------
router.get('/id-registrations', async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  const callerId = req.query.callerId ? String(req.query.callerId) : null;
  const leadId = req.query.leadId ? String(req.query.leadId) : null;
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT ir.*, u.full_name AS caller_name, u.login_id AS caller_login_id, l.mobile AS customer_mobile,
              l.district AS district, l.taluka, l.business_name, l.kyc_status, l.id_status, l.id_rejection_reason,
              v.full_name AS verified_by_name
       FROM id_registrations ir
       JOIN users u ON u.id = ir.caller_id
       LEFT JOIN leads l ON l.id = ir.lead_id
       LEFT JOIN users v ON v.id = ir.verified_by
       WHERE ($1::text IS NULL OR ir.status = $1) AND ($2::uuid IS NULL OR ir.caller_id = $2::uuid)
         AND ($3::uuid IS NULL OR ir.lead_id = $3::uuid)
       ORDER BY ir.created_at DESC LIMIT ${PAGE_LIMIT}`,
      [status, callerId, leadId],
    ),
  );
  res.json({ registrations: rows });
});

// ---------------------------------------------------------------------------
// KYC workflow (Admin only)
// ---------------------------------------------------------------------------
router.put('/leads/:id/kyc', async (req, res) => {
  const kycStatus = String(req.body?.kycStatus || '');
  const remarks = str(req.body?.remarks, 1000);
  if (!(kycStatuses as readonly string[]).includes(kycStatus)) throw bad('Invalid KYC status', 'VALIDATION_ERROR');
  if (kycStatus === 'KYC_REJECTED' && (!remarks || remarks.length < 2)) throw bad('A reason is required when KYC is rejected', 'REASON_REQUIRED');
  const lead = await tx(req.user!, async (c) => {
    const existing = await one<any>(c, 'SELECT * FROM leads WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!existing) throw notFound('Lead not found');
    if (['ID_SUCCESSFUL', 'ID_REJECTED', 'NOT_INTERESTED'].includes(existing.status)) {
      throw conflict('This lead is closed and cannot be updated.', 'LEAD_CLOSED');
    }
    if (requestedVerification(kycStatus)) {
      if (existing.kyc_status === 'NOT_STARTED') {
        throw bad('Start KYC or request documents before marking KYC verified.', 'INVALID_KYC_TRANSITION');
      }
      if (existing.kyc_status === 'KYC_REJECTED') {
        throw bad('Reopen KYC before marking it verified.', 'INVALID_KYC_TRANSITION');
      }
      const docs = await one<{ n: number }>(c, 'SELECT COUNT(*)::int AS n FROM kyc_documents WHERE lead_id = $1', [existing.id]);
      if (!docs || docs.n < 1) throw bad('Upload at least one verified KYC document before marking KYC verified.', 'KYC_DOCUMENTS_REQUIRED');
    }
    let newStatus = existing.status;
    if (kycStatus === 'KYC_VERIFIED') {
      if (!['ID_APPLICATION_SUBMITTED', 'ID_SUCCESSFUL', 'ID_REJECTED'].includes(existing.status)) newStatus = 'KYC_COMPLETED';
    } else if (kycStatus === 'KYC_REJECTED') {
      if (!['ID_APPLICATION_SUBMITTED', 'ID_SUCCESSFUL', 'ID_REJECTED'].includes(existing.status)) newStatus = 'HANDED_TO_ADMIN';
    } else if (['NEW_LEAD', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP', 'HANDED_TO_ADMIN', 'KYC_IN_PROGRESS', 'KYC_COMPLETED'].includes(existing.status)) {
      newStatus = 'KYC_IN_PROGRESS';
    }
    const updated = await one<any>(
      c,
      `UPDATE leads SET kyc_status = $1, kyc_remarks = COALESCE($2, kyc_remarks), kyc_updated_at = now(),
         kyc_verified_at = CASE WHEN $1 = 'KYC_VERIFIED' THEN now() ELSE kyc_verified_at END,
         status = $3, assigned_to = COALESCE(assigned_to, $4)
       WHERE id = $5 RETURNING *`,
      [kycStatus, remarks, newStatus, req.user!.id, existing.id],
    );
    await audit(c, {
      req,
      action: 'KYC_STATUS_UPDATED',
      entityType: 'lead',
      entityId: existing.id,
      details: { before: existing.kyc_status, after: kycStatus, leadStatusBefore: existing.status, leadStatusAfter: newStatus, remarks: remarks ?? undefined, callerId: existing.caller_id },
    });
    return updated!;
  });
  res.json({ lead });
});

router.post('/leads/:id/kyc-documents', kycUpload.single('document'), async (req, res) => {
  const file = (req as any).file as Express.Multer.File | undefined;
  if (!file) throw bad('Document file is required', 'FILE_REQUIRED');
  const docType = String(req.body?.docType || 'OTHER');
  if (!(kycDocTypes as readonly string[]).includes(docType)) throw bad('Invalid document type', 'VALIDATION_ERROR');
  let storedName: string | null = null;
  const doc = await tx(req.user!, async (c) => {
    const lead = await one<any>(c, 'SELECT * FROM leads WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!lead) throw notFound('Lead not found');
    if (['ID_SUCCESSFUL', 'NOT_INTERESTED'].includes(lead.status)) throw conflict('This lead is closed and documents cannot be added.', 'LEAD_CLOSED');
    const stored = await storeKycDocument(file.buffer);
    storedName = stored.storedName;
    const original = str(file.originalname, 200) || `document.${stored.storedName.split('.').pop()}`;
    const r = await one<any>(
      c,
      `INSERT INTO kyc_documents(lead_id, uploaded_by, doc_type, original_name, stored_name, mime_type, size_bytes)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, lead_id, doc_type, original_name, mime_type, size_bytes, created_at`,
      [lead.id, req.user!.id, docType, original, stored.storedName, stored.mime, stored.size],
    );
    await audit(c, {
      req,
      action: 'KYC_DOCUMENT_UPLOADED',
      entityType: 'kyc_document',
      entityId: r!.id,
      details: { leadId: lead.id, docType, originalName: original, mimeType: stored.mime, sizeBytes: stored.size, callerId: lead.caller_id },
    });
    return r!;
  }).catch(async (err) => {
    if (storedName) {
      await deleteKycDocument(storedName);
    }
    throw err;
  });
  res.status(201).json({ document: doc });
});

router.get('/leads/:id/kyc-documents', async (req, res) => {
  const documents = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT kd.id, kd.lead_id, kd.doc_type, kd.original_name, kd.mime_type, kd.size_bytes, kd.created_at,
              u.full_name AS uploaded_by_name
       FROM kyc_documents kd JOIN users u ON u.id = kd.uploaded_by
       WHERE kd.lead_id = $1 ORDER BY kd.created_at DESC`,
      [req.params.id],
    ),
  );
  res.json({ documents, types: kycDocTypes, labels: KYC_DOC_LABELS });
});

router.get('/kyc-documents/:id/download', async (req, res) => {
  const info = await tx(req.user!, async (c) => {
    const doc = await one<any>(
      c,
      `SELECT kd.*, l.caller_id FROM kyc_documents kd JOIN leads l ON l.id = kd.lead_id WHERE kd.id = $1`,
      [req.params.id],
    );
    if (!doc) throw notFound('Document not found');
    const fileStream = await getKycStream(doc.stored_name);
    if (!fileStream) throw notFound('Document file not found');
    await audit(c, {
      req,
      action: 'KYC_DOCUMENT_VIEWED',
      entityType: 'kyc_document',
      entityId: doc.id,
      details: { leadId: doc.lead_id, docType: doc.doc_type, callerId: doc.caller_id },
    });
    return { fileStream, doc };
  });
  const safeName = String(info.doc.original_name || 'kyc-document').replace(/[^a-zA-Z0-9._ -]/g, '_');
  res.setHeader('Content-Type', info.doc.mime_type || info.fileStream.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  info.fileStream.stream.pipe(res);
});

router.delete('/kyc-documents/:id', async (req, res) => {
  const storedName = await tx(req.user!, async (c) => {
    const doc = await one<any>(c, 'SELECT * FROM kyc_documents WHERE id = $1', [req.params.id]);
    if (!doc) throw notFound('Document not found');
    await c.query('DELETE FROM kyc_documents WHERE id = $1', [doc.id]);
    await audit(c, { req, action: 'KYC_DOCUMENT_DELETED', entityType: 'kyc_document', entityId: doc.id, details: { leadId: doc.lead_id, docType: doc.doc_type, originalName: doc.original_name } });
    return doc.stored_name as string;
  });
  await deleteKycDocument(storedName);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// ID application workflow (Admin only)
// ---------------------------------------------------------------------------
router.post('/leads/:id/id-application', async (req, res) => {
  const reference = str(req.body?.applicationReference, 120);
  const applicationDate = req.body?.applicationDate ? String(req.body.applicationDate) : todayIST();
  if (!isValidDate(applicationDate)) throw bad('Invalid application date', 'INVALID_DATE');
  if (applicationDate > todayIST()) throw bad('Application date cannot be in the future', 'INVALID_DATE');
  const paymentStatus = req.body?.paymentStatus ? String(req.body.paymentStatus) : 'PENDING';
  if (!['PENDING', 'PAID'].includes(paymentStatus)) throw bad('Invalid customer payment status', 'VALIDATION_ERROR');
  const idStatus = req.body?.idStatus ? String(req.body.idStatus) : 'APPLICATION_SUBMITTED';
  if (!['APPLICATION_SUBMITTED', 'ID_PENDING'].includes(idStatus)) throw bad('Invalid ID status', 'VALIDATION_ERROR');
  const result = await tx(req.user!, async (c) => {
    const lead = await one<any>(c, 'SELECT * FROM leads WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!lead) throw notFound('Lead not found');
    if (lead.kyc_status !== 'KYC_VERIFIED') throw bad('KYC must be verified before submitting an ID application.', 'KYC_NOT_VERIFIED');
    if (lead.status === 'ID_SUCCESSFUL') throw conflict('This lead already has a successful ID.', 'ALREADY_VERIFIED');
    if (lead.status === 'NOT_INTERESTED') throw conflict('This lead is closed.', 'LEAD_CLOSED');
    if (['APPLICATION_SUBMITTED', 'ID_PENDING', 'ID_SUCCESSFUL'].includes(lead.id_status)) {
      throw conflict('An ID application already exists for this lead.', 'DUPLICATE_ID_REGISTRATION');
    }
    const active = await one(c, `SELECT id FROM id_registrations WHERE lead_id = $1 AND status <> 'REJECTED'`, [lead.id]);
    if (active) throw conflict('An ID application already exists for this lead.', 'DUPLICATE_ID_REGISTRATION');
    const settings = await ensureSettings(c);
    let reg;
    try {
      reg = await one<any>(
        c,
        `INSERT INTO id_registrations(customer_name, caller_id, lead_id, application_date, payment_status, id_amount, status, official_id_reference)
         VALUES ($1,$2,$3,$4,$5,$6,'SUBMITTED',$7) RETURNING *`,
        [lead.customer_name, lead.caller_id, lead.id, applicationDate, paymentStatus, settings.id_price, reference],
      );
    } catch (err: any) {
      if (err?.code === '23505') throw conflict('An ID application already exists for this lead.', 'DUPLICATE_ID_REGISTRATION');
      throw err;
    }
    await c.query(
      `UPDATE leads SET id_status = $1, status = 'ID_APPLICATION_SUBMITTED',
         id_application_reference = COALESCE($2, id_application_reference), id_rejection_reason = NULL,
         id_applied_at = now(), assigned_to = COALESCE(assigned_to, $3)
       WHERE id = $4`,
      [idStatus, reference, req.user!.id, lead.id],
    );
    await audit(c, {
      req,
      action: 'ID_APPLICATION_CREATED',
      entityType: 'id_registration',
      entityId: reg!.id,
      details: { leadId: lead.id, callerId: lead.caller_id, applicationReference: reference, idStatus },
    });
    const updatedLead = await one<any>(c, 'SELECT * FROM leads WHERE id = $1', [lead.id]);
    return { registration: reg!, lead: updatedLead };
  });
  res.status(201).json({ ...result, idStatus });
});

router.put('/id-registrations/:id/application', async (req, res) => {
  const reference = req.body?.officialApplicationReference !== undefined ? str(req.body.officialApplicationReference, 120) : undefined;
  const idStatus = req.body?.idStatus ? String(req.body.idStatus) : undefined;
  if (idStatus !== undefined && !['APPLICATION_SUBMITTED', 'ID_PENDING'].includes(idStatus)) {
    throw bad('ID status must be APPLICATION_SUBMITTED or ID_PENDING', 'VALIDATION_ERROR');
  }
  if (reference === undefined && idStatus === undefined) throw bad('Provide an application reference or ID status', 'VALIDATION_ERROR');
  if (reference !== undefined && (!reference || reference.length < 2)) throw bad('Official application reference is required', 'REFERENCE_REQUIRED');
  const result = await tx(req.user!, async (c) => {
    const reg = await one<any>(c, 'SELECT * FROM id_registrations WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!reg) throw notFound('ID application not found');
    if (reg.status !== 'SUBMITTED') throw conflict('Only an active submitted application can be updated.', 'INVALID_STATE');
    const leadBefore = reg.lead_id ? await one<any>(c, 'SELECT * FROM leads WHERE id = $1 FOR UPDATE', [reg.lead_id]) : null;
    const updated = await one<any>(
      c,
      `UPDATE id_registrations SET official_id_reference = COALESCE($1, official_id_reference) WHERE id = $2 RETURNING *`,
      [reference ?? null, reg.id],
    );
    let lead = null;
    if (reg.lead_id) {
      lead = await one<any>(
        c,
        `UPDATE leads SET id_application_reference = COALESCE($1, id_application_reference),
           id_status = COALESCE($2, id_status), assigned_to = COALESCE(assigned_to, $3)
         WHERE id = $4 RETURNING *`,
        [reference ?? null, idStatus ?? null, req.user!.id, reg.lead_id],
      );
    }
    await audit(c, {
      req,
      action: 'ID_APPLICATION_UPDATED',
      entityType: 'id_registration',
      entityId: reg.id,
      details: {
        leadId: reg.lead_id,
        callerId: reg.caller_id,
        referenceBefore: reg.official_id_reference,
        referenceAfter: updated!.official_id_reference,
        idStatusBefore: leadBefore?.id_status,
        idStatusAfter: lead?.id_status,
      },
    });
    return { registration: updated, lead };
  });
  res.json(result);
});

router.post('/id-registrations/:id/verify', async (req, res) => {
  const reference = str(req.body?.officialIdReference, 120);
  if (!reference || reference.length < 2) throw bad('Official ID reference is required', 'REFERENCE_REQUIRED');
  const paymentStatus = req.body?.paymentStatus ? String(req.body.paymentStatus) : null;
  if (paymentStatus && !['PENDING', 'PAID'].includes(paymentStatus)) throw bad('Invalid payment status', 'VALIDATION_ERROR');
  const result = await tx(req.user!, async (c) => {
    const reg = await one<any>(c, 'SELECT * FROM id_registrations WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!reg) throw notFound('ID registration not found');
    if (reg.status === 'VERIFIED') throw conflict('This ID registration is already verified', 'ALREADY_VERIFIED');
    if (reg.status !== 'SUBMITTED') throw conflict('Only a submitted ID registration can be verified', 'INVALID_STATE');
    const lead = reg.lead_id ? await one<any>(c, 'SELECT * FROM leads WHERE id = $1 FOR UPDATE', [reg.lead_id]) : null;
    if (lead && lead.caller_id !== reg.caller_id) {
      throw conflict('The ID application does not match the original lead caller.', 'CALLER_MISMATCH');
    }
    if (lead && lead.kyc_status !== 'KYC_VERIFIED') {
      throw bad('KYC must be verified before marking the ID successful.', 'KYC_NOT_VERIFIED');
    }
    if (lead && lead.id_status === 'ID_SUCCESSFUL') throw conflict('This lead already has a successful ID', 'ALREADY_VERIFIED');
    const existingComm = await one(c, 'SELECT id FROM commissions WHERE id_registration_id = $1', [reg.id]);
    if (existingComm) throw conflict('Commission already exists for this ID registration', 'DUPLICATE_COMMISSION');
    const settings = await ensureSettings(c);
    const amount = settings.commission_caller || 500;
    const updated = await one<any>(
      c,
      `UPDATE id_registrations SET status='VERIFIED', official_id_reference=$1, verified_by=$2, verified_at=now(),
         payment_status = COALESCE($3, payment_status) WHERE id=$4 RETURNING *`,
      [reference, req.user!.id, paymentStatus, reg.id],
    );
    let commission;
    try {
      commission = await one<any>(
        c,
        'INSERT INTO commissions(caller_id, id_registration_id, amount, created_by) VALUES ($1,$2,$3,$4) RETURNING *',
        [reg.caller_id, reg.id, amount, req.user!.id],
      );
    } catch (err: any) {
      if (err?.code === '23505') throw conflict('Commission already exists for this ID registration', 'DUPLICATE_COMMISSION');
      throw err;
    }
    let updatedLead = null;
    if (lead) {
      updatedLead = await one<any>(
        c,
        `UPDATE leads SET status='ID_SUCCESSFUL', id_status='ID_SUCCESSFUL', id_application_reference=$1,
           id_verified_at=now(), id_rejection_reason=NULL, kyc_verified_at=COALESCE(kyc_verified_at, now()),
           assigned_to=COALESCE(assigned_to,$2)
         WHERE id=$3 RETURNING *`,
        [reference, req.user!.id, lead.id],
      );
    }
    await audit(c, {
      req,
      action: 'ID_VERIFIED',
      entityType: 'id_registration',
      entityId: reg.id,
      details: { callerId: reg.caller_id, leadId: reg.lead_id, officialIdReference: reference },
    });
    await audit(c, {
      req,
      action: 'COMMISSION_GENERATED',
      entityType: 'commission',
      entityId: commission!.id,
      details: { callerId: reg.caller_id, leadId: reg.lead_id, idRegistrationId: reg.id, amount },
    });
    return { registration: updated, lead: updatedLead, commission };
  });
  res.json(result);
});

router.post('/id-registrations/:id/reject', async (req, res) => {
  const reason = str(req.body?.reason, 500);
  if (!reason || reason.length < 2) throw bad('Rejection reason is required', 'REASON_REQUIRED');
  const result = await tx(req.user!, async (c) => {
    const row = await one<any>(c, 'SELECT * FROM id_registrations WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!row) throw notFound('ID registration not found');
    if (row.status !== 'SUBMITTED') throw conflict('Only a submitted ID registration can be rejected', 'INVALID_STATE');
    const updated = await one<any>(
      c,
      `UPDATE id_registrations SET status='REJECTED', rejection_reason=$1, verified_by=$2, verified_at=now() WHERE id=$3 RETURNING *`,
      [reason, req.user!.id, row.id],
    );
    let lead = null;
    if (row.lead_id) {
      lead = await one<any>(
        c,
        `UPDATE leads SET status='ID_REJECTED', id_status='ID_REJECTED', id_rejection_reason=$1,
           assigned_to=COALESCE(assigned_to,$2)
         WHERE id=$3 RETURNING *`,
        [reason, req.user!.id, row.lead_id],
      );
    }
    await audit(c, { req, action: 'ID_REJECTED', entityType: 'id_registration', entityId: row.id, details: { reason, leadId: row.lead_id, callerId: row.caller_id } });
    return { registration: updated, lead };
  });
  res.json(result);
});

function requestedVerification(s: string): boolean {
  return s === 'KYC_VERIFIED';
}

// ---------------------------------------------------------------------------
// Commissions
// ---------------------------------------------------------------------------
router.get('/commissions', async (req, res) => {
  const callerId = req.query.callerId ? String(req.query.callerId) : null;
  const data = await tx(req.user!, async (c) => {
    const commissions = await query<any>(
      c,
      `SELECT cm.*, u.full_name AS caller_name, u.login_id AS caller_login_id,
              ir.customer_name, ir.official_id_reference, ir.verified_at
       FROM commissions cm JOIN users u ON u.id = cm.caller_id
       JOIN id_registrations ir ON ir.id = cm.id_registration_id
       WHERE ($1::uuid IS NULL OR cm.caller_id = $1::uuid)
       ORDER BY cm.created_at DESC LIMIT ${PAGE_LIMIT}`,
      [callerId],
    );
    const totals = await one<any>(
      c,
      `SELECT (SELECT COALESCE(SUM(amount),0)::float8 FROM commissions WHERE ($1::uuid IS NULL OR caller_id = $1::uuid)) AS earned,
              (SELECT COALESCE(SUM(amount),0)::float8 FROM payments WHERE ($1::uuid IS NULL OR caller_id = $1::uuid)) AS paid`,
      [callerId],
    );
    const earned = Math.round((totals?.earned ?? 0) * 100) / 100;
    const paid = Math.round((totals?.paid ?? 0) * 100) / 100;
    return { commissions, earned, paid, pending: Math.round((earned - paid) * 100) / 100 };
  });
  res.json(data);
});

router.put('/commissions/:id', async (req, res) => {
  const amount = Number(req.body?.amount);
  const reason = str(req.body?.reason, 500);
  if (!Number.isFinite(amount) || amount <= 0) throw bad('Commission amount must be greater than zero', 'VALIDATION_ERROR');
  if (!reason || reason.length < 3) throw bad('A reason is required for a commission change', 'REASON_REQUIRED');
  const updated = await tx(req.user!, async (c) => {
    const row = await one<any>(c, 'SELECT * FROM commissions WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!row) throw notFound('Commission not found');
    const settings = await ensureSettings(c);
    if (amount > settings.id_price) throw bad('Commission cannot exceed the ID price', 'VALIDATION_ERROR');
    const paid = await one<{ v: number }>(c, 'SELECT COALESCE(SUM(amount),0)::float8 AS v FROM payments WHERE caller_id = $1', [row.caller_id]);
    const otherEarned = await one<{ v: number }>(c, 'SELECT COALESCE(SUM(amount),0)::float8 AS v FROM commissions WHERE caller_id = $1 AND id <> $2', [row.caller_id, row.id]);
    if ((otherEarned?.v ?? 0) + amount < (paid?.v ?? 0)) throw bad('This change would make paid commission greater than earned commission', 'EXCEEDS_PAID');
    const r = await one<any>(c, 'UPDATE commissions SET amount = $1 WHERE id = $2 RETURNING *', [amount, row.id]);
    await audit(c, { req, action: 'COMMISSION_CHANGED', entityType: 'commission', entityId: row.id, details: { before: Number(row.amount), after: amount, reason, callerId: row.caller_id } });
    return r!;
  });
  res.json({ commission: updated });
});

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------
router.get('/payments', async (req, res) => {
  const callerId = req.query.callerId ? String(req.query.callerId) : null;
  const from = isValidDate(req.query.from) ? req.query.from : null;
  const to = isValidDate(req.query.to) ? req.query.to : null;
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT p.*, u.full_name AS caller_name, u.login_id AS caller_login_id, r.full_name AS recorded_by_name
       FROM payments p JOIN users u ON u.id = p.caller_id LEFT JOIN users r ON r.id = p.recorded_by
       WHERE ($1::uuid IS NULL OR p.caller_id = $1::uuid)
         AND ($2::date IS NULL OR p.payment_date >= $2::date)
         AND ($3::date IS NULL OR p.payment_date <= $3::date)
       ORDER BY p.created_at DESC LIMIT ${PAGE_LIMIT}`,
      [callerId, from, to],
    ),
  );
  res.json({ payments: rows });
});

router.post('/payments', async (req, res) => {
  const callerId = str(req.body?.callerId, 60);
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  const paymentDate = isValidDate(req.body?.paymentDate) ? req.body.paymentDate : todayIST();
  if (req.body?.paymentDate && !isValidDate(req.body.paymentDate)) throw bad('Invalid payment date', 'INVALID_DATE');
  const method = String(req.body?.method || '');
  const utr = str(req.body?.utrReference, 100);
  const remarks = str(req.body?.remarks, 500);
  if (!callerId) throw bad('Caller is required', 'VALIDATION_ERROR');
  if (!Number.isFinite(amount) || amount <= 0) throw bad('Payment amount must be greater than zero', 'VALIDATION_ERROR');
  if (!['UPI', 'BANK_TRANSFER'].includes(method)) throw bad('Payment method must be UPI or BANK_TRANSFER', 'VALIDATION_ERROR');
  if (paymentDate > todayIST()) throw bad('Payment date cannot be in the future', 'INVALID_DATE');

  const result = await tx(req.user!, async (c) => {
    const caller = await one<any>(c, 'SELECT * FROM users WHERE id = $1 AND role = $2 FOR UPDATE', [callerId, 'CALLER']);
    if (!caller) throw notFound('Caller not found');
    const balances = await callerBalances(c, caller.id);
    if (amount > balances.pending + 0.001) {
      throw bad(`Payment exceeds pending commission. Pending amount is Rs ${balances.pending.toFixed(2)}`, 'EXCEEDS_PENDING');
    }
    if (utr) {
      const dupUtr = await one(c, 'SELECT receipt_no FROM payments WHERE lower(utr_reference) = lower($1)', [utr]);
      if (dupUtr) throw conflict('This UTR / transaction reference is already recorded.', 'DUPLICATE_PAYMENT');
    }
    const dup = await one(
      c,
      `SELECT receipt_no FROM payments WHERE caller_id = $1 AND amount = $2 AND payment_date = $3 AND method = $4
         AND COALESCE(lower(utr_reference), '') = COALESCE(lower($5), '')`,
      [caller.id, amount, paymentDate, method, utr],
    );
    if (dup) throw conflict('An identical payment entry already exists.', 'DUPLICATE_PAYMENT');
    const seq = await one<{ no: string }>(c, `SELECT 'NIL-PAY-' || lpad(nextval('receipt_no_seq')::text, 6, '0') AS no`);
    const payment = await one<any>(
      c,
      `INSERT INTO payments(receipt_no, caller_id, amount, payment_date, method, utr_reference, remarks, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [seq!.no, caller.id, amount, paymentDate, method, utr, remarks, req.user!.id],
    );
    await audit(c, {
      req,
      action: 'PAYMENT_RECORDED',
      entityType: 'payment',
      entityId: payment!.id,
      details: { receiptNo: seq!.no, callerId: caller.id, callerLoginId: caller.login_id, amount, method, utr: utr || null, paymentDate },
    });
    const sms = await sendSms(c, caller.mobile, smsTemplates.payment(amount, seq!.no), 'PAYMENT_CONFIRM');
    const after = await callerBalances(c, caller.id);
    return { payment, balances: after, sms };
  });
  res.status(201).json({
    payment: result.payment,
    balances: result.balances,
    smsStatus: result.sms.status,
    receiptUrl: `/api/admin/payments/${result.payment.id}/receipt`,
  });
});

router.put('/payments/:id', async (req, res) => {
  const remarks = req.body?.remarks !== undefined ? str(req.body.remarks, 500) : undefined;
  const utr = req.body?.utrReference !== undefined ? str(req.body.utrReference, 100) : undefined;
  const paymentDate = req.body?.paymentDate;
  if (paymentDate !== undefined && !isValidDate(paymentDate)) throw bad('Invalid payment date', 'INVALID_DATE');
  const updated = await tx(req.user!, async (c) => {
    const row = await one<any>(c, 'SELECT * FROM payments WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!row) throw notFound('Payment not found');
    if (utr && utr !== row.utr_reference) {
      const dup = await one(c, 'SELECT id FROM payments WHERE lower(utr_reference) = lower($1) AND id <> $2', [utr, row.id]);
      if (dup) throw conflict('This UTR / transaction reference is already recorded.', 'DUPLICATE_PAYMENT');
    }
    const r = await one<any>(
      c,
      `UPDATE payments SET remarks = COALESCE($1, remarks), utr_reference = COALESCE($2, utr_reference),
         payment_date = COALESCE($3, payment_date) WHERE id = $4 RETURNING *`,
      [remarks ?? null, utr ?? null, paymentDate ?? null, row.id],
    );
    await audit(c, { req, action: 'PAYMENT_MODIFIED', entityType: 'payment', entityId: row.id, details: { before: { remarks: row.remarks, utr: row.utr_reference, date: row.payment_date }, after: { remarks: r!.remarks, utr: r!.utr_reference, date: r!.payment_date } } });
    return r!;
  });
  res.json({ payment: updated });
});

router.get('/payments/:id/receipt', async (req, res) => {
  const { pdf, data } = await tx(req.user!, (c) => buildReceiptPdf(c, req.params.id));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${data.receiptNo}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
function fmtD(d: string) {
  return d ? d.split('-').reverse().join('-') : '';
}

async function respondReport(
  res: any,
  opts: { title: string; subtitle?: string; headers: string[]; rows: (string | number)[][]; summary?: [string, string][]; format: string; filename: string },
) {
  const csv = toCsv(opts.headers, opts.rows);
  const pdf = await generateReportPdf({ title: opts.title, subtitle: opts.subtitle, headers: opts.headers, rows: opts.rows, summary: opts.summary });
  sendExport(res, opts.format, opts.filename, pdf, csv);
}

function rangeFromQuery(q: any): { from: string; to: string } {
  const today = todayIST();
  const from = isValidDate(q.from) ? q.from : `${today.slice(0, 7)}-01`;
  const to = isValidDate(q.to) ? q.to : today;
  return from <= to ? { from, to } : { from: to, to: from };
}

router.get('/reports/callers', async (req, res) => {
  const { from, to } = rangeFromQuery(req.query);
  const callerId = req.query.callerId ? String(req.query.callerId) : null;
  const format = String(req.query.format || 'json');
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT u.id, u.login_id, u.full_name, COALESCE(u.district,'-') AS district, u.status,
              COALESCE(r.total_calls,0)::int AS total_calls, COALESCE(r.answered_calls,0)::int AS answered_calls,
              COALESCE(r.interested,0)::int AS interested, COALESCE(r.follow_ups,0)::int AS follow_ups,
              COALESCE(l.leads,0)::int AS leads, COALESCE(v.ids,0)::int AS ids,
              COALESCE(cm.earned,0)::float8 AS earned, COALESCE(pm.paid,0)::float8 AS paid,
              COALESCE(cm_all.earned_all,0)::float8 AS earned_all, COALESCE(pm_all.paid_all,0)::float8 AS paid_all
       FROM users u
       LEFT JOIN (SELECT caller_id, SUM(total_calls) total_calls, SUM(answered_calls) answered_calls,
                         SUM(interested_customers) interested, SUM(follow_ups) follow_ups
                  FROM daily_reports WHERE report_date BETWEEN $1 AND $2 GROUP BY caller_id) r ON r.caller_id = u.id
       LEFT JOIN (SELECT caller_id, COUNT(*) leads FROM leads WHERE lead_date BETWEEN $1 AND $2 GROUP BY caller_id) l ON l.caller_id = u.id
       LEFT JOIN (SELECT caller_id, COUNT(*) ids FROM id_registrations
                  WHERE status='VERIFIED' AND (verified_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2 GROUP BY caller_id) v ON v.caller_id = u.id
       LEFT JOIN (SELECT caller_id, SUM(amount) earned FROM commissions
                  WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2 GROUP BY caller_id) cm ON cm.caller_id = u.id
       LEFT JOIN (SELECT caller_id, SUM(amount) paid FROM payments WHERE payment_date BETWEEN $1 AND $2 GROUP BY caller_id) pm ON pm.caller_id = u.id
       LEFT JOIN (SELECT caller_id, SUM(amount) earned_all FROM commissions GROUP BY caller_id) cm_all ON cm_all.caller_id = u.id
       LEFT JOIN (SELECT caller_id, SUM(amount) paid_all FROM payments GROUP BY caller_id) pm_all ON pm_all.caller_id = u.id
       WHERE u.role = 'CALLER' AND ($3::uuid IS NULL OR u.id = $3::uuid)
       ORDER BY ids DESC, earned DESC, u.login_id`,
      [from, to, callerId],
    ),
  );
  const out = rows.map((r) => ({
    callerId: r.login_id,
    name: r.full_name,
    district: r.district,
    status: r.status,
    totalCalls: r.total_calls,
    answeredCalls: r.answered_calls,
    interested: r.interested,
    followUps: r.follow_ups,
    newLeads: r.leads,
    successfulIds: r.ids,
    commissionEarned: Math.round(r.earned * 100) / 100,
    commissionPaid: Math.round(r.paid * 100) / 100,
    totalCommission: Math.round(r.earned_all * 100) / 100,
    totalPaid: Math.round(r.paid_all * 100) / 100,
    pendingCommission: Math.round((r.earned_all - r.paid_all) * 100) / 100,
  }));
  if (format === 'json') {
    res.json({ from, to, callers: out });
    return;
  }
  await respondReport(res, {
    title: 'Caller Performance Report',
    subtitle: `Period: ${fmtD(from)} to ${fmtD(to)}`,
    headers: ['Caller', 'Name', 'District', 'Calls', 'Answered', 'Leads', 'IDs', 'Earned', 'Paid', 'Pending'],
    rows: out.map((r) => [r.callerId, r.name, r.district, r.totalCalls, r.answeredCalls, r.newLeads, r.successfulIds, r.commissionEarned, r.commissionPaid, r.pendingCommission]),
    summary: [
      ['Total Callers', String(out.length)],
      ['Total Calls', String(out.reduce((s, r) => s + r.totalCalls, 0))],
      ['Total Leads', String(out.reduce((s, r) => s + r.newLeads, 0))],
      ['Successful IDs', String(out.reduce((s, r) => s + r.successfulIds, 0))],
      ['Commission Earned (period)', `Rs ${out.reduce((s, r) => s + r.commissionEarned, 0).toFixed(2)}`],
      ['Commission Paid (period)', `Rs ${out.reduce((s, r) => s + r.commissionPaid, 0).toFixed(2)}`],
    ],
    format,
    filename: `nilambari-caller-performance-${from}_${to}`,
  });
});

router.get('/reports/district', async (req, res) => {
  const { from, to } = rangeFromQuery(req.query);
  const format = String(req.query.format || 'json');
  const [leadRows, idRows] = await tx(req.user!, (c) =>
    Promise.all([
      query<any>(
        c,
        `SELECT COALESCE(NULLIF(district,''), 'Unknown') AS district, COUNT(*)::int AS leads,
                COUNT(*) FILTER (WHERE status='INTERESTED')::int AS interested,
                COUNT(*) FILTER (WHERE status='ID_SUCCESSFUL')::int AS successful
         FROM leads WHERE lead_date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY leads DESC`,
        [from, to],
      ),
      query<any>(
        c,
        `SELECT COALESCE(NULLIF(l.district,''), 'Unknown') AS district, COUNT(*)::int AS verified
         FROM id_registrations ir LEFT JOIN leads l ON l.id = ir.lead_id
         WHERE ir.status='VERIFIED' AND (ir.verified_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2 GROUP BY 1`,
        [from, to],
      ),
    ]),
  );
  const map = new Map<string, any>();
  for (const r of leadRows) map.set(r.district, { district: r.district, leads: r.leads, interested: r.interested, successful: r.successful, verifiedIds: 0 });
  for (const r of idRows) {
    const cur = map.get(r.district) || { district: r.district, leads: 0, interested: 0, successful: 0, verifiedIds: 0 };
    cur.verifiedIds = r.verified;
    map.set(r.district, cur);
  }
  const out = [...map.values()].sort((a, b) => b.verifiedIds - a.verifiedIds || b.leads - a.leads);
  if (format === 'json') {
    res.json({ from, to, districts: out });
    return;
  }
  await respondReport(res, {
    title: 'District-wise Performance Report',
    subtitle: `Period: ${fmtD(from)} to ${fmtD(to)}`,
    headers: ['District', 'Leads', 'Interested', 'Verified IDs'],
    rows: out.map((r) => [r.district, r.leads, r.interested, r.verifiedIds]),
    format,
    filename: `nilambari-district-report-${from}_${to}`,
  });
});

router.get('/reports/sales', async (req, res) => {
  const { from, to } = rangeFromQuery(req.query);
  const period: Period = req.query.period === 'weekly' || req.query.period === 'monthly' ? req.query.period : 'daily';
  const format = String(req.query.format || 'json');
  const data = await tx(req.user!, async (c) => {
    const settings = await ensureSettings(c);
    const daily = await query<any>(
      c,
      `SELECT d::date::text AS day,
              (SELECT COUNT(*)::int FROM id_registrations ir WHERE ir.status='VERIFIED'
                 AND (ir.verified_at AT TIME ZONE 'Asia/Kolkata')::date = d::date) AS ids,
              (SELECT COALESCE(SUM(amount),0)::float8 FROM payments p WHERE p.payment_date = d::date) AS paid,
              (SELECT COALESCE(SUM(amount),0)::float8 FROM commissions cm
                 WHERE (cm.created_at AT TIME ZONE 'Asia/Kolkata')::date = d::date) AS commission
       FROM generate_series($1::date, $2::date, '1 day') d ORDER BY d`,
      [from, to],
    );
    const buckets = new Map<string, { bucket: string; ids: number; sales: number; commission: number; paid: number }>();
    for (const r of daily) {
      const bucket = periodRange(period, r.day).from;
      const b = buckets.get(bucket) || { bucket, ids: 0, sales: 0, commission: 0, paid: 0 };
      b.ids += r.ids;
      b.sales += r.ids * settings.id_price;
      b.commission += r.commission;
      b.paid += r.paid;
      buckets.set(bucket, b);
    }
    const rows = [...buckets.values()];
    return {
      settings,
      rows: rows.map((r) => ({
        bucket: r.bucket,
        verifiedIds: r.ids,
        sales: r.sales,
        adminAllocation: r.ids * settings.allocation_admin,
        teamAllocation: r.ids * settings.allocation_team,
        callerCommission: Math.round(r.commission * 100) / 100,
        paymentsPaid: Math.round(r.paid * 100) / 100,
      })),
    };
  });
  if (format === 'json') {
    res.json({ from, to, period, rows: data.rows, settings: data.settings });
    return;
  }
  await respondReport(res, {
    title: `${period[0].toUpperCase() + period.slice(1)} Sales Report`,
    subtitle: `Period: ${fmtD(from)} to ${fmtD(to)}`,
    headers: ['Date', 'Verified IDs', 'Sales (Rs)', 'Admin (Rs)', 'Team (Rs)', 'Commission (Rs)', 'Paid (Rs)'],
    rows: data.rows.map((r) => [fmtD(r.bucket), r.verifiedIds, r.sales, r.adminAllocation, r.teamAllocation, r.callerCommission, r.paymentsPaid]),
    summary: [
      ['Total Verified IDs', String(data.rows.reduce((s, r) => s + r.verifiedIds, 0))],
      ['Total Sales', `Rs ${data.rows.reduce((s, r) => s + r.sales, 0)}`],
      ['Total Caller Commission', `Rs ${data.rows.reduce((s, r) => s + r.callerCommission, 0).toFixed(2)}`],
      ['Total Paid', `Rs ${data.rows.reduce((s, r) => s + r.paymentsPaid, 0).toFixed(2)}`],
    ],
    format,
    filename: `nilambari-${period}-sales-${from}_${to}`,
  });
});

router.get('/reports/commissions', async (req, res) => {
  const { from, to } = rangeFromQuery(req.query);
  const format = String(req.query.format || 'json');
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT cm.id, cm.amount, cm.created_at, u.full_name, u.login_id, ir.customer_name, ir.official_id_reference
       FROM commissions cm JOIN users u ON u.id = cm.caller_id JOIN id_registrations ir ON ir.id = cm.id_registration_id
       WHERE (cm.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2
       ORDER BY cm.created_at DESC`,
      [from, to],
    ),
  );
  if (format === 'json') {
    res.json({ from, to, commissions: rows, total: rows.reduce((s, r) => s + Number(r.amount), 0) });
    return;
  }
  await respondReport(res, {
    title: 'Commission Report',
    subtitle: `Period: ${fmtD(from)} to ${fmtD(to)}`,
    headers: ['Date', 'Caller ID', 'Caller', 'Customer', 'ID Reference', 'Amount (Rs)'],
    rows: rows.map((r) => [fmtD(String(r.created_at).slice(0, 10)), r.login_id, r.full_name, r.customer_name, r.official_id_reference || '-', Number(r.amount)]),
    summary: [['Total Commission', `Rs ${rows.reduce((s, r) => s + Number(r.amount), 0).toFixed(2)}`]],
    format,
    filename: `nilambari-commission-report-${from}_${to}`,
  });
});

router.get('/reports/payments', async (req, res) => {
  const { from, to } = rangeFromQuery(req.query);
  const format = String(req.query.format || 'json');
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT p.*, u.full_name, u.login_id FROM payments p JOIN users u ON u.id = p.caller_id
       WHERE p.payment_date BETWEEN $1 AND $2 ORDER BY p.payment_date DESC`,
      [from, to],
    ),
  );
  if (format === 'json') {
    res.json({ from, to, payments: rows, total: rows.reduce((s, r) => s + Number(r.amount), 0) });
    return;
  }
  await respondReport(res, {
    title: 'Payment Report',
    subtitle: `Period: ${fmtD(from)} to ${fmtD(to)}`,
    headers: ['Date', 'Receipt No', 'Caller ID', 'Caller', 'Method', 'UTR', 'Amount (Rs)'],
    rows: rows.map((r) => [fmtD(String(r.payment_date).slice(0, 10)), r.receipt_no, r.login_id, r.full_name, r.method, r.utr_reference || '-', Number(r.amount)]),
    summary: [['Total Paid', `Rs ${rows.reduce((s, r) => s + Number(r.amount), 0).toFixed(2)}`]],
    format,
    filename: `nilambari-payment-report-${from}_${to}`,
  });
});

router.get('/reports/pending-payments', async (req, res) => {
  const format = String(req.query.format || 'json');
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT u.login_id, u.full_name, u.mobile, u.district,
              COALESCE(cm.earned,0)::float8 AS earned, COALESCE(pm.paid,0)::float8 AS paid
       FROM users u
       LEFT JOIN (SELECT caller_id, SUM(amount) earned FROM commissions GROUP BY caller_id) cm ON cm.caller_id = u.id
       LEFT JOIN (SELECT caller_id, SUM(amount) paid FROM payments GROUP BY caller_id) pm ON pm.caller_id = u.id
       WHERE u.role='CALLER' AND COALESCE(cm.earned,0) - COALESCE(pm.paid,0) > 0.001
       ORDER BY earned - paid DESC`,
    ),
  );
  const out = rows.map((r) => ({
    loginId: r.login_id,
    name: r.full_name,
    mobile: r.mobile,
    district: r.district || '-',
    earned: Math.round(r.earned * 100) / 100,
    paid: Math.round(r.paid * 100) / 100,
    pending: Math.round((r.earned - r.paid) * 100) / 100,
  }));
  if (format === 'json') {
    res.json({ callers: out, totalPending: Math.round(out.reduce((s, r) => s + r.pending, 0) * 100) / 100 });
    return;
  }
  await respondReport(res, {
    title: 'Pending Payment Report',
    subtitle: `As on ${fmtD(todayIST())}`,
    headers: ['Caller ID', 'Name', 'Mobile', 'District', 'Earned (Rs)', 'Paid (Rs)', 'Pending (Rs)'],
    rows: out.map((r) => [r.loginId, r.name, r.mobile, r.district, r.earned, r.paid, r.pending]),
    summary: [['Total Pending', `Rs ${out.reduce((s, r) => s + r.pending, 0).toFixed(2)}`]],
    format,
    filename: `nilambari-pending-payments-${todayIST()}`,
  });
});

router.get('/reports/blocked', async (req, res) => {
  const format = String(req.query.format || 'json');
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT u.login_id, u.full_name, u.mobile, u.district, u.status, u.blocked_reason, u.blocked_at,
              b.full_name AS blocked_by_name, b.login_id AS blocked_by_login
       FROM users u LEFT JOIN users b ON b.id = u.blocked_by
       WHERE u.role='CALLER' AND u.status IN ('BLOCKED','SUSPENDED') ORDER BY u.blocked_at DESC NULLS LAST`,
    ),
  );
  if (format === 'json') {
    res.json({ callers: rows });
    return;
  }
  await respondReport(res, {
    title: 'Blocked Caller Report',
    subtitle: `As on ${fmtD(todayIST())}`,
    headers: ['Caller ID', 'Name', 'Mobile', 'Reason', 'Blocked On', 'Blocked By'],
    rows: rows.map((r) => [r.login_id, r.full_name, r.mobile, r.blocked_reason || '-', r.blocked_at ? new Date(r.blocked_at).toISOString().slice(0, 10) : '-', r.blocked_by_name || '-']),
    format,
    filename: `nilambari-blocked-callers-${todayIST()}`,
  });
});

// ---------------------------------------------------------------------------
// Audit, notifications, messages
// ---------------------------------------------------------------------------
router.get('/audit', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const action = str(req.query.action, 80);
  const from = isValidDate(req.query.from) ? req.query.from : null;
  const to = isValidDate(req.query.to) ? req.query.to : null;
  const userId = str(req.query.userId, 60);
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT a.*, u.full_name AS actor_name, u.login_id AS actor_login_id
       FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
       WHERE ($1::text IS NULL OR a.action = $1)
         AND ($2::date IS NULL OR (a.created_at AT TIME ZONE 'Asia/Kolkata')::date >= $2::date)
         AND ($3::date IS NULL OR (a.created_at AT TIME ZONE 'Asia/Kolkata')::date <= $3::date)
         AND ($4::uuid IS NULL OR a.user_id = $4::uuid)
       ORDER BY a.created_at DESC, a.id DESC LIMIT $5 OFFSET $6`,
      [action, from, to, userId, limit, offset],
    ),
  );
  res.json({ logs: rows });
});

router.get('/notifications', async (req, res) => {
  const data = await tx(req.user!, async (c) => {
    const notifications = await query<any>(c, 'SELECT * FROM admin_notifications ORDER BY created_at DESC LIMIT 100');
    const unread = await one<{ n: number }>(c, 'SELECT COUNT(*)::int AS n FROM admin_notifications WHERE read_at IS NULL');
    return { notifications, unread: unread?.n ?? 0 };
  });
  res.json(data);
});

router.post('/notifications/read', async (req, res) => {
  const id = req.body?.id ? Number(req.body.id) : null;
  await tx(req.user!, (c) =>
    id ? c.query('UPDATE admin_notifications SET read_at = now() WHERE id = $1 AND read_at IS NULL', [id]) : c.query('UPDATE admin_notifications SET read_at = now() WHERE read_at IS NULL'),
  );
  res.json({ ok: true });
});

router.get('/messages', async (_req, res) => {
  const rows = await tx(_req.user!, (c) => query<any>(c, 'SELECT * FROM message_queue ORDER BY created_at DESC LIMIT 100'));
  res.json({ messages: rows, smsConfigured: smsConfigured(), whatsappConfigured: whatsappConfigured() });
});

// Admin: individual caller report
router.get('/callers/:id/report', async (req, res) => {
  const period: Period = req.query.period === 'weekly' || req.query.period === 'monthly' ? req.query.period : 'daily';
  const date = isValidDate(req.query.date) ? req.query.date : todayIST();
  const format = String(req.query.format || 'json');
  const report = await tx(req.user!, (c) => computeCallerReport(c, req.params.id, period, date));
  if (format === 'json') {
    res.json({ report });
    return;
  }
  const fmtD = (x: string) => x.split('-').reverse().join('-');
  const pairs: [string, string][] = [
    ['Total Calls', String(report.totalCalls)],
    ['Answered Calls', String(report.answeredCalls)],
    ['Not Answered Calls', String(report.notAnsweredCalls)],
    ['New Leads', String(report.newLeads)],
    ['Interested Customers', String(report.interestedCustomers)],
    ['Follow-ups', String(report.followUps)],
    ['Successful IDs', String(report.successfulIds)],
    ['Total Commission', `Rs ${report.totalCommission}`],
    ['Paid Commission', `Rs ${report.paidCommission}`],
    ['Pending Commission', `Rs ${report.pendingCommission}`],
  ];
  const csv = toCsv(['Item', 'Value'], pairs.map((p) => [p[0], p[1]]));
  const pdf = await generateReportPdf({
    title: `Caller ${period} report`,
    subtitle: `Period: ${fmtD(report.from)} to ${fmtD(report.to)}`,
    headers: ['Item', 'Value'],
    rows: pairs,
  });
  sendExport(res, format, `nilambari-caller-report-${req.params.id}-${period}-${date}`, pdf, csv);
});

export { publicUser, addDays, notifyAdmins };
export default router;
