// Mihadx Telegram order notification proxy (Cloudflare Worker, free tier).
//
// Secrets live ONLY in Worker environment variables — never in this file,
// never in the website code, never in GitHub:
//   TELEGRAM_BOT_TOKEN  (secret)  new bot token from @BotFather
//   TELEGRAM_CHAT_ID              chat that receives order notifications
//
// Setup guide (Bangla): TELEGRAM-NOTIFY-SETUP.md in the repo root.

const ALLOWED_ORIGINS = new Set([
  'https://mihadx.pro.bd',
  'https://www.mihadx.pro.bd',
]);

const MAX_BODY_BYTES = 4096;
const ALLOWED_FIELDS = new Set([
  'orderId', 'game', 'package', 'price', 'paymentMethod',
  'customerName', 'whatsapp', 'transactionId',
]);
// Anything credential-shaped is refused outright, even if a future site
// change accidentally sends it. Passwords/backup codes/OTP must never
// reach Telegram.
const FORBIDDEN_KEY = /pass|backup|otp|secret|token|credential/i;

// Best-effort per-IP rate limit (per Worker isolate; resets on cold start).
const RATE_LIMIT = 20; // requests
const RATE_WINDOW_MS = 60_000;
const hits = new Map();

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
  // Strip control characters, collapse whitespace, cap length.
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

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (!ALLOWED_ORIGINS.has(origin)) {
      return json({ ok: false, error: 'origin not allowed' }, 403, null);
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/order') {
      return json({ ok: false, error: 'not found' }, 404, origin);
    }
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
    lines.push('', 'Admin panel-এ order check করো।');

    const tg = await fetch(
      'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_CHAT_ID,
          text: lines.join('\n'),
          disable_web_page_preview: true,
        }),
      },
    );
    if (!tg.ok) {
      return json({ ok: false, error: 'telegram send failed' }, 502, origin);
    }
    return json({ ok: true }, 200, origin);
  },
};
