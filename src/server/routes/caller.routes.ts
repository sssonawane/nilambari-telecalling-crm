import { Router } from 'express';
import fs from 'node:fs';
import multer from 'multer';
import { config } from '../config.js';
import { one, query, tx } from '../db.js';
import { audit } from '../audit.js';
import { authenticate, hashPassword, requireRole, revokeAllSessions, verifyPassword, clearAuthCookies } from '../auth.js';
import {
  addDays,
  bad,
  conflict,
  forbidden,
  forbidden as forbiddenErr,
  HttpError,
  intOrNull,
  isValidDate,
  normalizeMobile,
  notFound,
  str,
  todayIST,
} from '../http.js';
import { generateReportPdf } from '../pdf.js';
import { buildReceiptPdf, getReceiptData, listPaymentsForCaller } from '../receipts.js';
import { callerBalances, callerReportShareText, computeCallerReport, getSettingAmount, periodRange, type Period } from '../reports.js';
import { getPhotoStream, storePhoto } from '../uploads.js';
import { firstZodError, dailyReportSchema, leadSchema, callerLeadStatuses as callerStatusList, callerEditableLeadStatuses } from '../validation.js';
import { waLink } from '../whatsapp.js';
import { publicUser } from './auth.routes.js';

const router = Router();
router.use(authenticate, requireRole('CALLER'));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.photoMaxSize, files: 1 } });

const callerId = (req: any) => req.user.id as string;

function parseDateOrToday(v: unknown): string {
  if (v === undefined || v === null || v === '') return todayIST();
  if (!isValidDate(v)) throw bad('Invalid date. Use YYYY-MM-DD.', 'INVALID_DATE');
  return v;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
router.get('/dashboard', async (req, res) => {
  const today = todayIST();
  const data = await tx(req.user!, async (c) => {
    const id = callerId(req);
    const repToday = await one<any>(
      c,
      `SELECT COALESCE(SUM(total_calls),0)::int AS calls, COALESCE(SUM(answered_calls),0)::int AS answered
       FROM daily_reports WHERE caller_id = $1 AND report_date = $2`,
      [id, today],
    );
    const repAll = await one<any>(
      c,
      `SELECT COALESCE(SUM(total_calls),0)::int AS calls,
              COALESCE(SUM(answered_calls),0)::int AS answered,
              COALESCE(SUM(interested_customers),0)::int AS interested
       FROM daily_reports WHERE caller_id = $1`,
      [id],
    );
    const leads = await one<any>(
      c,
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE lead_date = $2)::int AS today,
              COUNT(*) FILTER (WHERE status = 'INTERESTED')::int AS interested,
              COUNT(*) FILTER (WHERE status IN ('HANDED_TO_ADMIN','KYC_IN_PROGRESS','KYC_COMPLETED','ID_APPLICATION_SUBMITTED'))::int AS under_admin,
              COUNT(*) FILTER (WHERE kyc_status = 'NOT_STARTED')::int AS kyc_not_started,
              COUNT(*) FILTER (WHERE kyc_status = 'DOCUMENTS_PENDING')::int AS kyc_documents_pending,
              COUNT(*) FILTER (WHERE kyc_status = 'KYC_IN_PROGRESS')::int AS kyc_in_progress,
              COUNT(*) FILTER (WHERE kyc_status = 'KYC_SUBMITTED')::int AS kyc_submitted,
              COUNT(*) FILTER (WHERE kyc_status = 'KYC_VERIFIED')::int AS kyc_verified,
              COUNT(*) FILTER (WHERE kyc_status = 'KYC_REJECTED')::int AS kyc_rejected,
              COUNT(*) FILTER (WHERE id_status IN ('APPLICATION_SUBMITTED','ID_PENDING'))::int AS applications,
              COUNT(*) FILTER (WHERE id_status = 'ID_SUCCESSFUL')::int AS successful,
              COUNT(*) FILTER (WHERE id_status = 'ID_REJECTED')::int AS id_rejected
       FROM leads WHERE caller_id = $1`,
      [id, today],
    );
    const follow = await one<any>(
      c,
      `SELECT COUNT(*) FILTER (WHERE follow_up_date = $2)::int AS today,
              COUNT(*) FILTER (WHERE follow_up_date IS NOT NULL AND follow_up_date <= $2
                AND status NOT IN ('ID_SUCCESSFUL','NOT_INTERESTED','ID_REJECTED') AND kyc_status <> 'KYC_REJECTED')::int AS pending
       FROM leads WHERE caller_id = $1`,
      [id, today],
    );
    const bal = await callerBalances(c, id);
    const hasReportToday = await one(c, 'SELECT 1 FROM daily_reports WHERE caller_id = $1 AND report_date = $2', [id, today]);
    const daily = await computeCallerReport(c, id, 'daily', today);
    const weekly = await computeCallerReport(c, id, 'weekly', today);
    const monthly = await computeCallerReport(c, id, 'monthly', today);
    const perf = (r: any) => ({
      from: r.from,
      to: r.to,
      totalCalls: r.totalCalls,
      leadsGenerated: r.newLeads,
      interestedLeads: r.interestedCustomers,
      followUps: r.followUps,
      successfulIds: r.successfulIds,
      commissionEarned: r.commissionEarnedInPeriod,
      commissionPaid: r.commissionPaidInPeriod,
    });
    return {
      today,
      todayCalls: repToday?.calls ?? 0,
      totalCalls: repAll?.calls ?? 0,
      answeredCalls: repAll?.answered ?? 0,
      newLeads: leads?.total ?? 0,
      newLeadsToday: leads?.today ?? 0,
      leadsGenerated: leads?.total ?? 0,
      interestedCustomers: Math.max(repAll?.interested ?? 0, leads?.interested ?? 0),
      interestedLeads: leads?.interested ?? 0,
      followUpsToday: follow?.today ?? 0,
      followUpsPending: follow?.pending ?? 0,
      leadsUnderAdminProcessing: leads?.under_admin ?? 0,
      kycProgress: {
        NOT_STARTED: leads?.kyc_not_started ?? 0,
        DOCUMENTS_PENDING: leads?.kyc_documents_pending ?? 0,
        KYC_IN_PROGRESS: leads?.kyc_in_progress ?? 0,
        KYC_SUBMITTED: leads?.kyc_submitted ?? 0,
        KYC_VERIFIED: leads?.kyc_verified ?? 0,
        KYC_REJECTED: leads?.kyc_rejected ?? 0,
      },
      successfulIds: leads?.successful ?? 0,
      pendingIdVerification: leads?.applications ?? 0,
      rejectedIds: leads?.id_rejected ?? 0,
      totalCommission: bal.earned,
      paidCommission: bal.paid,
      pendingCommission: bal.pending,
      hasReportToday: Boolean(hasReportToday),
      performance: { daily: perf(daily), weekly: perf(weekly), monthly: perf(monthly) },
    };
  });
  res.json(data);
});

// ---------------------------------------------------------------------------
// Daily call reports
// ---------------------------------------------------------------------------
function parseDailyReport(body: any, existingId?: string) {
  const parsed = dailyReportSchema.safeParse(body);
  if (!parsed.success) throw bad(firstZodError(parsed.error), 'VALIDATION_ERROR');
  const d = parsed.data;
  if (!isValidDate(d.reportDate)) throw bad('Invalid report date. Use YYYY-MM-DD.', 'INVALID_DATE');
  if (d.reportDate > todayIST()) throw bad('Report date cannot be in the future', 'INVALID_DATE');
  if (d.answeredCalls > d.totalCalls) throw bad('Answered calls cannot be more than total calls', 'VALIDATION_ERROR');
  const notAnswered = d.notAnsweredCalls ?? d.totalCalls - d.answeredCalls;
  if (notAnswered !== d.totalCalls - d.answeredCalls) {
    throw bad('Total calls must equal answered calls plus not answered calls', 'VALIDATION_ERROR');
  }
  void existingId;
  return {
    reportDate: d.reportDate,
    totalCalls: d.totalCalls,
    answeredCalls: d.answeredCalls,
    notAnsweredCalls: notAnswered,
    interestedCustomers: d.interestedCustomers ?? 0,
    followUps: d.followUps ?? 0,
    newLeads: d.newLeads ?? 0,
    remarks: str(d.remarks, 2000),
  };
}

router.get('/daily-reports', async (req, res) => {
  const { from, to } = req.query;
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT * FROM daily_reports WHERE caller_id = $1
         AND ($2::date IS NULL OR report_date >= $2::date)
         AND ($3::date IS NULL OR report_date <= $3::date)
       ORDER BY report_date DESC LIMIT 400`,
      [callerId(req), isValidDate(from) ? from : null, isValidDate(to) ? to : null],
    ),
  );
  res.json({ reports: rows });
});

router.post('/daily-reports', async (req, res) => {
  const d = parseDailyReport(req.body);
  const row = await tx(req.user!, async (c) => {
    try {
      const r = await one<any>(
        c,
        `INSERT INTO daily_reports(caller_id, report_date, total_calls, answered_calls, not_answered_calls,
                                  interested_customers, follow_ups, new_leads, remarks)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [callerId(req), d.reportDate, d.totalCalls, d.answeredCalls, d.notAnsweredCalls, d.interestedCustomers, d.followUps, d.newLeads, d.remarks],
      );
      await audit(c, { req, action: 'DAILY_REPORT_CREATED', entityType: 'daily_report', entityId: r!.id, details: { reportDate: d.reportDate } });
      return r!;
    } catch (err: any) {
      if (err?.code === '23505') {
        throw conflict('A daily report already exists for this date. Edit the existing report instead.', 'DUPLICATE_REPORT');
      }
      throw err;
    }
  });
  res.status(201).json({ report: row });
});

router.put('/daily-reports/:id', async (req, res) => {
  const d = parseDailyReport(req.body, req.params.id);
  const row = await tx(req.user!, async (c) => {
    const existing = await one<any>(c, 'SELECT * FROM daily_reports WHERE id = $1 AND caller_id = $2 FOR UPDATE', [req.params.id, callerId(req)]);
    if (!existing) throw notFound('Daily report not found');
    let updated;
    try {
      updated = await one<any>(
        c,
        `UPDATE daily_reports SET report_date=$1, total_calls=$2, answered_calls=$3, not_answered_calls=$4,
           interested_customers=$5, follow_ups=$6, new_leads=$7, remarks=$8
         WHERE id = $9 AND caller_id = $10 RETURNING *`,
        [d.reportDate, d.totalCalls, d.answeredCalls, d.notAnsweredCalls, d.interestedCustomers, d.followUps, d.newLeads, d.remarks, req.params.id, callerId(req)],
      );
    } catch (err: any) {
      if (err?.code === '23505') throw conflict('Another report already exists for this date.', 'DUPLICATE_REPORT');
      throw err;
    }
    const before = {
      reportDate: existing.report_date,
      totalCalls: existing.total_calls,
      answeredCalls: existing.answered_calls,
      notAnsweredCalls: existing.not_answered_calls,
      interestedCustomers: existing.interested_customers,
      followUps: existing.follow_ups,
      newLeads: existing.new_leads,
      remarks: existing.remarks,
    };
    await audit(c, { req, action: 'DAILY_REPORT_UPDATED', entityType: 'daily_report', entityId: existing.id, details: { before, after: d } });
    return updated!;
  });
  res.json({ report: row });
});

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------
const callerLeadStatuses = new Set<string>(callerStatusList);
const callerEditable = new Set<string>(callerEditableLeadStatuses);
const callerStatusMessage =
  'You cannot set this lead status. KYC, ID application and ID statuses are controlled only by Admin.';

router.get('/leads', async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  const q = str(req.query.q, 80);
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT * FROM leads WHERE caller_id = $1
         AND ($2::text IS NULL OR status = $2)
         AND ($3::text IS NULL OR customer_name ILIKE '%' || $3 || '%' OR mobile ILIKE '%' || $3 || '%'
              OR business_name ILIKE '%' || $3 || '%' OR district ILIKE '%' || $3 || '%')
       ORDER BY created_at DESC LIMIT 300`,
      [callerId(req), status, q],
    ),
  );
  res.json({ leads: rows });
});

router.post('/leads', async (req, res) => {
  const parsed = leadSchema.safeParse(req.body);
  if (!parsed.success) throw bad(firstZodError(parsed.error), 'VALIDATION_ERROR');
  const d = parsed.data;
  if (d.consentConfirmed !== true) {
    throw bad('Customer consent is required before submitting lead information.', 'CONSENT_REQUIRED');
  }
  const mobile = normalizeMobile(d.mobile);
  if (!mobile) throw bad('Enter a valid 10-digit customer mobile number', 'INVALID_MOBILE');
  const whatsapp = d.whatsapp ? normalizeMobile(d.whatsapp) : null;
  if (d.whatsapp && !whatsapp) throw bad('Enter a valid WhatsApp number', 'INVALID_WHATSAPP');
  const status = d.status || 'NEW_LEAD';
  if (!callerLeadStatuses.has(status)) throw forbidden(callerStatusMessage, 'STATUS_NOT_ALLOWED');
  const leadDate = d.leadDate ? parseDateOrToday(d.leadDate) : todayIST();
  const followUp = d.followUpDate ? d.followUpDate : null;
  if (followUp && !isValidDate(followUp)) throw bad('Invalid follow-up date', 'INVALID_DATE');

  const row = await tx(req.user!, async (c) => {
    const dup = await one<any>(c, 'SELECT id FROM leads WHERE mobile_normalized = $1', [mobile]);
    if (dup) throw conflict('This mobile number already exists in leads. Duplicate lead is not allowed.', 'DUPLICATE_LEAD');
    try {
      const r = await one<any>(
        c,
        `INSERT INTO leads(caller_id, customer_name, mobile, mobile_normalized, whatsapp, district, taluka,
                           business_name, lead_source, lead_date, status, follow_up_date, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [callerId(req), d.customerName, mobile, mobile, whatsapp, str(d.district, 80), str(d.taluka, 80), str(d.businessName, 160), str(d.leadSource, 80), leadDate, status, followUp, str(d.notes, 2000)],
      );
      await audit(c, { req, action: 'LEAD_CREATED', entityType: 'lead', entityId: r!.id, details: { mobile } });
      return r!;
    } catch (err: any) {
      if (err?.code === '23505') throw conflict('This mobile number already exists in leads. Duplicate lead is not allowed.', 'DUPLICATE_LEAD');
      throw err;
    }
  });
  res.status(201).json({ lead: row });
});

router.put('/leads/:id', async (req, res) => {
  const parsed = leadSchema.partial().safeParse(req.body);
  if (!parsed.success) throw bad(firstZodError(parsed.error), 'VALIDATION_ERROR');
  const d = parsed.data;
  if (d.status !== undefined && !callerLeadStatuses.has(d.status)) {
    throw forbidden(callerStatusMessage, 'STATUS_NOT_ALLOWED');
  }
  const updated = await tx(req.user!, async (c) => {
    const existing = await one<any>(c, 'SELECT * FROM leads WHERE id = $1 AND caller_id = $2 FOR UPDATE', [req.params.id, callerId(req)]);
    if (!existing) throw notFound('Lead not found');
    if (!callerEditable.has(existing.status)) {
      throw conflict('This lead is with Admin for KYC/ID processing and is locked. You can only view its status.', 'LEAD_LOCKED');
    }
    let mobile = existing.mobile_normalized;
    let mobileRaw = existing.mobile;
    if (d.mobile !== undefined) {
      const norm = normalizeMobile(d.mobile);
      if (!norm) throw bad('Enter a valid 10-digit customer mobile number', 'INVALID_MOBILE');
      if (norm !== existing.mobile_normalized) {
        const dup = await one(c, 'SELECT id FROM leads WHERE mobile_normalized = $1 AND id <> $2', [norm, existing.id]);
        if (dup) throw conflict('This mobile number already exists in leads. Duplicate lead is not allowed.', 'DUPLICATE_LEAD');
      }
      mobile = norm;
      mobileRaw = norm;
    }
    let whatsapp = existing.whatsapp;
    if (d.whatsapp !== undefined) {
      whatsapp = d.whatsapp ? normalizeMobile(d.whatsapp) : null;
      if (d.whatsapp && !whatsapp) throw bad('Enter a valid WhatsApp number', 'INVALID_WHATSAPP');
    }
    const followUp = d.followUpDate !== undefined ? d.followUpDate || null : existing.follow_up_date;
    if (followUp && !isValidDate(followUp)) throw bad('Invalid follow-up date', 'INVALID_DATE');
    const leadDate = d.leadDate ? parseDateOrToday(d.leadDate) : existing.lead_date;
    let r;
    try {
      r = await one<any>(
        c,
        `UPDATE leads SET customer_name=$1, mobile=$2, mobile_normalized=$3, whatsapp=$4, district=$5, taluka=$6,
           business_name=$7, lead_source=$8, lead_date=$9, status=$10, follow_up_date=$11, notes=$12
         WHERE id=$13 AND caller_id=$14 RETURNING *`,
        [
          d.customerName ?? existing.customer_name,
          mobileRaw,
          mobile,
          whatsapp,
          d.district !== undefined ? str(d.district, 80) : existing.district,
          d.taluka !== undefined ? str(d.taluka, 80) : existing.taluka,
          d.businessName !== undefined ? str(d.businessName, 160) : existing.business_name,
          d.leadSource !== undefined ? str(d.leadSource, 80) : existing.lead_source,
          leadDate,
          d.status ?? existing.status,
          followUp,
          d.notes !== undefined ? str(d.notes, 2000) : existing.notes,
          existing.id,
          callerId(req),
        ],
      );
    } catch (err: any) {
      if (err?.code === '23505') throw conflict('This mobile number already exists in leads. Duplicate lead is not allowed.', 'DUPLICATE_LEAD');
      throw err;
    }
    await audit(c, { req, action: 'LEAD_UPDATED', entityType: 'lead', entityId: existing.id, details: { before: { status: existing.status, mobile: existing.mobile_normalized }, after: { status: r!.status, mobile: r!.mobile_normalized } } });
    return r!;
  });
  res.json({ lead: updated });
});

// ---------------------------------------------------------------------------
// ID registrations
// ---------------------------------------------------------------------------
router.get('/id-registrations', async (req, res) => {
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT ir.*, l.mobile AS customer_mobile, l.district, l.business_name
       FROM id_registrations ir LEFT JOIN leads l ON l.id = ir.lead_id
       WHERE ir.caller_id = $1 ORDER BY ir.created_at DESC LIMIT 300`,
      [callerId(req)],
    ),
  );
  res.json({ registrations: rows });
});

router.get('/id-status', async (req, res) => {
  const rows = await tx(req.user!, (c) =>
    query<any>(
      c,
      `SELECT id AS lead_id, customer_name, mobile, whatsapp, district, taluka, business_name, lead_date,
              status, kyc_status, kyc_remarks, kyc_updated_at, id_status, id_application_reference,
              id_applied_at, id_verified_at, id_rejection_reason, updated_at
       FROM leads WHERE caller_id = $1 ORDER BY created_at DESC LIMIT 300`,
      [callerId(req)],
    ),
  );
  res.json({ leads: rows });
});

// Callers cannot create or process ID applications. Admin does KYC and ID work.
router.post('/id-registrations', async (_req, _res) => {
  throw forbidden('Only Admin can submit or process ID applications. Callers only generate leads.', 'ID_ADMIN_ONLY');
});

// ---------------------------------------------------------------------------
// Commissions and payments
// ---------------------------------------------------------------------------
router.get('/commissions', async (req, res) => {
  const data = await tx(req.user!, async (c) => {
    const commissions = await query<any>(
      c,
      `SELECT cm.*, ir.customer_name, ir.official_id_reference, ir.verified_at
       FROM commissions cm JOIN id_registrations ir ON ir.id = cm.id_registration_id
       WHERE cm.caller_id = $1 ORDER BY cm.created_at DESC`,
      [callerId(req)],
    );
    const bal = await callerBalances(c, callerId(req));
    return { commissions, ...bal };
  });
  res.json(data);
});

router.get('/payments', async (req, res) => {
  const data = await tx(req.user!, async (c) => {
    const payments = await listPaymentsForCaller(c, callerId(req));
    const bal = await callerBalances(c, callerId(req));
    return { payments, ...bal };
  });
  res.json(data);
});

router.get('/payments/:id/receipt', async (req, res) => {
  const { pdf, data } = await tx(req.user!, (c) => buildReceiptPdf(c, req.params.id, callerId(req)));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${data.receiptNo}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});

router.get('/payments/:id/receipt-share', async (req, res) => {
  const data = await tx(req.user!, (c) => getReceiptData(c, req.params.id, callerId(req)));
  const text = [
    '*NILAMBARI TEAM - COMMISSION PAYMENT RECEIPT*',
    `Receipt No: ${data.receiptNo}`,
    `Date: ${data.paymentDate.split('-').reverse().join('-')}`,
    `Caller: ${data.callerName} (${data.callerLoginId})`,
    `Total Earned: Rs ${data.totalEarned}`,
    `Previously Paid: Rs ${data.previouslyPaid}`,
    `Current Payment: Rs ${data.currentPayment}`,
    `Remaining Balance: Rs ${data.remainingBalance}`,
    `Method: ${data.method === 'UPI' ? 'UPI' : 'Bank Transfer'}`,
    `UTR: ${data.utr || '-'}`,
    `Status: ${data.status}`,
    `Download PDF: ${config.appUrl}/api/caller/payments/${req.params.id}/receipt`,
  ].join('\n');
  res.json({ text, waUrl: waLink(req.user!.mobile, text) });
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
function parsePeriod(v: unknown): Period {
  return v === 'weekly' || v === 'monthly' ? v : 'daily';
}

router.get('/reports', async (req, res) => {
  const period = parsePeriod(req.query.period);
  const date = parseDateOrToday(req.query.date);
  const report = await tx(req.user!, (c) => computeCallerReport(c, callerId(req), period, date));
  res.json({ report });
});

router.get('/reports/share', async (req, res) => {
  const period = parsePeriod(req.query.period);
  const date = parseDateOrToday(req.query.date);
  const report = await tx(req.user!, async (c) => {
    const r = await computeCallerReport(c, callerId(req), period, date);
    const u = await one<any>(c, 'SELECT full_name, login_id, whatsapp, preferred_language FROM users WHERE id = $1', [callerId(req)]);
    const text = callerReportShareText(u.full_name, u.login_id, r, u.preferred_language === 'en' ? 'en' : 'mr');
    return { report: r, text, waUrl: waLink(u.whatsapp, text) };
  });
  res.json(report);
});

router.get('/reports/export', async (req, res) => {
  const period = parsePeriod(req.query.period);
  const date = parseDateOrToday(req.query.date);
  const format = String(req.query.format || 'pdf');
  const result = await tx(req.user!, async (c) => {
    const r = await computeCallerReport(c, callerId(req), period, date);
    const u = await one<any>(c, 'SELECT full_name, login_id FROM users WHERE id = $1', [callerId(req)]);
    const fmtD = (x: string) => x.split('-').reverse().join('-');
    const rows: (string | number)[][] = [
      ['Total Calls', r.totalCalls],
      ['Answered Calls', r.answeredCalls],
      ['Not Answered Calls', r.notAnsweredCalls],
      ['New Leads', r.newLeads],
      ['Interested Customers', r.interestedCustomers],
      ['Follow-ups', r.followUps],
      ['Successful IDs', r.successfulIds],
      ['Leads Under Admin Processing', r.leadsUnderAdminProcessing],
      ['KYC In Progress', r.kycInProgress],
      ['KYC Completed', r.kycCompleted],
      ['Commission Earned (period)', `Rs ${r.commissionEarnedInPeriod}`],
      ['Commission Paid (period)', `Rs ${r.commissionPaidInPeriod}`],
      ['Total Commission (lifetime)', `Rs ${r.totalCommission}`],
      ['Paid Commission (lifetime)', `Rs ${r.paidCommission}`],
      ['Pending Commission', `Rs ${r.pendingCommission}`],
    ];
    const title = `Caller ${period[0].toUpperCase() + period.slice(1)} Report`;
    const subtitle = `${u.full_name} (${u.login_id}) · ${fmtD(r.from)} to ${fmtD(r.to)}`;
    const pdf = await generateReportPdf({ title, subtitle, headers: ['Item', 'Value'], rows });
    const csv = ['Item,Value', ...rows.map((x) => `${x[0]},${x[1]}`)].join('\r\n');
    return { pdf, csv, filename: `nilambari-${period}-report-${date}` };
  });
  sendExport(res, format, result.filename, result.pdf, result.csv);
});

export function sendExport(res: any, format: string, base: string, pdf: Buffer, csv: string) {
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
    res.send(csv);
    return;
  }
  if (format === 'json') {
    res.json({ csv });
    return;
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${base}.pdf"`);
  res.send(pdf);
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
router.get('/profile', async (req, res) => {
  const user = await tx(req.user!, (c) => one<any>(c, 'SELECT * FROM users WHERE id = $1', [callerId(req)]));
  if (!user) throw notFound();
  res.json({ user: publicUser(user) });
});

router.put('/profile', async (req, res) => {
  const fullName = str(req.body?.fullName, 120);
  if (fullName && fullName.length < 2) throw bad('Full name is required', 'VALIDATION_ERROR');
  const email = str(req.body?.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Invalid email', 'VALIDATION_ERROR');
  let whatsapp: string | null | undefined;
  if (req.body?.whatsapp !== undefined && req.body.whatsapp !== '') {
    const w = normalizeMobile(req.body.whatsapp);
    if (!w) throw bad('Enter a valid WhatsApp number', 'INVALID_WHATSAPP');
    whatsapp = w;
  } else if (req.body?.whatsapp === '') {
    whatsapp = null;
  }
  const lang = req.body?.preferredLanguage === 'en' ? 'en' : req.body?.preferredLanguage === 'mr' ? 'mr' : undefined;
  const updated = await tx(req.user!, async (c) => {
    const before = await one<any>(c, 'SELECT * FROM users WHERE id = $1', [callerId(req)]);
    const r = await one<any>(
      c,
      `UPDATE users SET full_name = COALESCE($1, full_name), email = COALESCE($2, email),
         whatsapp = COALESCE($3, whatsapp), district = COALESCE($4, district), taluka = COALESCE($5, taluka),
         village = COALESCE($6, village), address = COALESCE($7, address), preferred_language = COALESCE($8, preferred_language)
       WHERE id = $9 RETURNING *`,
      [fullName, email, whatsapp ?? null, str(req.body?.district, 80), str(req.body?.taluka, 80), str(req.body?.village, 120), str(req.body?.address, 500), lang ?? null, callerId(req)],
    );
    await audit(c, { req, action: 'PROFILE_UPDATED', entityType: 'user', entityId: callerId(req), details: { fields: Object.keys(req.body || {}), before: { fullName: before?.full_name, district: before?.district }, after: { fullName: r!.full_name, district: r!.district } } });
    return r!;
  });
  res.json({ user: publicUser(updated) });
});

router.post('/profile/photo', upload.single('photo'), async (req, res) => {
  const file = (req as any).file as Express.Multer.File | undefined;
  if (!file) throw bad('Photo file is required', 'FILE_REQUIRED');
  const name = await storePhoto(callerId(req), file.buffer);
  const updated = await tx(req.user!, async (c) => {
    const r = await one<any>(c, 'UPDATE users SET photo_path = $1 WHERE id = $2 RETURNING *', [name, callerId(req)]);
    await audit(c, { req, action: 'PROFILE_PHOTO_UPDATED', entityType: 'user', entityId: callerId(req) });
    return r!;
  });
  res.json({ user: publicUser(updated) });
});

router.get('/profile/photo', async (req, res) => {
  const user = await tx(req.user!, (c) => one<any>(c, 'SELECT photo_path FROM users WHERE id = $1', [callerId(req)]));
  const photo = user?.photo_path ? await getPhotoStream(user.photo_path) : null;
  if (!photo) throw notFound('Photo not found');
  res.setHeader('Content-Type', photo.contentType);
  res.setHeader('Cache-Control', 'private, no-cache');
  photo.stream.pipe(res);
});

router.post('/profile/change-password', async (req, res) => {
  const current = String(req.body?.currentPassword ?? '');
  const next = String(req.body?.newPassword ?? '');
  const confirm = String(req.body?.confirmPassword ?? '');
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,72}$/.test(next)) throw bad('Password must be at least 8 characters and include a letter and a number', 'WEAK_PASSWORD');
  if (next !== confirm) throw bad('Passwords do not match', 'PASSWORD_MISMATCH');
  const ok = await tx(req.user!, async (c) => {
    const user = await one<any>(c, 'SELECT password_hash FROM users WHERE id = $1', [callerId(req)]);
    if (!user || !(await verifyPassword(current, user.password_hash))) throw bad('Current password is incorrect', 'INVALID_PASSWORD');
    const hash = await hashPassword(next);
    await c.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, callerId(req)]);
    await revokeAllSessions(c, callerId(req));
    await audit(c, { req, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: callerId(req) });
    return true;
  });
  void ok;
  clearAuthCookies(res);
  res.json({ ok: true, message: 'Password changed. Please log in again.' });
});

export default router;
