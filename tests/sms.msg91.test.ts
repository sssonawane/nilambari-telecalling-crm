// Unit tests for the MSG91 Flow API adapter. No real network call or SMS is made.
process.env.NODE_ENV = 'test';
process.env.SMS_PROVIDER = 'msg91';
process.env.MSG91_AUTH_KEY = 'test-auth-key-not-real';
process.env.MSG91_SENDER_ID = 'NILAMB';
process.env.MSG91_FLOW_TEMPLATE_ID = 'test-template-id';

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { smsConfigured } = await import('../src/server/config.js');
const { sendSms, smsTemplates } = await import('../src/server/sms.js');

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function mockFetch(handler: (url: string, init: any) => Promise<Response> | Response) {
  const calls: { url: string; init: any }[] = [];
  globalThis.fetch = (async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  }) as typeof fetch;
  return calls;
}

test('SMS requires provider and all three MSG91 values', async () => {
  assert.equal(smsConfigured(), true);
  for (const key of ['MSG91_AUTH_KEY', 'MSG91_SENDER_ID', 'MSG91_FLOW_TEMPLATE_ID']) {
    const old = process.env[key];
    delete process.env[key];
    assert.equal(smsConfigured(), false, `missing ${key} must disable SMS`);
    process.env[key] = old;
  }
});

test('Missing configuration queues the message without calling MSG91', async () => {
  const old = process.env.MSG91_FLOW_TEMPLATE_ID;
  delete process.env.MSG91_FLOW_TEMPLATE_ID;
  const calls = mockFetch(() => {
    throw new Error('fetch must not be called');
  });
  try {
    const recorded: any[] = [];
    const client = { query: async (_sql: string, params: any[]) => recorded.push(params) } as any;
    const result = await sendSms(client, '9876543210', smsTemplates.otp('123456'), 'OTP', { VAR1: '123456' });
    assert.equal(result.status, 'QUEUED');
    assert.equal(result.provider, null);
    assert.equal(result.configured, false);
    assert.equal(calls.length, 0);
    assert.equal(recorded[0][3], 'QUEUED');
    assert.equal(recorded[0][4], null);
  } finally {
    process.env.MSG91_FLOW_TEMPLATE_ID = old;
  }
});

test('OTP sends correct MSG91 Flow API request and stores SENT on success', async () => {
  const calls = mockFetch(() => jsonResponse({ message: 'Flow Submitted', type: 'success' }));
  const recorded: any[] = [];
  const client = { query: async (_sql: string, params: any[]) => recorded.push(params) } as any;
  const result = await sendSms(client, '9876543210', smsTemplates.otp('654321'), 'OTP', { VAR1: '654321' });
  assert.equal(result.status, 'SENT');
  assert.equal(result.provider, 'msg91');
  assert.equal(result.configured, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://control.msg91.com/api/v5/flow/');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authkey, 'test-auth-key-not-real');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body, {
    template_id: 'test-template-id',
    sender: 'NILAMB',
    recipients: [{ mobiles: '919876543210', VAR1: '654321' }],
  });
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0][3], 'SENT');
  assert.equal(recorded[0][4], 'msg91');
  assert.equal(recorded[0][5], null);
});

test('MSG91 success flag true is accepted; missing variables is rejected without calling MSG91', async () => {
  mockFetch(() => jsonResponse({ success: true }));
  const ok = await sendSms(null, '9876543210', smsTemplates.otp('111111'), 'OTP', { VAR1: '111111' });
  assert.equal(ok.status, 'SENT');

  const calls = mockFetch(() => {
    throw new Error('fetch must not be called');
  });
  const noVars = await sendSms(null, '9876543210', smsTemplates.registered('NIL-CALL-0001'), 'REGISTER_CONFIRM');
  assert.equal(noVars.status, 'FAILED');
  assert.equal(noVars.provider, 'msg91');
  assert.equal(calls.length, 0);
});

test('MSG91 explicit error response is recorded as FAILED', async () => {
  mockFetch(() => jsonResponse({ type: 'error', message: 'Gateway_token_not_enabled' }));
  const recorded: any[] = [];
  const client = { query: async (_sql: string, params: any[]) => recorded.push(params) } as any;
  const result = await sendSms(client, '9876543210', smsTemplates.otp('222222'), 'OTP', { VAR1: '222222' });
  assert.equal(result.status, 'FAILED');
  assert.equal(result.provider, 'msg91');
  assert.equal(recorded[0][3], 'FAILED');
  assert.equal(recorded[0][5], 'Gateway_token_not_enabled');
});

test('HTTP error, invalid JSON and network failure are recorded as FAILED', async () => {
  mockFetch(() => jsonResponse({ type: 'success' }, 500));
  const http = await sendSms(null, '9876543210', smsTemplates.otp('333333'), 'OTP', { VAR1: '333333' });
  assert.equal(http.status, 'FAILED');
  assert.equal(http.provider, 'msg91');

  mockFetch(() => new Response('not-json', { status: 200 }));
  const invalid = await sendSms(null, '9876543210', smsTemplates.otp('444444'), 'OTP', { VAR1: '444444' });
  assert.equal(invalid.status, 'FAILED');

  mockFetch(() => jsonResponse({ message: 'Something else' }));
  const unknown = await sendSms(null, '9876543210', smsTemplates.otp('555555'), 'OTP', { VAR1: '555555' });
  assert.equal(unknown.status, 'FAILED');

  mockFetch(() => {
    throw new Error('network down');
  });
  const net = await sendSms(null, '9876543210', smsTemplates.otp('666666'), 'OTP', { VAR1: '666666' });
  assert.equal(net.status, 'FAILED');
  assert.equal(net.provider, 'msg91');
});
