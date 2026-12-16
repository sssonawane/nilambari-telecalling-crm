import type { PoolClient } from 'pg';
import { whatsappConfigured } from './config.js';

/** Manual WhatsApp share link. Works with no API credentials. */
export function waLink(mobile: string | null | undefined, text: string): string {
  const digits = String(mobile || '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

export type WaResult = { status: 'SENT' | 'QUEUED' | 'FAILED'; configured: boolean; error?: string };

/** Send a WhatsApp text through the Cloud API when credentials exist. */
export async function sendWhatsApp(
  c: PoolClient | null,
  mobile: string,
  body: string,
  category: string,
): Promise<WaResult> {
  if (!whatsappConfigured()) {
    if (c) {
      await c.query(
        `INSERT INTO message_queue(channel, mobile, body, category, status, provider, error)
         VALUES ('WHATSAPP',$1,$2,$3,'QUEUED',NULL,'WhatsApp Cloud API not configured')`,
        [mobile, body, category],
      );
    }
    return { status: 'QUEUED', configured: false, error: 'WhatsApp Cloud API not configured' };
  }
  const version = process.env.WHATSAPP_GRAPH_VERSION || 'v23.0';
  const url = `https://graph.facebook.com/${version}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: `91${mobile}`,
        type: 'text',
        text: { body },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const ok = res.ok;
    const text = ok ? null : `HTTP ${res.status}`;
    if (c) {
      await c.query(
        `INSERT INTO message_queue(channel, mobile, body, category, status, provider, error)
         VALUES ('WHATSAPP',$1,$2,$3,$4,'whatsapp_cloud',$5)`,
        [mobile, body, category, ok ? 'SENT' : 'FAILED', text],
      );
    }
    return { status: ok ? 'SENT' : 'FAILED', configured: true, error: text ?? undefined };
  } catch (err) {
    if (c) {
      await c.query(
        `INSERT INTO message_queue(channel, mobile, body, category, status, provider, error)
         VALUES ('WHATSAPP',$1,$2,$3,'FAILED','whatsapp_cloud',$4)`,
        [mobile, body, category, (err as Error).message],
      );
    }
    return { status: 'FAILED', configured: true, error: (err as Error).message };
  }
}
