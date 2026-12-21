// Local tests for telegram-notify.js — run: node --test worker/telegram-notify.test.mjs
// All network calls are mocked; no real token/key is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from './telegram-notify.js';

const BOT_TOKEN = 'test-bot-token';
const CHAT_ID = '987654321';
const SECRET = createHash('sha256').update('mihadx-telegram-webhook:' + BOT_TOKEN).digest('hex');
const DOC_ID = 'AbCdEfGhIjKlMnOpQrSt'; // 20-char Firestore auto-id shape
const BTN_KEY = '0123456789abcdef';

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
    headers: { Origin: 'https://mihadx.pro.bd', 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify(body),
  });
}
const validOrder = {
  orderId: 'MX-123456', game: 'eFootball', package: 'Coins 100',
  price: 150, paymentMethod: 'bKash', customerName: 'Test',
  whatsapp: '01700000000', transactionId: 'TRX123',
  docId: DOC_ID, btnKey: BTN_KEY,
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
      id: 'cb1', data, from: { id: chatId },
      message: { message_id: 42, chat: { id: chatId }, text },
    },
  };
}
const env = () => ({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_CHAT_ID: CHAT_ID });
const ctx = { waitUntil(p) { this.promise = p; } };
const cbData = (code) => 'st:' + code + ':' + DOC_ID + ':' + BTN_KEY;

test('/order sends message with 3 status buttons and registers webhook', async () => {
  mockFetch(telegramOk);
  const res = await worker.fetch(orderRequest(validOrder, '1.1.1.1'), env(), ctx);
  assert.equal(res.status, 200);
  await ctx.promise;
  const send = calls.find((c) => c.url.endsWith('/sendMessage'));
  const payload = JSON.parse(send.body);
  assert.match(payload.text, /Status: ⏳ Pending/);
  assert.ok(!payload.text.includes(BTN_KEY), 'btnKey must not be in message text');
  const buttons = payload.reply_markup.inline_keyboard[0];
  assert.deepEqual(buttons.map((b) => b.callback_data), [cbData('C'), cbData('P'), cbData('X')]);
  for (const b of buttons) assert.ok(Buffer.byteLength(b.callback_data) <= 64);
  const hook = calls.find((c) => c.url.endsWith('/setWebhook'));
  assert.ok(hook, 'setWebhook called');
  const hookPayload = JSON.parse(hook.body);
  assert.equal(hookPayload.url, 'https://mihadx-notify.example.workers.dev/telegram-webhook');
  assert.equal(hookPayload.secret_token, SECRET);
  assert.deepEqual(hookPayload.allowed_updates, ['callback_query']);
});

test('/order without docId/btnKey sends plain message, no buttons', async () => {
  mockFetch(telegramOk);
  const { docId, btnKey, ...plain } = validOrder;
  const res = await worker.fetch(orderRequest(plain, '1.1.1.5'), env(), ctx);
  assert.equal(res.status, 200);
  const payload = JSON.parse(calls.find((c) => c.url.endsWith('/sendMessage')).body);
  assert.equal(payload.reply_markup, undefined);
  assert.match(payload.text, /Admin panel/);
});

test('/order with malformed btnKey sends plain message', async () => {
  mockFetch(telegramOk);
  const res = await worker.fetch(
    orderRequest({ ...validOrder, btnKey: 'not-hex!' }, '1.1.1.6'), env(), ctx);
  assert.equal(res.status, 200);
  const payload = JSON.parse(calls.find((c) => c.url.endsWith('/sendMessage')).body);
  assert.equal(payload.reply_markup, undefined);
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
  const res = await worker.fetch(webhookRequest(callbackUpdate(cbData('C')), 'wrong'), env(), ctx);
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

test('webhook silently ignores taps from another chat', async () => {
  mockFetch(telegramOk);
  const res = await worker.fetch(webhookRequest(callbackUpdate(cbData('C'), 111)), env(), ctx);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 0);
});

function firestoreMock(patchStatus = 200) {
  return (call) => {
    if (call.method === 'PATCH') {
      return new Response(JSON.stringify({ name: 'x' }), { status: patchStatus });
    }
    return telegramOk();
  };
}

test('Completed tap PATCHes Firestore unauthenticated and wipes credentials via mask', async () => {
  mockFetch(firestoreMock());
  const res = await worker.fetch(webhookRequest(callbackUpdate(cbData('C'))), env(), ctx);
  assert.equal(res.status, 200);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.ok(patch.url.startsWith(
    'https://firestore.googleapis.com/v1/projects/mihadx-pro-bd/databases/(default)/documents/orders/' + DOC_ID + '?'));
  assert.ok(patch.url.includes('updateMask.fieldPaths=status'));
  assert.ok(patch.url.includes('updateMask.fieldPaths=_tgToken'));
  assert.ok(patch.url.includes('updateMask.fieldPaths=accountPassword'));
  assert.ok(patch.url.includes('updateMask.fieldPaths=accountBackupCode'));
  assert.equal(patch.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(patch.body), {
    fields: { status: { stringValue: 'Completed' }, _tgToken: { stringValue: BTN_KEY } },
  });
  const edit = calls.find((c) => c.url.endsWith('/editMessageText'));
  const editPayload = JSON.parse(edit.body);
  assert.match(editPayload.text, /Status: ✅ Completed/);
  assert.equal((editPayload.text.match(/^Status:/gm) || []).length, 1);
  assert.deepEqual(
    editPayload.reply_markup.inline_keyboard[0].map((b) => b.callback_data),
    [cbData('C'), cbData('P'), cbData('X')]);
  const answer = calls.find((c) => c.url.endsWith('/answerCallbackQuery'));
  assert.match(JSON.parse(answer.body).text, /MX-123456 → ✅ Completed করা হয়েছে/);
});

test('Pending tap does NOT wipe credentials', async () => {
  mockFetch(firestoreMock());
  await worker.fetch(
    webhookRequest(callbackUpdate(cbData('P'), Number(CHAT_ID),
      'Order ID: MX-123456\nStatus: ✅ Completed')), env(), ctx);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.ok(!patch.url.includes('accountPassword'));
  assert.ok(!patch.url.includes('accountBackupCode'));
  assert.deepEqual(JSON.parse(patch.body), {
    fields: { status: { stringValue: 'Pending' }, _tgToken: { stringValue: BTN_KEY } },
  });
});

test('Cancelled tap wipes credentials like Completed', async () => {
  mockFetch(firestoreMock());
  await worker.fetch(webhookRequest(callbackUpdate(cbData('X'))), env(), ctx);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.ok(patch.url.includes('updateMask.fieldPaths=accountPassword'));
  assert.equal(JSON.parse(patch.body).fields.status.stringValue, 'Cancelled');
});

test('Firestore 403 answers Bangla rules alert, no edit', async () => {
  mockFetch(firestoreMock(403));
  const res = await worker.fetch(webhookRequest(callbackUpdate(cbData('C'))), env(), ctx);
  assert.equal(res.status, 200);
  const answer = calls.find((c) => c.url.endsWith('/answerCallbackQuery'));
  const payload = JSON.parse(answer.body);
  assert.equal(payload.show_alert, true);
  assert.match(payload.text, /rules publish/);
  assert.ok(!calls.some((c) => c.url.endsWith('/editMessageText')));
});

test('Firestore 404 answers not-found alert', async () => {
  mockFetch(firestoreMock(404));
  await worker.fetch(webhookRequest(callbackUpdate(cbData('C'))), env(), ctx);
  const answer = calls.find((c) => c.url.endsWith('/answerCallbackQuery'));
  assert.match(JSON.parse(answer.body).text, /খুঁজে পেলাম না/);
});

test('unknown/old callback data is answered, not acted on', async () => {
  mockFetch(telegramOk);
  for (const data of ['st:Completed:MX-123456', 'st:C:short:' + BTN_KEY, 'hello']) {
    const res = await worker.fetch(webhookRequest(callbackUpdate(data)), env(), ctx);
    assert.equal(res.status, 200);
  }
  assert.ok(!calls.some((c) => c.method === 'PATCH'));
});
