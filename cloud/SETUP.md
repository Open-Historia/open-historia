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

3. **R2, the encrypted blobs.** In the dashboard, R2 → enable it (Cloudflare asks for a payment method even for the free allowance). Set a billing notification (Manage account → Billing → Billable usage notifications, R2) at $1, so any charge is heard of at once. The Worker counts every R2 write, listing and read that a signed-in player can cause, per day, and refuses past the day's totals ("The day's budget" below), so the free tier is not passed by them; what it cannot count is in "Limits worth knowing". Then `npx wrangler r2 bucket create oh-cloud-blobs`. No public access, no CORS: only the Worker reads it.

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

11. **Deploy:** `npx wrangler deploy` (it also applies nothing to the database: run `npm run migrate:remote` again after every update that adds a file to `migrations/`). Check: `curl https://api.openhistoria.com/v1/config` answers `"accounts": true` and `"turnstile": true`. `"turnstile": false` means the robot check is off (its secret or its site key is missing, step 5): do not open sign-up to players like that.

12. **Point the game at it.** Add `VITE_OH_CLOUD_URL=https://api.openhistoria.com` to `.env.web` and `.env.android`, and to the environment of the desktop installer workflows (`VITE_OH_CLOUD_URL` in `desktop-installer.yml`, `desktop-beta.yml`). Rebuild. The Android build picks up Capacitor's App and Browser plugins (`mobile/package.json`) on its `cap sync`. **Before pointing builds at it**, do step 13's first run with a real library (the largest you have) and look at the Worker's CPU time in the dashboard (Workers & Pages → the Worker → Metrics): the free plan gives a request 10 ms, and nothing here was measured on Cloudflare itself ("Expected use", CPU time).

13. **First run, and the first administrator.** Make your account in the website. Then name it administrator in one of two ways (both are secrets, kept out of the public repository; administrators name moderators from the moderation page):
    - **By account id** (works for any account, and the one to prefer: it rests on nothing but the id): find your id in D1 (`npx wrangler d1 execute oh-cloud --remote --command "SELECT id, display_name FROM accounts"`), then `npx wrangler secret put OH_ADMIN_ACCOUNTS` and paste it (several: comma separated).
    - **By a Google sign-in**: `npx wrangler secret put OH_ADMIN_EMAILS` with your Google address. It counts only for an account signed in with Google, whose address Google says it has verified; a password account with that address never becomes administrator. Google's own documentation says that flag can be out of date for addresses Google does not host (a company or school domain), so for such an address use the account id.
    The role is in the next token (within 30 minutes, or at once on signing in again), and the moderation page and its actions follow the settings at every request: an id or address removed from them loses the role at once. Then open Account → Moderation and check the moderation page opens. Sign in on a second device and watch a game arrive.

14. **Email verification** is off and has no sender. To turn it on later, an email provider must be wired into `cloud/src/` (none is), then `OH_MAIL_PROVIDER` and `OH_EMAIL_VERIFY = "on"`. Until then addresses are not verified; nothing is ever emailed.

## Settings you may change

| Setting | Default | What |
|---|---|---|
| `OH_SYNC_QUOTA_MB` | 100 | Space per account for synced things in R2 (encrypted, compressed). |
| `OH_SYNC_MAX_ITEM_MB` | 64 | The largest single item (a game or scenario, before compression). |
| `OH_SYNC_MAX_CHUNKS` | 12,000 | Chunks one account may hold in R2. A full 100 MB is about 3,200 to 5,000. Also what keeps a listing of an account's chunks to twelve pages. |
| `OH_SYNC_MAX_INDEX_KB` | 1,024 | What one account's rows may take in D1 (each item's chunk list and sealed description, and 200 bytes a row). A full account is about 300 KB. |
| `OH_SYNC_PUTS_PER_DAY` | 1,500 | R2 class A operations one account may cause in a UTC day: a chunk stored, a page of a listing. A library of 100 MB takes two or three days to go up the first time; a typical one (30 MB, about 1,000 chunks) one. Past it, sync waits for the next day and says so; what was committed stays. |
| `OH_SYNC_PUTS_PER_DAY_TOTAL` | 25,000 | The same for everyone together: 750,000 a month, which with the cron's own (below) stays under R2's free 1,000,000. Raise it only with a spending notification set (step 3). |
| `OH_SYNC_READS_PER_DAY` | 10,000 | R2 class B operations one account may cause in a UTC day: a HEAD for each chunk of an upload, a downloaded chunk. A new device takes down 10,000 chunks a day. |
| `OH_SYNC_READS_PER_DAY_TOTAL` | 200,000 | The same for everyone together: 6,000,000 a month of R2's free 10,000,000. |
| `OH_SYNC_ROWS_PER_DAY` | 3,000 | D1 rows the sync store may write for one account in a UTC day (3 an upload or a download, 4 and 2 an item for a commit). |
| `OH_SYNC_ROWS_PER_DAY_TOTAL` | 60,000 | The same for everyone together: 60 % of D1's free 100,000 a day, so sync can never use up the writes that signing in needs. |
| `OH_CHANGES_PER_DAY` | 300 | An account's other signed-in writes in a UTC day: stats batches, achievements, its name, the leaderboard switch, scenario claims, reports, signing a device out, the vault's keys. |
| `OH_LOBBY_VERIFIED_ONLY` | off | `on`: public lobbies only for accounts signed in with Google, so a banned player cannot come back with a made-up address. Off, a ban follows the address or Google account it was given to, even through deleting the account and signing up again. |
| `OH_MAX_TURNS_PER_DAY` | 600 | Turns one account may add to the leaderboard in a UTC day. |
| `OH_MAX_TOKENS_PER_DAY` | 30,000,000 | Output tokens one account may add in a UTC day. |
| `OH_TURN_TTL_SECONDS` | 43200 | With a TURN relay, how long a credential lasts, and so how long a relayed game connection can last: the game does not renew one mid-game. 12 hours; at most 172800 (Cloudflare's 48 h). |
| `OH_ACCESS_TTL_SECONDS` | 1800 | Access token lifetime. Every signed-in request except the lobby's checks its session in the database, so signing out, revoking a device, a password change and a deletion count at once whatever this is. The lobby checks tokens without the database, and so keeps a token up to this long: a deleted account can still open the lobby's listing that long. A ban and a mute do not wait for it: both are pushed to the lobby, which closes or marks the account's open sockets at once and keeps its own list for the sockets opened later with a token made before. |
| `OH_APP_ORIGINS` | the site, the apps, localhost | Pages allowed to call the API. |

## The day's budget

The rule: Cloudflare's free plan, as little of it as possible, and one player must never be able to stop the rest. So everything a signed-in player can make the Worker spend is counted per UTC day **before** it is spent, and a request past a bound is refused having cost one database read and no R2 call (`cloud/src/budget.js`).

| What is counted | One account | One network address | Everyone |
|---|---|---|---|
| R2 class A (a chunk stored, a page of a listing) | 1,500 | 3,000 | 25,000 |
| R2 class B (a HEAD, a downloaded chunk) | 10,000 | 20,000 | 200,000 |
| D1 rows written by sync | 3,000 | 6,000 | 60,000 |
| Other signed-in writes | 300 | – | – |

- **The address** is counted because an account costs only a Turnstile pass: all the accounts behind one address (an IPv6 /64 counts as one) share two accounts' worth. It is kept as a keyed hash that changes every day and is deleted two days later (the privacy policy says so).
- **The reserve.** Once half of a day's total is spent, an account and an address keep a fifth of their share for the rest of that day (300 uploads, 2,000 reads, 600 rows an account). The second half then goes round in portions the size of an ordinary day's play; a first sync of a large library goes on the next day.
- **What it takes to reach a total.** Stopping uploads for everyone for the rest of a UTC day takes at least 26 network addresses and 52 accounts spending all they may, that day, and again every day (downloads and commits: 30 addresses). Round one's numbers let eight accounts do it.
- **What a refusal looks like.** 429 `sync-daily-limit` (the account's day), 429 `sync-daily-limit-network` (the address's), 503 `sync-busy` (everyone's), 429 `daily-limit` (other writes). The game says sync goes on tomorrow; nothing on the device is lost, and single player, signing in and the lobbies are not affected.
- **What an account may hold** does not pass with the day: 100 MB and 12,000 chunks in R2, 1 MB of rows in D1 (413 `quota`, 413 `too-many-items`).
- **One request's work is bounded too:** 64 chunks an upload or a download; 24 items, 2,048 new chunks and 1 MB a commit (the device sends at most 20 items, 500 new chunks and 512 KB, and commits as it goes). A commit that adds many chunks checks them against a listing of the account's chunks (one class A operation a thousand) instead of a HEAD each.
- **The cron's own R2 listings** (looking for chunks nothing points at, emptying deleted accounts) are at most 3,000 a day, and it writes at most 100 public profiles an hour: a player's request never writes a profile's file after the first.

## Expected use of the free plan

Per **100 daily active players**, each signed in, playing about two hours a day with twenty time skips, on two devices, a fifth of them in public lobbies. The game syncs when it starts, when the player goes back to the menu or puts the game away, and at most every fifteen minutes while things change, never per action. Measured on the tests' stand-ins (D1 as SQLite, R2 in memory), not on Cloudflare: a sync after a time skip of a 3 MB game is 3 requests, 9 rows written, 2 chunks stored and 4 R2 reads; the other device receiving it is 2 requests, 3 rows and 2 reads; a sync with nothing changed is 1 request and writes nothing.

| Service | Free allowance | Expected per 100 DAU | Share | Bounded at |
|---|---|---|---|---|
| Workers requests | 100,000 / day | ~8,000 / day (≈80 a player: ~10 syncs × 3–4 requests, token renewals every 30 min, stats batches, the leaderboard and profiles, the lobby), and 72 runs of the cron | 8 % | not by the Worker (below) |
| Workers CPU time | 10 ms a request | Not measured. The largest requests are a commit (at most 1 MB of JSON; the device sends at most 512 KB and 20 items) and an achievements report (at most 128 KB) | – | step 12: look at it after the first deploy |
| D1 queries | 50 a request, and a run of the cron | A commit of 24 items is 35; a run of the cron at most 35 (`cloud/test/budget.test.js` counts them) | – | by the code |
| D1 rows written | 100,000 / day | ~18,000 / day (≈180 a player, counting the index entries D1 also counts: a token renewal is 4 rows, about 8 a day; each sync that changed something 9, and 3 on the device that receives it; a stats batch about 5; the cron about 4) | 18 % | sync: 60,000 / day in all. Signing in and renewing: per minute and address, not per day (below) |
| D1 rows read | 5,000,000 / day | ~200,000 / day (each signed-in request checks its session: one read; each counted request reads its three counters; the hourly leaderboard reads the whole `stats` table, since its indexes cost more in writes than they saved in reads) | 4 % | – |
| D1 storage | 500 MB a database (5 GB an account) | ~25 MB (one small row per item; sessions; stats) | 5 % | 1 MB of sync rows an account |
| R2 class A (writes, lists) | 1,000,000 / month | ~420,000 / month (≈120 chunk uploads a player a day, each sync uploading only the chunks that changed, about 12; a listing for a commit that adds more than ten chunks; the cron's listings, a few a day per account; profiles and the leaderboard) | 42 % | 913,000 / month: 25,000 a day by players, 3,000 by the cron's listings, 2,400 profiles and 24 leaderboards; and one profile for each new account |
| R2 class B (reads) | 10,000,000 / month | ~1,000,000 / month (a HEAD for each chunk an upload names; the other device's downloads; a HEAD for each chunk of a small commit; edge-cache misses of profiles and the leaderboard) | 10 % | 6,000,000 / month by sync; cache misses are not counted |
| R2 storage | 10 GB | ~3 GB (≈30 MB a player; at most `OH_SYNC_QUOTA_MB` each) | 30 % | 100 MB an account |
| Durable Object requests | 100,000 / day | ~3,000 / day (lobby sockets, messages at 1/20, alarms; keepalive pings are answered without waking it) | 3 % | – |
| Durable Object duration | 13,000 GB-s / day | well under 1 % (hibernates between messages) | <1 % | – |
| Durable Object storage writes | 100,000 / day | a few hundred (one per room change, ban or mute) | <1 % | – |
| KV | not used | – | – | – |
| Cache API, Turnstile, cron triggers | free | 72 cron runs a day (three an hour: `[triggers]` in `wrangler.toml`) | – | – |

**What runs out first:** R2 class A at roughly 210 heavy daily players: there the day's total makes sync wait for the next day instead of billing. Then R2 storage, if players fill their quota (100 players × 100 MB = 10 GB); typical use reaches it at around 300 active players. Then the day's total of sync rows at about 460, and Workers requests at about 1,200. Lower `OH_SYNC_QUOTA_MB` to stretch storage. On the free plan a limit of Cloudflare's that is reached makes the requests of that kind fail until 00:00 UTC (R2: until the month turns); the game says "sync stopped" and keeps everything on the device, and single player is never affected.

**What can cost money:** the TURN relay (step 10) in `"cloudflare"` mode past 1,000 GB a month; and R2, which has a payment method, if its free allowance were passed. The Worker bounds what players can spend of R2 under that allowance (the table's last column); the notification of step 3 is what tells you if anything else did.

**Limits worth knowing:**
- **Requests are not bounded by the Worker.** Anyone, signed in or not, can send requests until the plan's 100,000 a day are gone, and then every request fails until 00:00 UTC. Only Cloudflare can stop that before it reaches the Worker: add a free WAF rate-limiting rule on `api.openhistoria.com/v1/*` by IP in the dashboard (Security → WAF → Rate limiting rules).
- **Signing in is bounded per minute, not per day.** Sign-in, sign-up and recovery are limited to 10 a minute per address (`AUTH_LIMITER`), and every other signed-in write to 120 a minute per account (`WRITE_LIMITER`); both are counted per Cloudflare location, not worldwide. A sign-in writes about 5 rows and a token renewal 4, and neither is counted in the day's budget: someone with a valid account who signs in or renews in a loop all day can still use a large part of D1's daily writes. The WAF rule above is what limits that too.
- **The free plan's 50 D1 queries** per request and per run of the cron are read from Cloudflare's D1 limits page (2026-12-07), with every statement of a batch counted as one, which is the careful reading. The code stays inside that; nothing was run on Cloudflare to see where the real line is.
- **One database is 500 MB** on the free plan. Sync's rows are bounded at 1 MB an account (about 300 KB for a full one), so sync alone fills it at no fewer than 500 accounts each holding all they may; sessions, stats and reports are small. Watch the database's size in the dashboard past a few hundred accounts.
- One Durable Object holds the whole public lobby: at most 1,000 sockets, 8 per account. About 125 throwaway accounts could fill it. Sign-up passes Turnstile, a ban follows the address or Google account it was given to, and `OH_LOBBY_VERIFIED_ONLY = "on"` keeps public lobbies to Google accounts if that is ever needed.
- A ban or mute follows an email address typed at sign-up, which nobody verifies. Someone can get an address banned that is not theirs; its owner, signing up later, is told the ban came with the address, and the moderation page shows it as inherited, so lifting it is one look.
