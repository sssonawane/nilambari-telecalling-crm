import type { PoolClient } from 'pg';
import { config, smsConfigured } from './config.js';

export type SendResult = { status: 'SENT' | 'QUEUED' | 'FAILED'; provider: string | null; configured: boolean };

async function deliverViaProvider(mobile: string, body: string): Promise<{ ok: boolean; provider: string; error?: string }> {
  const provider = config.smsProvider;
  try {
    if (provider === 'custom') {
      const res = await fetch(process.env.SMS_API_URL!, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.SMS_API_KEY}`,
        },
        body: JSON.stringify({ mobile: `91${mobile}`, message: body }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { ok: false, provider, error: `HTTP ${res.status}` };
      return { ok: true, provider };
    }
    if (provider === 'msg91') {
      const templateId = process.env.MSG91_FLOW_TEMPLATE_ID;
      if (templateId) {
        const res = await fetch('https://control.msg91.com/api/v5/flow/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', authkey: process.env.MSG91_AUTH_KEY! },
          body: JSON.stringify({
            template_id: templateId,
            sender: process.env.MSG91_SENDER_ID,
            recipients: [{ mobiles: `91${mobile}`, VAR1: body }],
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) return { ok: false, provider, error: `HTTP ${res.status}` };
        return { ok: true, provider };
      }
      const res = await fetch('https://control.msg91.com/api/v5/flow/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', authkey: process.env.MSG91_AUTH_KEY! },
        body: JSON.stringify({
          sender: process.env.MSG91_SENDER_ID,
          route: '4',
          country: '91',
          sms: [{ message: body, to: [mobile] }],
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { ok: false, provider, error: `HTTP ${res.status}` };
      const data: any = await res.json().catch(() => ({}));
      if (data && data.type === 'error') return { ok: false, provider, error: String(data.message || 'provider error') };
      return { ok: true, provider };
    }
    return { ok: false, provider: provider || 'none', error: 'unsupported provider' };
  } catch (err) {
    return { ok: false, provider, error: (err as Error).message };
  }
}

/**
 * Send an SMS. Never pretends delivery: when no provider is configured the
 * message is stored in message_queue with status QUEUED.
 */
export async function sendSms(
  c: PoolClient | null,
  mobile: string,
  body: string,
  category: string,
): Promise<SendResult> {
  let status: SendResult['status'] = 'QUEUED';
  let provider: string | null = null;
  let error: string | null = 'SMS provider not configured';

  if (smsConfigured()) {
    const r = await deliverViaProvider(mobile, body);
    provider = r.provider;
    status = r.ok ? 'SENT' : 'FAILED';
    error = r.ok ? null : r.error ?? 'send failed';
  }
  if (c) {
    try {
      await c.query(
        `INSERT INTO message_queue(channel, mobile, body, category, status, provider, error)
         VALUES ('SMS',$1,$2,$3,$4,$5,$6)`,
        [mobile, body, category, status, provider, error],
      );
    } catch {
      /* logging failure must not break the business action */
    }
  }
  return { status, provider, configured: smsConfigured() };
}

export const smsTemplates = {
  otp: (code: string) =>
    `NILAMBARI TEAM: Your verification code is ${code}. It is valid for 5 minutes. Do not share it with anyone.`,
  registered: (loginId: string) =>
    `NILAMBARI TEAM: Registration received. Your Caller ID is ${loginId}. Your account is pending admin approval.`,
  approved: (loginId: string, link: string) =>
    `NILAMBARI TEAM: Your account is approved. Login ID: ${loginId}. Set your password securely here: ${link} (valid 48 hours).`,
  rejected: (loginId: string) =>
    `NILAMBARI TEAM: Your registration ${loginId} was not approved. Contact the admin for details.`,
  blocked: (reason: string) =>
    `NILAMBARI TEAM: Your account has been BLOCKED. Reason: ${reason}. Contact the admin to review.`,
  unblocked: () => `NILAMBARI TEAM: Your account has been unblocked. You can log in again.`,
  payment: (amount: number, receiptNo: string) =>
    `NILAMBARI TEAM: Payment of Rs ${amount} recorded. Receipt No: ${receiptNo}. You can download the receipt from your portal.`,
  passwordSetup: (link: string) =>
    `NILAMBARI TEAM: Use this link to set your password: ${link} (valid 48 hours). Do not share this link.`,
};
