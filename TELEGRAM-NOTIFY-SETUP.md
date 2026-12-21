# Telegram Order Notification — নিরাপদ Setup (বাংলা)

Order এলে Telegram-এ notification পাওয়ার ব্যবস্থা। Bot token ওয়েবসাইটের
কোডে থাকবে না — থাকবে Cloudflare Worker-এর গোপন (secret) settings-এ।
তাই কেউ কোড খুললেও token দেখতে পাবে না। পুরো ব্যবস্থা ফ্রি।

> ⚠️ সবচেয়ে জরুরি কথা: **bot token কখনো ওয়েবসাইটের কোডে, GitHub-এ,
> বা চ্যাটে পাঠাবে না।** Token শুধু নিচের ৩ নম্বর ধাপে Cloudflare-এর
> secret settings-এ বসবে।

## ধাপ ১: Cloudflare-এ ফ্রি অ্যাকাউন্ট খোলো

1. ফোনের ব্রাউজারে যাও: https://dash.cloudflare.com/sign-up
2. Email আর password দিয়ে অ্যাকাউন্ট খোলো, email verify করো।

## ধাপ ২: Worker বানাও

1. Cloudflare dashboard-এ বাম পাশে **Workers & Pages**-এ চাপ দাও।
2. **Create** → **Create Worker** বেছে নাও।
3. নাম দাও যেমন `mihadx-notify`, তারপর **Deploy** চাপ দাও।
4. Deploy হয়ে গেলে **Edit code** বাটনে চাপ দাও।
5. ওখানে যা লেখা আছে সব মুছে ফেলো। তারপর এই repo-র
   `worker/telegram-notify.js` ফাইলের পুরো লেখাটা copy করে paste করো।
   (GitHub-এ ফাইলটা খুলে copy করা যাবে:
   https://github.com/ismailhoseen77-commits/ismailhossen.github.io/blob/main/worker/telegram-notify.js )
6. উপরে **Deploy** চাপ দাও।

## ধাপ ৩: Secret বসাও (token এখানেই থাকবে)

1. Worker-এর পেজে **Settings** → **Variables and Secrets**-এ যাও।
2. **Add** চাপ দিয়ে দুটো জিনিস যোগ করো:
   - নাম: `TELEGRAM_BOT_TOKEN` — Type: **Secret** বেছে নাও।
     Value-তে @BotFather থেকে পাওয়া **নতুন** token-টা বসাও।
   - নাম: `TELEGRAM_CHAT_ID` — Value-তে তোমার chat id বসাও
     (নিচে দেখো কীভাবে পাবে)।
3. **Deploy** / **Save** চাপ দাও।

### Chat ID কীভাবে পাবে

Notification কোন চ্যাটে যাবে সেটাই chat id।

1. Telegram-এ নিজের bot-টাকে খুঁজে একটা message পাঠাও (যেমন "hi")।
   Bot-কে আগে message না পাঠালে bot তোমাকে message পাঠাতে পারবে না।
2. Telegram-এ **@userinfobot** সার্চ করে চালু করো — ও তোমার নিজের
   numeric ID দেখাবে। সেটাই তোমার chat id (নিজের চ্যাটে notification
   চাইলে)।

Chat id গোপন জিনিস না, তবু কাউকে পাঠানোর দরকার নেই — সরাসরি
Cloudflare-এ বসালেই হবে।

## ধাপ ৪: Worker URL ওয়েবসাইটে বসাও

1. Worker পেজের উপরে URL দেখবে, যেমন:
   `https://mihadx-notify.tomar-name.workers.dev`
2. ওই URL-টা copy করো। (URL গোপন না — চাইলে Muse-কেও পাঠাতে পারো।)
3. ওয়েবসাইটের **Admin Panel → Settings**-এ যাও।
4. **Telegram notify URL** ঘরে URL-টা paste করে **Save Settings** চাপ দাও।

ব্যস! এরপর থেকে নতুন order এলেই Telegram-এ notification আসবে:
Order ID, game, package, price, payment, TrxID, customer-এর WhatsApp নম্বর।
Customer-এর password/backup code কখনোই Telegram-এ যাবে না।

## ধাপ ৫: Test করো

নিজে ওয়েবসাইট থেকে একটা test order করে দেখো Telegram-এ message আসে কিনা।

- না এলে প্রথমে দেখো: bot-কে নিজে একটা message পাঠিয়েছিলে কিনা (ধাপ ৩),
  secret দুটো ঠিক নামে বসেছে কিনা (`TELEGRAM_BOT_TOKEN`,
  `TELEGRAM_CHAT_ID`), আর Admin Settings-এ URL ঠিকমতো save হয়েছে কিনা।
- Notification না গেলেও order ঠিকমতো save হয় — checkout আটকায় না।

## নতুন: Telegram button দিয়ে order status বদলানো

এখন থেকে নতুন order-এর notification-এর নিচে তিনটা button আসবে:
**✅ Completed / ⏳ Pending / ❌ Cancelled**। Button চাপলেই website-এ
ওই order-এর status বদলে যাবে, admin panel-এ ঢুকতে হবে না।
Completed/Cancelled চাপলে customer-এর password/backup code admin
panel-এর মতোই মুছে যাবে। পুরোনো notification-এ button থাকবে না,
শুধু নতুন order-এ আসবে।

চালু করতে দুটো কাজ করতে হবে, দুটোই ফোন থেকে করা যাবে:

### কাজ ১: Worker-এর নতুন code বসাও

1. Cloudflare dashboard → **Workers & Pages** → তোমার `mihadx-notify`
   Worker → **Edit code**।
2. ওখানে যা আছে সব মুছে ফেলো। তারপর এই repo-র
   `worker/telegram-notify.js` ফাইলের পুরো লেখাটা copy করে paste করো।
3. **Deploy** চাপ দাও।

Webhook আলাদা করে setup করতে হবে না — নতুন code প্রথম order
notification পাঠানোর সময় নিজে নিজেই Telegram-কে জানিয়ে দেবে
button চাপলে কোথায় খবর পাঠাতে হবে।

### কাজ ২: Firestore rules publish করো

Button চাপলে Worker কোনো গোপন key ছাড়াই Firestore-এ status বদলায়।
প্রতিটা order-এর নিজের একটা এলোমেলো button key থাকে, আর Firestore
rules শুধু তখনই status বদলাতে দেয় যখন key মিলে যায়। তাই
**Firebase service account key লাগবে না।** আগে যদি key বানিয়ে থাকো,
সেটা আর দরকার নেই — Firebase Console → **Project settings** →
**Service accounts** থেকে ওই key মুছে (revoke) দাও, আর download করা
`.json` ফাইলটাও মুছে ফেলো।

Rules publish করতে:

1. ফোনের ব্রাউজারে Firebase Console খোলো:
   https://console.firebase.google.com → তোমার `mihadx-pro-bd` project।
2. বাম পাশে **Firestore Database** → উপরে **Rules** tab।
3. ওখানে যা আছে সব মুছে এই repo-র `firestore.rules` ফাইলের পুরো
   লেখাটা copy করে paste করো:
   https://raw.githubusercontent.com/ismailhoseen77-commits/ismailhossen.github.io/main/firestore.rules
4. **Publish** চাপ দাও।

> ⚠️ Rules publish করার আগে website-এর নতুন code (index.html) live
> থাকতে হবে, নইলে নতুন order-এ button key থাকবে না। আর rules
> publish না করলে button চাপলে "অনুমতি মিলল না" লেখা আসবে —
> notification তখনো আগের মতোই আসবে।

### কাজ ৩: Test করো

1. ওয়েবসাইট থেকে নিজে একটা test order করো।
2. Telegram-এ notification আসবে, নিচে তিনটা button থাকবে।
3. **✅ Completed** button চাপ দাও — Telegram-এ "Completed করা
   হয়েছে" দেখাবে, আর message-এর Status লাইনে ✅ Completed হয়ে যাবে।
4. Admin panel খুলে দেখো ওই order Completed দেখাচ্ছে কিনা।
5. Test order-টা দরকার না হলে পরে admin থেকে ঠিক করে নিও।

Button চাপলে যদি "অনুমতি মিলল না" লেখা আসে, বুঝবে কাজ ২-এর
Firestore rules publish হয়নি বা পুরোনো rules আছে। Rules publish
না হওয়া পর্যন্ত notification আগের মতোই আসবে, শুধু button কাজ করবে
না। পুরোনো order-এর notification-এ button থাকলেও (আগের version-এর)
সেটা কাজ করবে না — শুধু নতুন order-এর button কাজ করবে।

## মনে রেখো

- Token আবার কখনো ফাঁস হলে @BotFather থেকে Revoke করে নতুন token
  Cloudflare-এর secret-এ বসিয়ে দিলেই হবে, ওয়েবসাইটে কিছু বদলাতে হবে না।
- এই Worker শুধু mihadx.pro.bd থেকে আসা order summary নেয়, অন্য
  ওয়েবসাইট থেকে নেয় না। Password/backup/OTP জাতীয় field পাঠালে
  সরাসরি reject করে দেয়।
