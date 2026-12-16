import type { PoolClient } from 'pg';
import { addDays, endOfMonth, startOfMonth, startOfWeek, todayIST } from './http.js';
import { one, query } from './db.js';

export type Period = 'daily' | 'weekly' | 'monthly';

export function periodRange(period: Period, date: string): { from: string; to: string } {
  if (period === 'weekly') {
    const from = startOfWeek(date);
    return { from, to: addDays(from, 6) };
  }
  if (period === 'monthly') {
    return { from: startOfMonth(date), to: endOfMonth(date) };
  }
  return { from: date, to: date };
}

export async function callerBalances(c: PoolClient, callerId: string): Promise<{ earned: number; paid: number; pending: number }> {
  const earnedRow = await one<{ v: number }>(c, 'SELECT COALESCE(SUM(amount),0)::float8 AS v FROM commissions WHERE caller_id = $1', [callerId]);
  const paidRow = await one<{ v: number }>(c, 'SELECT COALESCE(SUM(amount),0)::float8 AS v FROM payments WHERE caller_id = $1', [callerId]);
  const earned = Math.round((earnedRow?.v ?? 0) * 100) / 100;
  const paid = Math.round((paidRow?.v ?? 0) * 100) / 100;
  return { earned, paid, pending: Math.round((earned - paid) * 100) / 100 };
}

export type CallerReport = {
  period: Period;
  from: string;
  to: string;
  totalCalls: number;
  answeredCalls: number;
  notAnsweredCalls: number;
  interestedCustomers: number;
  followUps: number;
  reportedNewLeads: number;
  newLeads: number;
  successfulIds: number;
  leadsUnderAdminProcessing: number;
  kycInProgress: number;
  kycCompleted: number;
  commissionEarnedInPeriod: number;
  commissionPaidInPeriod: number;
  totalCallsLifetime: number;
  totalLeadsLifetime: number;
  totalSuccessfulIdsLifetime: number;
  totalCommission: number;
  paidCommission: number;
  pendingCommission: number;
};

export async function computeCallerReport(c: PoolClient, callerId: string, period: Period, date: string): Promise<CallerReport> {
  const { from, to } = periodRange(period, date);
  const rep = await one<any>(
    c,
    `SELECT COALESCE(SUM(total_calls),0)::int AS total_calls,
            COALESCE(SUM(answered_calls),0)::int AS answered_calls,
            COALESCE(SUM(not_answered_calls),0)::int AS not_answered_calls,
            COALESCE(SUM(interested_customers),0)::int AS interested,
            COALESCE(SUM(follow_ups),0)::int AS follow_ups,
            COALESCE(SUM(new_leads),0)::int AS new_leads
     FROM daily_reports WHERE caller_id = $1 AND report_date BETWEEN $2 AND $3`,
    [callerId, from, to],
  );
  const leads = await one<{ n: number }>(
    c,
    'SELECT COUNT(*)::int AS n FROM leads WHERE caller_id = $1 AND lead_date BETWEEN $2 AND $3',
    [callerId, from, to],
  );
  const ids = await one<{ n: number }>(
    c,
    `SELECT COUNT(*)::int AS n FROM id_registrations
     WHERE caller_id = $1 AND status = 'VERIFIED'
       AND (verified_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2 AND $3`,
    [callerId, from, to],
  );
  const workflow = await one<any>(
    c,
    `SELECT COUNT(*) FILTER (WHERE status IN ('HANDED_TO_ADMIN','KYC_IN_PROGRESS','KYC_COMPLETED','ID_APPLICATION_SUBMITTED'))::int AS under_admin,
            COUNT(*) FILTER (WHERE kyc_status IN ('DOCUMENTS_PENDING','KYC_IN_PROGRESS','KYC_SUBMITTED'))::int AS kyc_in_progress,
            COUNT(*) FILTER (WHERE kyc_status = 'KYC_VERIFIED')::int AS kyc_completed
     FROM leads WHERE caller_id = $1 AND lead_date BETWEEN $2 AND $3`,
    [callerId, from, to],
  );
  const comm = await one<{ v: number }>(
    c,
    `SELECT COALESCE(SUM(amount),0)::float8 AS v FROM commissions
     WHERE caller_id = $1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2 AND $3`,
    [callerId, from, to],
  );
  const paidPeriod = await one<{ v: number }>(
    c,
    'SELECT COALESCE(SUM(amount),0)::float8 AS v FROM payments WHERE caller_id = $1 AND payment_date BETWEEN $2 AND $3',
    [callerId, from, to],
  );
  const life = await one<any>(
    c,
    `SELECT (SELECT COALESCE(SUM(total_calls),0)::int FROM daily_reports WHERE caller_id = $1) AS calls,
            (SELECT COUNT(*)::int FROM leads WHERE caller_id = $1) AS leads,
            (SELECT COUNT(*)::int FROM id_registrations WHERE caller_id = $1 AND status = 'VERIFIED') AS ids`,
    [callerId],
  );
  const bal = await callerBalances(c, callerId);
  return {
    period,
    from,
    to,
    totalCalls: rep?.total_calls ?? 0,
    answeredCalls: rep?.answered_calls ?? 0,
    notAnsweredCalls: rep?.not_answered_calls ?? 0,
    interestedCustomers: rep?.interested ?? 0,
    followUps: rep?.follow_ups ?? 0,
    reportedNewLeads: rep?.new_leads ?? 0,
    newLeads: leads?.n ?? 0,
    successfulIds: ids?.n ?? 0,
    leadsUnderAdminProcessing: workflow?.under_admin ?? 0,
    kycInProgress: workflow?.kyc_in_progress ?? 0,
    kycCompleted: workflow?.kyc_completed ?? 0,
    commissionEarnedInPeriod: Math.round((comm?.v ?? 0) * 100) / 100,
    commissionPaidInPeriod: Math.round((paidPeriod?.v ?? 0) * 100) / 100,
    totalCallsLifetime: life?.calls ?? 0,
    totalLeadsLifetime: life?.leads ?? 0,
    totalSuccessfulIdsLifetime: life?.ids ?? 0,
    totalCommission: bal.earned,
    paidCommission: bal.paid,
    pendingCommission: bal.pending,
  };
}

export function callerReportShareText(name: string, loginId: string, r: CallerReport, lang: 'mr' | 'en' = 'mr'): string {
  const fmt = (d: string) => d.split('-').reverse().join('-');
  const periodLabel =
    lang === 'mr'
      ? r.period === 'daily'
        ? 'दैनिक'
        : r.period === 'weekly'
          ? 'साप्ताहिक'
          : 'मासिक'
      : r.period === 'daily'
        ? 'Daily'
        : r.period === 'weekly'
          ? 'Weekly'
          : 'Monthly';
  if (lang === 'mr') {
    return [
      `*निलंबरी टीम - ${periodLabel} अहवाल*`,
      `नाव: ${name} (${loginId})`,
      `कालावधी: ${fmt(r.from)} ते ${fmt(r.to)}`,
      ``,
      `एकूण कॉल्स: ${r.totalCalls}`,
      `उत्तर दिलेले कॉल्स: ${r.answeredCalls}`,
      `न उत्तर दिलेले: ${r.notAnsweredCalls}`,
      `नवीन लीड्स: ${r.newLeads}`,
      `इंटरेस्टेड ग्राहक: ${r.interestedCustomers}`,
      `फॉलो-अप: ${r.followUps}`,
      `यशस्वी आयडी: ${r.successfulIds}`,
      ``,
      `एकूण कमिशन: ₹${r.totalCommission}`,
      `दिलेले कमिशन: ₹${r.paidCommission}`,
      `बाकी कमिशन: ₹${r.pendingCommission}`,
      ``,
      `Religare DigiPay | NILAMBARI TEAM`,
    ].join('\n');
  }
  return [
    `*NILAMBARI TEAM - ${periodLabel} Report*`,
    `Name: ${name} (${loginId})`,
    `Period: ${fmt(r.from)} to ${fmt(r.to)}`,
    ``,
    `Total Calls: ${r.totalCalls}`,
    `Answered Calls: ${r.answeredCalls}`,
    `Not Answered: ${r.notAnsweredCalls}`,
    `New Leads: ${r.newLeads}`,
    `Interested Customers: ${r.interestedCustomers}`,
    `Follow-ups: ${r.followUps}`,
    `Successful IDs: ${r.successfulIds}`,
    ``,
    `Total Commission: Rs ${r.totalCommission}`,
    `Paid Commission: Rs ${r.paidCommission}`,
    `Pending Commission: Rs ${r.pendingCommission}`,
    ``,
    `Religare DigiPay | NILAMBARI TEAM`,
  ].join('\n');
}

export async function getSettingAmount(c: PoolClient, key: string, fallback: number): Promise<number> {
  const row = await one<{ value: any }>(c, 'SELECT value FROM app_settings WHERE key = $1', [key]);
  const n = Number(row?.value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export async function ensureSettings(c: PoolClient): Promise<Record<string, number>> {
  const rows = await query<{ key: string; value: any }>(c, 'SELECT key, value FROM app_settings');
  const out: Record<string, number> = { id_price: 2100, commission_caller: 500, allocation_admin: 400, allocation_team: 1200 };
  for (const r of rows) {
    const n = Number(r.value);
    if (Number.isFinite(n)) out[r.key] = n;
  }
  return out;
}

export { todayIST };
