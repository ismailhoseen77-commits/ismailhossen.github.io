// Mihadx Telegram order notification + status buttons (Cloudflare Worker).
//
// Secrets live ONLY in Worker environment variables — never in this file,
// never in the website code, never in GitHub:
//   TELEGRAM_BOT_TOKEN       (secret)  bot token from @BotFather
//   TELEGRAM_CHAT_ID                   chat that receives order notifications
//   FIREBASE_SERVICE_ACCOUNT (secret)  whole Firebase service-account JSON;
//                                      only needed for the status buttons.
//                                      Without it, notifications still work
//                                      and buttons reply "setup baki".
//
// How it works:
//   POST /order            website sends an order summary; Worker posts it to
//                          Telegram with Completed / Pending / Cancelled
//                          inline buttons. Best-effort registers the
//                          Telegram webhook (setWebhook) in the background,
//                          at most once an hour per isolate, so no manual
//                          webhook setup is needed.
//   POST /telegram-webhook Telegram sends button taps (callback_query) here.
//                          Verified with a secret_token derived from the bot
//                          token (SHA-256), and only taps from
//                          TELEGRAM_CHAT_ID are accepted. The order's status
//                          is updated in Firestore via REST; Completed /
//                          Cancelled also deletes accountPassword and
//                          accountBackupCode, exactly like the admin panel.
//
// Setup guide (Bangla): TELEGRAM-NOTIFY-SETUP.md in the repo root.

const ALLOWED_ORIGINS = new Set([
  'https://mihadx.pro.bd',
  'https://www.mihadx.pro.bd',
]);

const MAX_BODY_BYTES = 4096;
const MAX_WEBHOOK_BYTES = 16384;
const ALLOWED_FIELDS = new Set([
  'orderId', 'game', 'package', 'price', 'paymentMethod',
  'customerName', 'whatsapp', 'transactionId',
]);
// Anything credential-shaped is refused outright, even if a future site
// change accidentally sends it. Passwords/backup codes/OTP must never
// reach Telegram.
const FORBIDDEN_KEY = /pass|backup|otp|secret|token|credential/i;

const ORDER_ID_RE = /^MX-\d{6}$/;
const CALLBACK_RE = /^st:(Completed|Pending|Cancelled):(MX-\d{6})$/;
const STATUS_LABEL = {
  Completed: '✅ Completed',
  Pending: '⏳ Pending',
  Cancelled: '❌ Cancelled',
};

// Best-effort per-IP rate limit (per Worker isolate; resets on cold start).
const RATE_LIMIT = 20; // requests
const RATE_WINDOW_MS = 60_000;
const hits = new Map();

// Webhook self-registration throttle (per isolate).
let lastWebhookRegisterAt = 0;
const WEBHOOK_REGISTER_INTERVAL_MS = 60 * 60 * 1000;

// Cached Google OAuth token (per isolate, keyed by service-account email).
let cachedGoogleToken = null; // { email, token, expiresAt }

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(origin ? corsHeaders(origin) : {}) },
  });
}

function clean(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function rateLimited(ip) {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    hits.set(ip, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

function statusKeyboard(orderId) {
  return {
    inline_keyboard: [[
      { text: '✅ Completed', callback_data: 'st:Completed:' + orderId },
      { text: '⏳ Pending', callback_data: 'st:Pending:' + orderId },
      { text: '❌ Cancelled', callback_data: 'st:Cancelled:' + orderId },
    ]],
  };
}

async function telegramApi(env, method, payload) {
  return fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

// Webhook secret derived from the bot token: no extra secret for the owner
// to create or paste. Anyone who knows the token already controls the bot.
async function webhookSecret(env) {
  const data = new TextEncoder().encode('mihadx-telegram-webhook:' + env.TELEGRAM_BOT_TOKEN);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Register (or refresh) the Telegram webhook pointing at this Worker.
// Best-effort: failures never block the order notification.
async function ensureWebhook(env, workerOrigin) {
  const now = Date.now();
  if (now - lastWebhookRegisterAt < WEBHOOK_REGISTER_INTERVAL_MS) return;
  lastWebhookRegisterAt = now;
  try {
    await telegramApi(env, 'setWebhook', {
      url: workerOrigin + '/telegram-webhook',
      secret_token: await webhookSecret(env),
      allowed_updates: ['callback_query'],
    });
  } catch {
    lastWebhookRegisterAt = 0;
  }
}

// ---- Firestore via REST with a Firebase service account ----

function base64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function googleAccessToken(serviceAccount) {
  const email = serviceAccount.client_email;
  if (cachedGoogleToken && cachedGoogleToken.email === email &&
      cachedGoogleToken.expiresAt > Date.now() + 60_000) {
    return cachedGoogleToken.token;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = base64Url(new TextEncoder().encode(JSON.stringify({
    iss: email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3600,
  })));
  const unsigned = header + '.' + claims;

  const pem = String(serviceAccount.private_key || '')
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const keyBytes = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    'pkcs8', keyBytes,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned),
  );
  const assertion = unsigned + '.' + base64Url(new Uint8Array(signature));

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });
  if (!res.ok) throw new Error('google token exchange failed');
  const data = await res.json();
  cachedGoogleToken = {
    email,
    token: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };
  return cachedGoogleToken.token;
}

// Find the order document by its orderId field and set its status.
// Completed/Cancelled also deletes the fulfilment credentials, matching
// the admin panel. Returns 'ok' | 'not-found' | 'duplicate'.
async function updateOrderStatus(env, orderId, status) {
  let serviceAccount;
  try {
    serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  } catch {
    throw new Error('service account secret is not valid JSON');
  }
  const projectId = serviceAccount.project_id;
  if (!projectId || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error('service account secret is incomplete');
  }
  const token = await googleAccessToken(serviceAccount);
  const authHeaders = {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + token,
  };
  const base = 'https://firestore.googleapis.com/v1/projects/' +
    encodeURIComponent(projectId) + '/databases/(default)/documents';

  const queryRes = await fetch(base + ':runQuery', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'orders' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'orderId' },
            op: 'EQUAL',
            value: { stringValue: orderId },
          },
        },
        limit: 2,
      },
    }),
  });
  if (!queryRes.ok) throw new Error('firestore query failed');
  const rows = await queryRes.json();
  const docs = (Array.isArray(rows) ? rows : [])
    .filter((row) => row && row.document && row.document.name);
  if (docs.length === 0) return 'not-found';
  if (docs.length > 1) return 'duplicate';

  const docPath = docs[0].document.name.split('/').map(encodeURIComponent).join('/');
  const mask = ['status'];
  if (status === 'Completed' || status === 'Cancelled') {
    // In updateMask but absent from the body = field is deleted.
    mask.push('accountPassword', 'accountBackupCode');
  }
  const patchUrl = 'https://firestore.googleapis.com/v1/' + docPath + '?' +
    mask.map((f) => 'updateMask.fieldPaths=' + encodeURIComponent(f)).join('&');
  const patchRes = await fetch(patchUrl, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ fields: { status: { stringValue: status } } }),
  });
  if (!patchRes.ok) throw new Error('firestore update failed');
  return 'ok';
}

async function answerCallback(env, callbackQueryId, text, showAlert) {
  try {
    await telegramApi(env, 'answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      text,
      show_alert: !!showAlert,
    });
  } catch {
    // Best-effort only.
  }
}

async function handleWebhook(request, env) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return json({ ok: false, error: 'worker not configured' }, 500, null);
  }
  const secret = await webhookSecret(env);
  if (!safeEqual(request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '', secret)) {
    return json({ ok: false, error: 'forbidden' }, 403, null);
  }
  const raw = await request.text();
  if (raw.length > MAX_WEBHOOK_BYTES) {
    return json({ ok: false, error: 'body too large' }, 413, null);
  }
  let update;
  try {
    update = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: 'invalid json' }, 400, null);
  }

  const cb = update && update.callback_query;
  if (!cb) return json({ ok: true }, 200, null);

  // Only the owner's chat may change order status. Others: silent 200.
  const chatId = cb.message && cb.message.chat && cb.message.chat.id;
  if (String(chatId) !== String(env.TELEGRAM_CHAT_ID)) {
    return json({ ok: true }, 200, null);
  }

  const match = CALLBACK_RE.exec(typeof cb.data === 'string' ? cb.data : '');
  if (!match) {
    await answerCallback(env, cb.id, 'এই button-টা বুঝতে পারলাম না।', false);
    return json({ ok: true }, 200, null);
  }
  const status = match[1];
  const orderId = match[2];

  if (!env.FIREBASE_SERVICE_ACCOUNT) {
    await answerCallback(
      env, cb.id,
      'Setup বাকি আছে বন্ধু: Cloudflare Worker-এ FIREBASE_SERVICE_ACCOUNT secret বসালে button কাজ করবে। TELEGRAM-NOTIFY-SETUP.md দেখো।',
      true,
    );
    return json({ ok: true }, 200, null);
  }

  let result;
  try {
    result = await updateOrderStatus(env, orderId, status);
  } catch {
    await answerCallback(
      env, cb.id,
      'Status বদলানো গেল না। Admin panel থেকে করে দাও, আর Worker-এর FIREBASE_SERVICE_ACCOUNT secret ঠিক আছে কিনা দেখো।',
      true,
    );
    return json({ ok: true }, 200, null);
  }

  if (result === 'not-found') {
    await answerCallback(env, cb.id, orderId + ' order-টা খুঁজে পেলাম না।', true);
    return json({ ok: true }, 200, null);
  }
  if (result === 'duplicate') {
    await answerCallback(
      env, cb.id,
      orderId + ' নম্বরে একাধিক order আছে, তাই button দিয়ে বদলালাম না। Admin panel থেকে করো।',
      true,
    );
    return json({ ok: true }, 200, null);
  }

  await answerCallback(env, cb.id, orderId + ' → ' + STATUS_LABEL[status] + ' করা হয়েছে।', false);

  const message = cb.message;
  if (message && typeof message.text === 'string' && message.message_id) {
    const statusLine = 'Status: ' + STATUS_LABEL[status];
    const newText = /^Status:.*$/m.test(message.text)
      ? message.text.replace(/^Status:.*$/m, statusLine)
      : message.text + '\n' + statusLine;
    try {
      await telegramApi(env, 'editMessageText', {
        chat_id: chatId,
        message_id: message.message_id,
        text: newText,
        reply_markup: statusKeyboard(orderId),
        disable_web_page_preview: true,
      });
    } catch {
      // Status already saved.
    }
  }
  return json({ ok: true }, 200, null);
}

async function handleOrder(request, env, ctx, origin) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return json({ ok: false, error: 'worker not configured' }, 500, origin);
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (rateLimited(ip)) {
    return json({ ok: false, error: 'too many requests' }, 429, origin);
  }
  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return json({ ok: false, error: 'json required' }, 415, origin);
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json({ ok: false, error: 'body too large' }, 413, origin);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: 'invalid json' }, 400, origin);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return json({ ok: false, error: 'invalid body' }, 400, origin);
  }
  for (const key of Object.keys(data)) {
    if (FORBIDDEN_KEY.test(key)) {
      return json({ ok: false, error: 'credential fields are not accepted' }, 400, origin);
    }
    if (!ALLOWED_FIELDS.has(key)) {
      return json({ ok: false, error: 'unknown field: ' + key.slice(0, 40) }, 400, origin);
    }
  }

  const orderId = clean(data.orderId, 40);
  const game = clean(data.game, 80);
  const pkg = clean(data.package, 120);
  const paymentMethod = clean(data.paymentMethod, 30);
  const customerName = clean(data.customerName, 80);
  const whatsapp = clean(data.whatsapp, 25).replace(/[^\d+]/g, '');
  const transactionId = clean(data.transactionId, 40);
  const price = Number(data.price);

  if (!orderId || !game || !pkg || !paymentMethod ||
      !Number.isFinite(price) || price < 0 || price > 1000000) {
    return json({ ok: false, error: 'missing or invalid order fields' }, 400, origin);
  }

  const lines = [
    '🛒 নতুন অর্ডার এসেছে!',
    '',
    'Order ID: ' + orderId,
    'Game: ' + game,
    'Package: ' + pkg,
    'Price: ৳' + price,
    'Payment: ' + paymentMethod,
  ];
  if (transactionId) lines.push('TrxID: ' + transactionId);
  if (customerName) lines.push('Customer: ' + customerName);
  if (whatsapp) lines.push('WhatsApp: ' + whatsapp);

  const payload = {
    chat_id: env.TELEGRAM_CHAT_ID,
    disable_web_page_preview: true,
  };
  if (ORDER_ID_RE.test(orderId)) {
    lines.push('', 'Status: ' + STATUS_LABEL.Pending, 'নিচের button চাপলেই status বদলে যাবে।');
    payload.reply_markup = statusKeyboard(orderId);
  } else {
    lines.push('', 'Admin panel-এ order check করো।');
  }
  payload.text = lines.join('\n');

  const tg = await telegramApi(env, 'sendMessage', payload);
  if (!tg.ok) {
    return json({ ok: false, error: 'telegram send failed' }, 502, origin);
  }

  const register = ensureWebhook(env, new URL(request.url).origin);
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(register);

  return json({ ok: true }, 200, origin);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/telegram-webhook') {
      if (request.method !== 'POST') {
        return json({ ok: false, error: 'not found' }, 404, null);
      }
      return handleWebhook(request, env);
    }

    const origin = request.headers.get('Origin') || '';
    if (!ALLOWED_ORIGINS.has(origin)) {
      return json({ ok: false, error: 'origin not allowed' }, 403, null);
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== 'POST' || url.pathname !== '/order') {
      return json({ ok: false, error: 'not found' }, 404, origin);
    }
    return handleOrder(request, env, ctx, origin);
  },
};
