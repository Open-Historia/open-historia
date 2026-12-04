<!-- Open Historia — setting up the cloud Worker © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). -->
# Setting up the cloud (accounts, sync, leaderboard, public lobbies)

Nothing here has been created or deployed. This is the list of what the owner creates and clicks, in order, and what it is expected to cost on Cloudflare's free plan. The design is in [docs/accounts.md](../docs/accounts.md).

Until step 12 is done, every build hides accounts, sync, the leaderboard and public lobbies, and plays exactly as before.

## What you need

- The Cloudflare account that already holds openhistoria.com (Workers free plan is enough).
- A Google account for the Google Cloud console (Google sign-in only).
- Node 22 or newer, and a terminal in this folder (`cloud/`).

## The steps

1. **Install wrangler** (only on your machine): `npm install`, then `npx wrangler login`.

2. **D1, the database.** `npx wrangler d1 create oh-cloud`. Paste the `database_id` it prints over `PLACEHOLDER-D1-DATABASE-ID` in `wrangler.toml`. Then `npm run migrate:remote` (creates the tables from `migrations/`).

3. **R2, the encrypted blobs.** In the dashboard, R2 → enable it (Cloudflare asks for a payment method even for the free allowance). Set a billing notification (Manage account → Billing → Billable usage notifications, R2) at $1, so any charge is heard of at once; the Worker bounds R2 writes per day (`OH_SYNC_PUTS_PER_DAY_TOTAL`) so the free tier is not passed. Then `npx wrangler r2 bucket create oh-cloud-blobs`. No public access, no CORS: only the Worker reads it.

4. **Two secrets the Worker makes its tokens with.** Each one random, long, never written anywhere else:
   ```
   openssl rand -base64 48 | npx wrangler secret put OH_SESSION_SECRET
   openssl rand -base64 48 | npx wrangler secret put OH_PEPPER
   ```
   Both are needed: without either one (or with one shorter than 32 characters), accounts stay off. `OH_SESSION_SECRET` signs access tokens (changing it signs everyone out of their access tokens; refresh tokens still work). `OH_PEPPER` is mixed into what is kept of passwords and recovery codes: **never change it after the first sign-up**, or nobody can sign in with a password again (Google sign-in and recovery codes keep working, but a password would have to be reset with the recovery code).

5. **Turnstile** (free, stops scripts from making accounts). Dashboard → Turnstile → Add widget: name "Open Historia sign-in", hostname = the API's hostname from step 7 (for example `api.openhistoria.com`), widget mode Managed. Put the site key in `wrangler.toml` as `OH_TURNSTILE_SITE_KEY`, and the secret: `npx wrangler secret put OH_TURNSTILE_SECRET`. The game shows the widget from that hostname inside its own page, so the game's own addresses (the website, `localhost`, the Android app) do not need to be listed.

6. **Google sign-in** (optional: without it there is no Google button; email accounts still work).
   - <https://console.cloud.google.com/> → a new project "Open Historia".
   - APIs & Services → OAuth consent screen: External; app name "Open Historia"; user support email; app logo optional; app domain `openhistoria.com`; privacy policy `https://openhistoria.com/privacy/`; scopes: only `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile` (non-sensitive, so no Google review is needed); then Publish app (In production).
   - Credentials → Create credentials → OAuth client ID → **Web application**. Authorized redirect URIs: exactly `https://api.openhistoria.com/v1/auth/google/callback` (your step 7 hostname). No JavaScript origins are needed.
   - Put the client id in `wrangler.toml` as `OH_GOOGLE_CLIENT_ID`, and the secret: `npx wrangler secret put OH_GOOGLE_CLIENT_SECRET`.
   One client serves the website, the desktop app and Android: Google always comes back to the Worker, which forwards the code to the game's own place (docs/accounts.md, "Google").

7. **The API's address.** The edge cache (leaderboard, profiles, lobby list) does nothing on a `*.workers.dev` address, so give the Worker a custom domain on the openhistoria.com zone: in `wrangler.toml` uncomment `routes = [{ pattern = "api.openhistoria.com", custom_domain = true }]` and set `OH_PUBLIC_URL = "https://api.openhistoria.com"`. Wrangler creates the DNS record on deploy.

8. **Who moderates.** In `wrangler.toml`: `OH_APPEAL_CONTACT = "<where banned players write>"` (an email address or a page). Administrators are named in step 13, after you have an account: never by an email typed into a sign-up, which nobody checks (there is no email sender), and never in `wrangler.toml`, which is public.

9. **Imports of posted scenarios** (the leaderboard's third column). If `oh-import-counter` is deployed, uncomment the `[[services]]` binding in `wrangler.toml`. Without it that column stays at 0.

10. **TURN for public lobbies** (optional). `OH_TURN_MODE`:
    - `"none"` (default): public games connect directly, as invite-code games do: the host and each player see each other's network address. Free.
    - `"coturn"`: your own coturn (the `ops/` folder's VM setup): `OH_TURN_URLS = "turn:mp.example.org:3478?transport=udp"` and `npx wrangler secret put OH_TURN_SECRET` (coturn's `static-auth-secret`). Players then see only the relay's address.
    - `"cloudflare"`: Cloudflare Realtime TURN. Dashboard → Realtime → TURN Server → create a key, and save its ID (`uid`) and its secret, which is shown only then; `OH_CF_TURN_KEY_ID = "<the key ID>"` and `npx wrangler secret put OH_CF_TURN_API_TOKEN` (paste the key secret). The Worker asks Cloudflare for each connection credential (`generate-ice-servers`, checked against Cloudflare's docs 2026-12-02). Pricing (checked 2026-12-01): the first 1,000 GB a month free, then $0.05 per GB; a shared game moves a few MB per player per hour, so the free part is far beyond what public lobbies use. Read Cloudflare's Realtime pricing page before switching it on.

11. **Deploy:** `npx wrangler deploy`. Check: `curl https://api.openhistoria.com/v1/config` answers `"accounts": true`.

12. **Point the game at it.** Add `VITE_OH_CLOUD_URL=https://api.openhistoria.com` to `.env.web` and `.env.android`, and to the environment of the desktop installer workflows (`VITE_OH_CLOUD_URL` in `desktop-installer.yml`, `desktop-beta.yml`). Rebuild. The Android build picks up Capacitor's App and Browser plugins (`mobile/package.json`) on its `cap sync`.

13. **First run, and the first administrator.** Make your account in the website. Then name it administrator in one of two ways (both are secrets, kept out of the public repository; administrators name moderators from the moderation page):
    - **By account id** (works for any account): find your id in D1 (`npx wrangler d1 execute oh-cloud --remote --command "SELECT id, display_name FROM accounts"`), then `npx wrangler secret put OH_ADMIN_ACCOUNTS` and paste it (several: comma separated).
    - **By a Google sign-in**: `npx wrangler secret put OH_ADMIN_EMAILS` with your Google address. It counts only for an account signed in with Google, whose address Google has verified; a password account with that address never becomes administrator.
    The role follows within 30 minutes (the next token renewal), or at once on signing in again; removing an id or address takes the role away the same way. Then open Account → Moderation and check the moderation page opens. Sign in on a second device and watch a game arrive.

14. **Email verification** is off and has no sender. To turn it on later, an email provider must be wired into `cloud/src/` (none is), then `OH_MAIL_PROVIDER` and `OH_EMAIL_VERIFY = "on"`. Until then addresses are not verified; nothing is ever emailed.

## Settings you may change

| Setting | Default | What |
|---|---|---|
| `OH_SYNC_QUOTA_MB` | 100 | Space per account for synced things (encrypted, compressed). |
| `OH_SYNC_MAX_ITEM_MB` | 64 | The largest single item (a game or scenario, before compression). |
| `OH_SYNC_PUTS_PER_DAY` | 4,000 | Chunks one account may upload in a UTC day (each is one R2 write). A full first sync of a 100 MB quota is about 3,200. Past it, sync waits for the next day and says so. |
| `OH_SYNC_PUTS_PER_DAY_TOTAL` | 30,000 | Chunks everyone together may upload in a UTC day: 900,000 a month, under R2's free 1,000,000 writes with room for the leaderboard and profiles. Past it, sync waits for the next day. Raise it only with a spending notification set (step 3). |
| `OH_LOBBY_VERIFIED_ONLY` | off | `on`: public lobbies only for accounts signed in with Google, so a banned player cannot come back with a made-up address. Off, a ban follows the address or Google account it was given to, even through deleting the account and signing up again. |
| `OH_MAX_TURNS_PER_DAY` | 600 | Turns one account may add to the leaderboard in a UTC day. |
| `OH_MAX_TOKENS_PER_DAY` | 30,000,000 | Output tokens one account may add in a UTC day. |
| `OH_TURN_TTL_SECONDS` | 43200 | With a TURN relay, how long a credential lasts, and so how long a relayed game connection can last: the game does not renew one mid-game. 12 hours; at most 172800 (Cloudflare's 48 h). |
| `OH_ACCESS_TTL_SECONDS` | 1800 | Access token lifetime: how long the lobby, which checks tokens without the database, can go on seeing a token made before a ban or mute (both are also pushed to open sockets at once). Every other signed-in request checks its session, so signing out, revoking a device, a password change and a deletion count at once. |
| `OH_APP_ORIGINS` | the site, the apps, localhost | Pages allowed to call the API. |

## Expected use of the free plan

Per **100 daily active players**, each signed in, playing about two hours a day with twenty time skips, on two devices, a fifth of them in public lobbies. The game syncs when it starts, when the player goes back to the menu or puts the game away, and at most every fifteen minutes while things change, never per action.

| Service | Free allowance | Expected per 100 DAU | Share |
|---|---|---|---|
| Workers requests | 100,000 / day | ~8,000 / day (≈80 a player: ~10 syncs × 3–4 requests, token renewals every 30 min, stats batches, the leaderboard and profiles, the lobby) | 8 % |
| D1 rows written | 100,000 / day | ~12,000 / day (≈120 a player, counting the index entries D1 also counts: a token renewal is 4 rows, about 8 a day; each sync that changed something about 7 (two for its upload, the revision, each changed item and its revision index); a stats batch about 4; the cron one per account it looks at, at most 4 a day) | 12 % |
| D1 rows read | 5,000,000 / day | ~150,000 / day (each signed-in request checks its session: one read; the hourly leaderboard reads the whole `stats` table, since its indexes cost more in writes than they saved in reads) | 3 % |
| D1 storage | 5 GB | ~25 MB (one small row per item; sessions; stats) | <1 % |
| R2 class A (writes, lists) | 1,000,000 / month | ~390,000 / month (≈120 chunk uploads a player a day, each sync uploading only the chunks that changed, about 12; the cron's listings, a few a day per account; profiles and the leaderboard). Bounded at 30,000 chunk uploads a day in all (`OH_SYNC_PUTS_PER_DAY_TOTAL`) | 39 % |
| R2 class B (reads) | 10,000,000 / month | ~1,000,000 / month (the other device's downloads; a HEAD for each chunk an upload or a commit names, which is how the Worker knows what the account holds without a database row per chunk; edge-cache misses) | 10 % |
| R2 storage | 10 GB | ~3 GB (≈30 MB a player; at most `OH_SYNC_QUOTA_MB` each) | 30 % |
| Durable Object requests | 100,000 / day | ~3,000 / day (lobby sockets, messages at 1/20, alarms; keepalive pings are answered without waking it) | 3 % |
| Durable Object duration | 13,000 GB-s / day | well under 1 % (hibernates between messages) | <1 % |
| Durable Object storage writes | 100,000 / day | a few hundred (one per room change) | <1 % |
| KV | not used | – | – |
| Cache API, Turnstile, cron triggers | free | 24 cron runs a day | – |

**What runs out first:** R2 storage, if players fill their quota (100 players × 100 MB = 10 GB); typical use reaches it at around 300 active players. Next, R2 class A writes at roughly 250 heavy daily players: there the daily bound makes sync wait for the next day instead of billing. Then D1 writes at about 800, and Workers requests at about 1,200. Lower `OH_SYNC_QUOTA_MB` to stretch storage. On the free plan a limit that is reached makes the requests of that kind fail until 00:00 UTC (R2: until the month turns); the game says "sync stopped" and keeps everything on the device, and single player is never affected.

The TURN relay (step 10) is the only part that can cost money, and only in `"cloudflare"` mode past 1,000 GB a month.

**Limits worth knowing:**
- Every signed-in write (sync, stats, achievements, scenario claims, reports) is limited to 120 a minute per account (`WRITE_LIMITER`), and sign-in to 10 a minute per address (`AUTH_LIMITER`). Both are counted per Cloudflare location, not worldwide. For a wider net, add a free WAF rate-limiting rule on `api.openhistoria.com/v1/*` by IP in the dashboard (Security → WAF → Rate limiting rules).
- One Durable Object holds the whole public lobby: at most 1,000 sockets, 8 per account. About 125 throwaway accounts could fill it. Sign-up passes Turnstile, a ban follows the address or Google account it was given to, and `OH_LOBBY_VERIFIED_ONLY = "on"` keeps public lobbies to Google accounts if that is ever needed.
