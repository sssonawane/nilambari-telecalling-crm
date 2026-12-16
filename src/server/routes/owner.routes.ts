import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config, smsConfigured } from '../config.js';
import { one, query, tx } from '../db.js';
import { audit } from '../audit.js';
import { authenticate, hashPassword, randomToken, requireRole, revokeAllSessions, sha256 } from '../auth.js';
import { bad, conflict, forbidden, normalizeMobile, notFound, str } from '../http.js';
import { ensureSettings } from '../reports.js';
import { sendSms, smsTemplates } from '../sms.js';

const router = Router();
router.use(authenticate, requireRole('OWNER'));

const devLinkAllowed = () => !config.isProd && !smsConfigured();
const devLinkUrl = (req: any, link: string) => link.replace(config.appUrl, `${req.protocol}://${req.get('host')}`);

router.get('/dashboard', async (req, res) => {
  const data = await tx(req.user!, async (c) => {
    const settings = await ensureSettings(c);
    const callers = await one<any>(
      c,
      `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='ACTIVE')::int AS active,
              COUNT(*) FILTER (WHERE status='PENDING')::int AS pending, COUNT(*) FILTER (WHERE status='BLOCKED')::int AS blocked,
              COUNT(*) FILTER (WHERE status='REJECTED')::int AS rejected, COUNT(*) FILTER (WHERE status='SUSPENDED')::int AS suspended
       FROM users WHERE role='CALLER'`,
    );
    const admins = await one<any>(c, `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='ACTIVE')::int AS active FROM users WHERE role='ADMIN'`);
    const ids = await one<any>(
      c,
      `SELECT COUNT(*) FILTER (WHERE status='VERIFIED')::int AS verified, COUNT(*) FILTER (WHERE status='SUBMITTED')::int AS pending FROM id_registrations`,
    );
    const leads = await one<any>(c, `SELECT COUNT(*)::int AS total FROM leads`);
    const calls = await one<any>(c, `SELECT COALESCE(SUM(total_calls),0)::int AS total, COALESCE(SUM(answered_calls),0)::int AS answered FROM daily_reports`);
    const fin = await one<any>(
      c,
      `SELECT (SELECT COALESCE(SUM(amount),0)::float8 FROM commissions) AS earned,
              (SELECT COALESCE(SUM(amount),0)::float8 FROM payments) AS paid`,
    );
    const verified = ids?.verified ?? 0;
    const earned = Math.round((fin?.earned ?? 0) * 100) / 100;
    const paid = Math.round((fin?.paid ?? 0) * 100) / 100;
    return {
      callers: callers || {},
      admins: admins || {},
      verifiedIds: verified,
      pendingIds: ids?.pending ?? 0,
      totalLeads: leads?.total ?? 0,
      totalCalls: calls?.total ?? 0,
      answeredCalls: calls?.answered ?? 0,
      revenue: verified * settings.id_price,
      callerCommission: earned,
      callerCommissionPaid: paid,
      callerCommissionPending: Math.round((earned - paid) * 100) / 100,
      adminAllocation: verified * settings.allocation_admin,
      teamAllocation: verified * settings.allocation_team,
      settings,
    };
  });
  res.json(data);
});

// ---------------------------------------------------------------------------
// Admin accounts (owner only)
// ---------------------------------------------------------------------------
function adminRow(u: any) {
  return {
    id: u.id,
    role: u.role,
    loginId: u.login_id,
    fullName: u.full_name,
    mobile: u.mobile,
    email: u.email,
    status: u.status,
    blockedReason: u.blocked_reason,
    lastLoginAt: u.last_login_at,
    createdAt: u.created_at,
  };
}

router.get('/admins', async (req, res) => {
  const rows = await tx(req.user!, (c) =>
    query<any>(c, `SELECT * FROM users WHERE role IN ('ADMIN','OWNER') ORDER BY role DESC, created_at ASC`),
  );
  res.json({ admins: rows.map(adminRow) });
});

router.post('/admins', async (req, res) => {
  const fullName = str(req.body?.fullName, 120);
  const loginId = (str(req.body?.loginId, 100) || '').toLowerCase();
  const mobile = normalizeMobile(req.body?.mobile);
  const password = String(req.body?.password ?? '');
  const email = str(req.body?.email, 200);
  if (!fullName || fullName.length < 2) throw bad('Full name is required', 'VALIDATION_ERROR');
  if (!/^[a-z0-9][a-z0-9._-]{3,49}$/.test(loginId)) throw bad('Login ID must be 4-50 characters (letters, numbers, . _ -)', 'INVALID_LOGIN_ID');
  if (!mobile) throw bad('Enter a valid 10-digit mobile number', 'INVALID_MOBILE');
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,72}$/.test(password)) throw bad('Password must be at least 8 characters and include a letter and a number', 'WEAK_PASSWORD');
  const hash = await hashPassword(password);
  const admin = await tx(req.user!, async (c) => {
    const dupLogin = await one(c, 'SELECT id FROM users WHERE upper(login_id) = upper($1)', [loginId]);
    if (dupLogin) throw conflict('This Login ID already exists', 'LOGIN_ID_EXISTS');
    const dupMobile = await one(c, 'SELECT id FROM users WHERE mobile = $1', [mobile]);
    if (dupMobile) throw conflict('This mobile number already exists', 'MOBILE_EXISTS');
    const r = await one<any>(
      c,
      `INSERT INTO users(role, login_id, full_name, mobile, email, password_hash, status, mobile_verified, preferred_language)
       VALUES ('ADMIN',$1,$2,$3,$4,$5,'ACTIVE',true,'en') RETURNING *`,
      [loginId, fullName, mobile, email, hash],
    );
    await audit(c, { req, action: 'ADMIN_CREATED', entityType: 'user', entityId: r!.id, details: { loginId } });
    return r!;
  });
  res.status(201).json({ admin: adminRow(admin) });
});

router.post('/admins/:id/block', async (req, res) => {
  const reason = str(req.body?.reason, 500);
  if (!reason) throw bad('Block reason is required', 'REASON_REQUIRED');
  await tx(req.user!, async (c) => {
    const target = await one<any>(c, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!target) throw notFound('Account not found');
    if (target.role === 'OWNER') throw forbidden('The Company Owner account cannot be blocked', 'CANNOT_BLOCK_OWNER');
    if (target.id === req.user!.id) throw bad('You cannot block your own account', 'CANNOT_BLOCK_SELF');
    if (target.status === 'BLOCKED') throw conflict('Account is already blocked', 'ALREADY_BLOCKED');
    await c.query(`UPDATE users SET status='BLOCKED', blocked_reason=$1, blocked_by=$2, blocked_at=now() WHERE id=$3`, [reason, req.user!.id, target.id]);
    await revokeAllSessions(c, target.id);
    await audit(c, { req, action: 'ADMIN_BLOCKED', entityType: 'user', entityId: target.id, details: { reason, loginId: target.login_id } });
  });
  res.json({ ok: true });
});

router.post('/admins/:id/unblock', async (req, res) => {
  await tx(req.user!, async (c) => {
    const target = await one<any>(c, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!target) throw notFound('Account not found');
    if (target.role === 'OWNER') throw forbidden('The Company Owner account cannot be changed here', 'CANNOT_BLOCK_OWNER');
    if (!['BLOCKED', 'SUSPENDED'].includes(target.status)) throw conflict('Account is not blocked', 'INVALID_STATE');
    await c.query(`UPDATE users SET status='ACTIVE', blocked_reason=NULL, blocked_by=NULL, blocked_at=NULL WHERE id=$1`, [target.id]);
    await revokeAllSessions(c, target.id);
    await audit(c, { req, action: 'ADMIN_UNBLOCKED', entityType: 'user', entityId: target.id });
  });
  res.json({ ok: true });
});

router.post('/admins/:id/reset-password-link', async (req, res) => {
  const result = await tx(req.user!, async (c) => {
    const target = await one<any>(c, 'SELECT * FROM users WHERE id = $1 AND role = $2 FOR UPDATE', [req.params.id, 'ADMIN']);
    if (!target) throw notFound('Admin not found');
    if (target.status !== 'ACTIVE') throw conflict('Only an active admin can get a new password link', 'INVALID_STATE');
    const token = randomToken(32);
    await c.query(
      `INSERT INTO password_tokens(user_id, token_hash, expires_at, created_by) VALUES ($1,$2, now() + ($3 || ' hours')::interval, $4)`,
      [target.id, sha256(token), String(config.passwordTokenHours), req.user!.id],
    );
    await c.query('UPDATE users SET must_set_password = true WHERE id = $1', [target.id]);
    await revokeAllSessions(c, target.id);
    await audit(c, { req, action: 'PASSWORD_RESET_LINK_ISSUED', entityType: 'user', entityId: target.id });
    const link = `${config.appUrl}/set-password?token=${token}`;
    const sms = await sendSms(c, target.mobile, smsTemplates.passwordSetup(link), 'PASSWORD_SETUP');
    return { link, sms };
  });
  res.json({ ok: true, smsStatus: result.sms.status, ...(devLinkAllowed() ? { devSetupUrl: devLinkUrl(req, result.link) } : {}) });
});

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
router.get('/settings', async (req, res) => {
  const settings = await tx(req.user!, (c) => ensureSettings(c));
  res.json({ settings });
});

router.put('/settings', async (req, res) => {
  const keys = ['id_price', 'commission_caller', 'allocation_admin', 'allocation_team'] as const;
  const next: Record<string, number> = {};
  for (const k of keys) {
    const n = Math.round(Number(req.body?.[k]) * 100) / 100;
    if (!Number.isFinite(n) || n < 0) throw bad(`Invalid value for ${k}`, 'VALIDATION_ERROR');
    next[k] = n;
  }
  if (next.id_price <= 0) throw bad('ID price must be greater than zero', 'VALIDATION_ERROR');
  const sum = next.commission_caller + next.allocation_admin + next.allocation_team;
  if (Math.abs(sum - next.id_price) > 0.001) {
    throw bad(`Caller commission + Admin allocation + Team allocation must equal the ID price (Rs ${next.id_price})`, 'ALLOCATION_MISMATCH');
  }
  const saved = await tx(req.user!, async (c) => {
    const before = await ensureSettings(c);
    for (const k of keys) {
      await c.query(
        `INSERT INTO app_settings(key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [k, JSON.stringify(next[k]), req.user!.id],
      );
    }
    await audit(c, { req, action: 'SETTINGS_UPDATED', entityType: 'settings', entityId: 'app_settings', details: { before, after: next } });
    return next;
  });
  res.json({ settings: saved });
});

// ---------------------------------------------------------------------------
// Exports and backup info
// ---------------------------------------------------------------------------
router.get('/export', async (req, res) => {
  const data = await tx(req.user!, async (c) => {
    const users = await query<any>(
      c,
      `SELECT id, role, login_id, full_name, mobile, whatsapp, email, district, taluka, village, address,
              preferred_language, status, mobile_verified, rejected_reason, blocked_reason, approved_at, blocked_at, last_login_at, created_at
       FROM users ORDER BY created_at`,
    );
    const tables: Record<string, any[]> = {
      users,
      leads: await query(c, 'SELECT * FROM leads ORDER BY created_at'),
      daily_reports: await query(c, 'SELECT * FROM daily_reports ORDER BY report_date'),
      id_registrations: await query(c, 'SELECT * FROM id_registrations ORDER BY created_at'),
      commissions: await query(c, 'SELECT * FROM commissions ORDER BY created_at'),
      payments: await query(c, 'SELECT * FROM payments ORDER BY created_at'),
      audit_logs: await query(c, 'SELECT * FROM audit_logs ORDER BY id'),
    };
    await audit(c, { req, action: 'OWNER_DATA_EXPORT', entityType: 'export', details: { tables: Object.keys(tables) } });
    return tables;
  });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="nilambari-export-${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify({ exportedAt: new Date().toISOString(), note: 'Password hashes and session tokens are not included. Use npm run backup for a full database backup.', tables: data }, null, 2));
});

router.get('/backups', async (req, res) => {
  const dir = path.resolve(process.env.BACKUP_DIR || './_backups');
  let files: { name: string; size: number; createdAt: string }[] = [];
  if (fs.existsSync(dir)) {
    files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.sql') || f.endsWith('.sql.gz'))
      .map((f) => {
        const st = fs.statSync(path.join(dir, f));
        return { name: f, size: st.size, createdAt: st.mtime.toISOString() };
      })
      .sort((a, b) => (a.name < b.name ? 1 : -1));
  }
  res.json({ backupDir: dir, backups: files, keep: Number(process.env.BACKUP_KEEP) || 7 });
});

export default router;
