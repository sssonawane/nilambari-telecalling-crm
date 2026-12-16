import type { PoolClient } from 'pg';
import { one, query } from './db.js';
import { generateReceiptPdf, type ReceiptData } from './pdf.js';
import { notFound } from './http.js';

/**
 * Build receipt data for a recorded payment.
 * When callerId is given, the payment must belong to that caller (IDOR guard).
 */
export async function getReceiptData(c: PoolClient, paymentId: string, callerId?: string): Promise<ReceiptData & { caller_id: string }> {
  const payment = await one<any>(
    c,
    `SELECT p.*, u.full_name, u.login_id
     FROM payments p JOIN users u ON u.id = p.caller_id
     WHERE p.id = $1 ${callerId ? 'AND p.caller_id = $2' : ''}`,
    callerId ? [paymentId, callerId] : [paymentId],
  );
  if (!payment) throw notFound('Payment not found');
  const totals = await one<{ earned: number; prior: number }>(
    c,
    `SELECT
       (SELECT COALESCE(SUM(amount),0)::float8 FROM commissions WHERE caller_id = $1) AS earned,
       (SELECT COALESCE(SUM(amount),0)::float8 FROM payments
         WHERE caller_id = $1 AND (payment_date < $3 OR (payment_date = $3 AND (created_at < $4 OR (created_at = $4 AND id <= $2))))) AS prior`,
    [payment.caller_id, payment.id, payment.payment_date, payment.created_at],
  );
  const totalEarned = Math.round((totals?.earned ?? 0) * 100) / 100;
  const previouslyPaid = Math.round((totals?.prior ?? 0) * 100) / 100;
  const current = Math.round(Number(payment.amount) * 100) / 100;
  const remaining = Math.round((totalEarned - previouslyPaid - current) * 100) / 100;
  const receiptDate = typeof payment.payment_date === 'string' ? payment.payment_date.slice(0, 10) : new Date(payment.payment_date).toISOString().slice(0, 10);
  return {
    caller_id: payment.caller_id,
    receiptNo: payment.receipt_no,
    paymentDate: receiptDate,
    callerName: payment.full_name,
    callerLoginId: payment.login_id,
    totalEarned,
    previouslyPaid,
    currentPayment: current,
    remainingBalance: Math.max(0, remaining),
    method: payment.method,
    utr: payment.utr_reference || '',
    remarks: payment.remarks || '',
    status: remaining <= 0 ? 'FULLY PAID' : 'PARTIALLY PAID',
  };
}

export async function buildReceiptPdf(c: PoolClient, paymentId: string, callerId?: string): Promise<{ pdf: Buffer; data: ReceiptData }> {
  const data = await getReceiptData(c, paymentId, callerId);
  const pdf = await generateReceiptPdf(data);
  return { pdf, data };
}

export async function listPaymentsForCaller(c: PoolClient, callerId: string): Promise<any[]> {
  return query<any>(
    c,
    `SELECT p.* FROM payments p WHERE p.caller_id = $1 ORDER BY p.payment_date DESC, p.created_at DESC`,
    [callerId],
  );
}
