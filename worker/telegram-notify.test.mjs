// Local tests for telegram-notify.js — run: node --test worker/telegram-notify.test.mjs
// All network calls are mocked; no real token/key is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash } from 'node:crypto';
import worker from './telegram-notify.js';

const BOT_TOKEN = '123456:test-bot-token';
const CHAT_ID = '987654321';
const SECRET = createHash('sha256').update('mihadx-telegram-webhook:' + BOT_TOKEN).digest('hex');

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SERVICE_ACCOUNT = JSON.stringify({
  type: 'service_account',
  project_id: 'mihadx-pro-bd',
  client_email: 'worker@mihadx-pro-bd.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
});

let calls;
function mockFetch(handler) {
  calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const call = { url: String(url), method: options.method || 'GET', body: options.body, headers: options.headers || {} };
    calls.push(call);
    return handler(call);
  };
}
const okJson = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } });
const telegramOk = () => okJson({ ok: true, result: {} });

function orderRequest(body, ip) {
  return new Request('https://mihadx-notify.example.workers.dev/order', {
    method: 'POST',
    headers: {
      Origin: 'https://mihadx.pro.bd',
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
    },
    body: JSON.stringify(body),
  });
}
const validOrder = {
  orderId: 'MX-123456', game: 'eFootball', package: 'Coins 100',
  price: 150, paymentMethod: 'bKash', customerName: 'Test',
  whatsapp: '01700000000', transactionId: 'TRX123',
};

function webhookRequest(update, secret = SECRET) {
  return new Request('https://mihadx-notify.example.workers.dev/telegram-webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: JSON.stringify(update),
  });
}
function callbackUpdate(data, chatId = Number(CHAT_ID), text = 'Order ID: MX-123456\nStatus: ⏳ Pending') {
  return {
    update_id: 1,
    callback_query: {
      id: 'cb1', data,
      from: { id: chatId },
      message: { message_id: 42, chat: { id: chatId }, text },
    },
  };
}
const env = (extra = {}) => ({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_CHAT_ID: CHAT_ID, ...extra });
const ctx = { waitUntil(p) { this.promise = p; } };

test('/order sends message with 3 status buttons and registers webhook', async () => {
  mockFetch(telegramOk);
  const res = await worker.fetch(orderRequest(validOrder, '1.1.1.1'), env(), ctx);
  assert.equal(res.status, 200);
  await ctx.promise;
  const send = calls.find((c) => c.url.endsWith('/sendMessage'));
  const payload = JSON.parse(send.body);
  assert.match(payload.text, /Status: ⏳ Pending/);
  const buttons = payload.reply_markup.inline_keyboard[0];
  assert.deepEqual(buttons.map((b) => b.callback_data), [
    'st:Completed:MX-123456', 'st:Pending:MX-123456', 'st:Cancelled:MX-123456',
  ]);
  for (const b of buttons) assert.ok(Buffer.byteLength(b.callback_data) <= 64);
  const hook = calls.find((c) => c.url.endsWith('/setWebhook'));
  assert.ok(hook, 'setWebhook called');
  const hookPayload = JSON.parse(hook.body);
  assert.equal(hookPayload.url, 'https://mihadx-notify.example.workers.dev/telegram-webhook');
  assert.equal(hookPayload.secret_token, SECRET);
  assert.deepEqual(hookPayload.allowed_updates, ['callback_query']);
});

test('/order still rejects credential fields and bad origin', async () => {
  mockFetch(telegramOk);
  const res = await worker.fetch(
    orderRequest({ ...validOrder, accountPassword: 'x' }, '1.1.1.2'), env(), ctx);
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
  const badOrigin = new Request('https://mihadx-notify.example.workers.dev/order', {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify(validOrder),
  });
  assert.equal((await worker.fetch(badOrigin, env(), ctx)).status, 403);
});

test('webhook rejects wrong secret header', async () => {
  mockFetch(telegramOk);
  const res = await worker.fetch(
    webhookRequest(callbackUpdate('st:Completed:MX-123456'), 'wrong'), env(), ctx);
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

test('webhook silently ignores taps from another chat', async () => {
  mockFetch(telegramOk);
  const res = await worker.fetch(
    webhookRequest(callbackUpdate('st:Completed:MX-123456', 111)), env(), ctx);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 0);
});

test('without service account, button answers setup-needed alert', async () => {
  mockFetch(telegramOk);
  const res = await worker.fetch(
    webhookRequest(callbackUpdate('st:Completed:MX-123456')), env(), ctx);
  assert.equal(res.status, 200);
  const answer = calls.find((c) => c.url.endsWith('/answerCallbackQuery'));
  const payload = JSON.parse(answer.body);
  assert.equal(payload.show_alert, true);
  assert.match(payload.text, /FIREBASE_SERVICE_ACCOUNT/);
});

function firestoreMock(docCount = 1) {
  return (call) => {
    if (call.url === 'https://oauth2.googleapis.com/token') {
      // JWT assertion must be a 3-part RS256 token.
      const params = new URLSearchParams(call.body);
      assert.equal(params.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      assert.equal(params.get('assertion').split('.').length, 3);
      return okJson({ access_token: 'test-access-token', expires_in: 3600 });
    }
    if (call.url.includes(':runQuery')) {
      assert.equal(call.headers.Authorization, 'Bearer test-access-token');
      const q = JSON.parse(call.body).structuredQuery;
      assert.equal(q.from[0].collectionId, 'orders');
      assert.equal(q.where.fieldFilter.value.stringValue, 'MX-123456');
      const docs = Array.from({ length: docCount }, (_, i) => ({
        document: { name: 'projects/mihadx-pro-bd/databases/(default)/documents/orders/doc' + i },
      }));
      return okJson(docs.length ? docs : [{}]);
    }
    if (call.method === 'PATCH') return okJson({ name: 'x' });
    return telegramOk();
  };
}

test('Completed tap updates Firestore and wipes credentials via mask', async () => {
  mockFetch(firestoreMock(1));
  const res = await worker.fetch(
    webhookRequest(callbackUpdate('st:Completed:MX-123456')),
    env({ FIREBASE_SERVICE_ACCOUNT: SERVICE_ACCOUNT }), ctx);
  assert.equal(res.status, 200);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.ok(patch.url.includes('/documents/orders/doc0?'));
  assert.ok(patch.url.includes('updateMask.fieldPaths=status'));
  assert.ok(patch.url.includes('updateMask.fieldPaths=accountPassword'));
  assert.ok(patch.url.includes('updateMask.fieldPaths=accountBackupCode'));
  assert.deepEqual(JSON.parse(patch.body), { fields: { status: { stringValue: 'Completed' } } });
  const edit = calls.find((c) => c.url.endsWith('/editMessageText'));
  const editPayload = JSON.parse(edit.body);
  assert.match(editPayload.text, /Status: ✅ Completed/);
  assert.equal((editPayload.text.match(/^Status:/gm) || []).length, 1);
  assert.ok(editPayload.reply_markup.inline_keyboard[0].length === 3);
  const answer = calls.find((c) => c.url.endsWith('/answerCallbackQuery'));
  assert.match(JSON.parse(answer.body).text, /Completed করা হয়েছে/);
});

test('Pending tap does NOT wipe credentials', async () => {
  mockFetch(firestoreMock(1));
  await worker.fetch(
    webhookRequest(callbackUpdate('st:Pending:MX-123456', Number(CHAT_ID),
      'Order ID: MX-123456\nStatus: ✅ Completed')),
    env({ FIREBASE_SERVICE_ACCOUNT: SERVICE_ACCOUNT }), ctx);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.ok(!patch.url.includes('accountPassword'));
  assert.deepEqual(JSON.parse(patch.body), { fields: { status: { stringValue: 'Pending' } } });
});

test('duplicate orderId refuses to update', async () => {
  mockFetch(firestoreMock(2));
  await worker.fetch(
    webhookRequest(callbackUpdate('st:Cancelled:MX-123456')),
    env({ FIREBASE_SERVICE_ACCOUNT: SERVICE_ACCOUNT }), ctx);
  assert.ok(!calls.some((c) => c.method === 'PATCH'));
  const answer = calls.find((c) => c.url.endsWith('/answerCallbackQuery'));
  assert.match(JSON.parse(answer.body).text, /একাধিক order/);
});

test('unknown callback data is answered, not acted on', async () => {
  mockFetch(telegramOk);
  const res = await worker.fetch(
    webhookRequest(callbackUpdate('st:Completed:MX-12')), env(), ctx);
  assert.equal(res.status, 200);
  assert.ok(!calls.some((c) => c.method === 'PATCH'));
});
