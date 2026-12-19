# Security Setup — Mihadx.pro.bd

Phone diyei kora jabe. Ekta ekta kore step follow koro.
**Owner steps ekhono baki ache — jototaratari sombhob kore felo.** Code theke secret sorano hoyeche, kintu purono secret Git history-te ekhono ache — tai rotation na korle secret safe hobe na.

## 1) Rotate / cancel the 3 exposed secrets (sobcheye age)

### OpenRouter API key
1. OpenRouter website-e login koro.
2. **Keys** page-e jao.
3. Purono key-ta **Delete / Revoke** koro.
4. Notun key banale seta **website code-e bosabe na**. Notun key sudhu server-e (Cloudflare Worker / Firebase Function) rakhte hobe.

### Telegram bot token
1. Telegram-e **@BotFather** kholo.
2. `/mybots` → tomar bot select koro → **API Token** → **Revoke current token**.
3. Notun token pele seta **website code-e bosabe na**. Order notification abar chaile server theke pathate hobe.

### ImgBB API key
1. ImgBB account-e login koro.
2. API / Settings theke purono key **delete/regenerate** koro.
3. Notun key **admin.html-e bosabe na**. Admin panel-e ekhon gallery theke sorasori chobi upload kora jay (Firebase Storage), ImgBB lage na.

> Mone rekho: sudhu file theke key muche dile hobe na. Purono key Git history-te theke jay. **Revoke/rotate koratai asol fix.**

## 2) Deploy Firestore rules (admin panel-er asol lock)

Admin page-er email check sudhu screen lock. Asol surakkha Firestore rules.

1. Phone browser-e **Firebase Console** kholo, project **mihadx-pro-bd** select koro.
2. **Build → Firestore Database → Rules** tab-e jao.
3. Repo-r `firestore.rules` file-er puro lekha copy kore Rules box-e paste koro (purono lekha muche).
4. **Publish** chap dao.
5. Admin hishebe obosshoi **Google login** diye dhuko (admin email verified thakte hobe).

### Test koro (khub important)
1. Ekta **onno / non-admin** account diye site-e login koro.
2. Order kore dekho — order save howa uchit, ar nijer order dekhte parar kotha.
3. Non-admin account diye `admin.html` khule dekho — dashboard/order list asha uchit na.
4. Admin Google account diye login kore dekho — orders, users, settings shob asha uchit.
5. Kono problem hole Firebase Console → Firestore → Rules-e giye ager version-e ferot jawa jay (version history thake), tarpor amake janao.

Rules ja kore:
- Games/packages/banners/notice/payment settings: sobai porte parbe, sudhu admin bodlate parbe.
- Customer sudhu nijer order banate/dekhte parbe.
- Orders/users/settings: sudhu admin.
- Notun order-e `accountPassword`/`accountBackupCode` thakte parbe (delivery-r jonno), kintu size limit ache; alada `password`/OTP field thakle reject hobe. Order sudhu admin ba oi customer porte parbe — onno keu password dekhte parbe na.
- Baki sob collection bondho (deny).

Future-e aro bhalo: admin account-e Firebase **custom claim `admin: true`** set kora (server/Admin SDK lage). Rules-e setao support kora ache.

## 3) Customer password/backup code — nirapod bebostha

Delivery-r jonno checkout-e password/backup code neya hoy, tobe:
- Password/backup **Telegram/WhatsApp message-e jay na**, sudhu Firestore order-e thake.
- Admin panel-e password/backup **lukano (••••)** thake; Show/Copy chaple tobei dekha jay.
- Order **Completed/Cancelled** korle password/backup **auto muche jay**. Chaile ageo **Delete password/backup** button diye muchte paro.
- Customer-ke bolo delivery shesh hole password change kore nite, OTP kauke na dite.

Purono order-er password-o muchte hobe:

1. Firebase Console → **Firestore Database → Data → orders** collection kholo.
2. Prottek purono order document khule dekho: `accountPassword` ba `accountBackupCode` field ache kina.
3. Thakle field-ta select kore **Delete field** koro. Order document muche felar dorkar nai.
4. Telegram-e purono order notification thakle sei message gulo **delete** koro.
5. WhatsApp-e kono customer password pathiye thakle sei chat message delete korte bolo / nije delete koro.
6. Customer-der bolo password change kore nite, jodi tara age password diye thake.

## 4) Ki ki feature bodleche

- **AI chat** → ekhon local FAQ support (order/payment/delivery/password safety). Kono API key lage na. Direct help-er jonno WhatsApp/Telegram support link ache.
- **Telegram order notification (browser theke)** → bondho. Order Firestore-e save hoy, customer success screen theke Order ID WhatsApp support-e pathay.
- **Admin gallery upload** → admin panel-e **"গ্যালারি থেকে ছবি বাছুন"** button diye phone gallery theke banner/notice/game/package chobi upload kora jay. Chobi Firebase Storage-e jay; Storage kaj na korle compressed chobi Firestore-e save hoy, tai upload bondho hobe na. Chaile ager moto https image URL-o paste kora jay.
- **Checkout password/backup code** → delivery-r jonno ache, kintu admin-e masked, Completed hole auto-delete, ar kono notification-e jay na. Screen-e warning ache: OTP kauke debe na, delivery-r por password change koro.

## 5) Feature gulo nirapod bhabe ferot anle

AI chat, Telegram notification, ba image upload abar chaile:
1. Ekta **Cloudflare Worker** ba **Firebase Function** banao (server).
2. API key/token sudhu server-er secret settings-e rakho.
3. Website sudhu sei server-ke call korbe. `index.html`-e `SUPPORT_PROXY_URL` placeholder ache — sekhane server-er URL bosbe, key na.
4. Server-e rate limit + admin/customer check bosao, jate onno keu tomar key khoroch korte na pare.

**Kokhonoi API key, bot token, ba password website-er HTML/JS code-e bosabe na.** GitHub public repo mane sobai dekhte pare.

## Owner checklist (baki kaj)

- [ ] OpenRouter purono key delete/revoke
- [ ] Telegram bot token revoke
- [ ] ImgBB purono key delete/regenerate
- [ ] Firestore rules publish + non-admin test
- [ ] Purono/completed order theke `accountPassword` / backup code field delete
- [ ] Payment method ager motoi: checkout-e sudhu bKash/Nagad
- [ ] (Optional) Storage rules publish — gallery upload-er jonno, section 6 dekho

## 6) Gallery upload — Storage rules publish (ekbar, optional kintu bhalo)

Gallery upload ekhon-i kaj korbe. Tobe chobi Firebase Storage-e rakhar jonno
ekbar Storage rules publish kore dao, tahole boro chobi-o shohoje uthbe:

1. Firebase Console → project **mihadx-pro-bd** → **Build → Storage**.
2. Storage age theke chalu na thakle **Get started** diye chalu koro.
3. **Rules** tab-e repo-r `storage.rules` file-er puro lekha paste kore **Publish** chap dao.
4. Rules-e sudhu admin Google email upload korte parbe; customer-ra sudhu chobi dekhte parbe.

Rules publish na kora porjonto gallery chobi compressed hoye Firestore-e save
hobe — site-e dekhabe, kintu chobi ektu choto size-e thakbe. Publish korle
porer upload gulo Storage-e jabe.

## 7) Telegram order notification — নিরাপদ proxy

Telegram notification এখন Cloudflare Worker proxy দিয়ে যায়, bot token
ওয়েবসাইটের কোডে থাকে না। Setup-এর পুরো বাংলা guide:
`TELEGRAM-NOTIFY-SETUP.md`। Worker code: `worker/telegram-notify.js`।
Admin Panel → Settings → "Telegram notify URL" ঘরে Worker URL বসালেই চালু।
