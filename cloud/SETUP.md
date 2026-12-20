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

3. **R2, the encrypted blobs.** In the dashboard, R2 → enable it (Cloudflare asks for a payment method even for the free allowance). Set a billing notification (Manage account → Billing → Billable usage notifications, R2) at $1, so any charge is heard of at once. The Worker counts every R2 write, listing and read that a signed-in player can cause, per day, and refuses past the day's totals ("The day's budget" below), and it refuses new uploads once everyone's synced things reach a ceiling under the free 10 GB (`OH_SYNC_TOTAL_GB`), so the free tier is not passed by them; what it cannot count is in "Limits worth knowing". Then `npx wrangler r2 bucket create oh-cloud-blobs`. No public access, no CORS: only the Worker reads it.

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
    The role is in the next token (within four hours, or at once on signing in again), and the moderation page and its actions follow the settings at every request: an id or address removed from them loses the role at once. Then open Account → Moderation and check the moderation page opens. Press Sync (beside your name in the main menu), sign in on a second device, press Sync there and watch a game arrive: sync runs only when it is pressed.

14. **Email verification** is off and has no sender. To turn it on later, an email provider must be wired into `cloud/src/` (none is), then `OH_MAIL_PROVIDER` and `OH_EMAIL_VERIFY = "on"`. Until then addresses are not verified; nothing is ever emailed.

15. **The hub's token (optional): moderating Community posts.** Moderators and administrators manage the community hub's posts (GitHub issues of `Open-Historia/Open-historia-scenarios`) from the moderation page and the game's Community tab: put a post under review and take it off (moderators), pin it, give it any of the hub's existing labels, take it down (close) and restore it, lock its comments (administrators). The Worker does it through GitHub with a token of its own; without the token these tools say they are not set up and stay hidden, and nothing else changes. Make the token on GitHub, signed in as an account that may triage the hub repository (a maintainer's):
    - **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.**
    - **Resource owner:** `Open-Historia`. **Repository access:** *Only select repositories* → `Open-Historia/Open-historia-scenarios`, nothing else.
    - **Repository permissions:** **Issues: Read and write**. Metadata: Read-only is added by GitHub on its own. Nothing else (no Contents, no Pull requests, no Actions, no Administration, no account permissions).
    - **Expiration:** your choice (a year at most; GitHub asks). When it runs out the tools say GitHub refused the token: make a new one the same way and put it again.
    - If the organization approves fine-grained tokens, approve it under the organization's Settings → Personal access tokens → Pending requests.
    - Then, from `cloud/`: `npx wrangler secret put OH_HUB_TOKEN` and paste it. No deploy needed; the next request uses it.

    A label or state changed with this token is the token owner's change on GitHub (the hub's timeline shows that account; the moderators' log records who asked and why), and it starts the hub's workflows (the index, Reviews, Background music, Detailed maps) exactly as a maintainer's click does: a change made with a workflow's own `GITHUB_TOKEN` would not. `OH_HUB_REPO` (a `[vars]` entry, `owner/name`) points the tools at another repository, for testing; it defaults to the hub.

    Once the publisher app (step 16) is set up, the hub tools use the App's token instead and `OH_HUB_TOKEN` may be deleted (`npx wrangler secret delete OH_HUB_TOKEN`): a moderator's change then shows on GitHub as made by the App.

16. **The publisher app (optional): publishing in one click.** A signed-in player publishes a scenario from the game without a GitHub account: the game sends the file to the Worker, which keeps it in R2 (`hub/files/<sha256>.<ext>`, served until its player removes the post at `https://api.openhistoria.com/v1/hub/files/<sha256>/<name>`), and the post is made on the hub by a GitHub App. The post names the player (its "Made by", and the lines `Open-Historia-Account` and `Open-Historia-Name`, which the hub's workflow trusts only on the App's posts), so the Community tab shows the player's Open Historia name and links to their profile. Without the App the game keeps the GitHub route and nothing else changes (`/v1/config` says `"publishing": false`). Make the App once, signed in as an owner of the `Open-Historia` organization:
    - **github.com/organizations/Open-Historia/settings/apps → New GitHub App.**
    - **GitHub App name:** `Open Historia Publisher`. **Homepage URL:** `https://openhistoria.com`.
    - **Webhook:** untick **Active** (no webhook, no URL, no secret).
    - **Repository permissions:** **Issues: Read and write**, and **Metadata: Read-only** (GitHub adds it with Issues). Nothing else: no Contents, no Pull requests, no Actions, no Administration, no organization or account permissions. No events to subscribe to.
    - **Where can this GitHub App be installed?** *Only on this account*. Press **Create GitHub App**.
    - On the App's page: note the **App ID** (a number, under "About"). Then **Private keys → Generate a private key**: a `.pem` file downloads. Keep it only as long as it takes to put it as a secret, then delete it.
    - **Install App** (left menu) → **Install** on `Open-Historia` → **Only select repositories** → `Open-historia-scenarios` → **Install**. The page you land on is `github.com/organizations/Open-Historia/settings/installations/<number>`: that number is the **installation id**.
    - From `cloud/`, the three secrets: `npx wrangler secret put OH_GH_APP_ID` (the App ID), `npx wrangler secret put OH_GH_APP_INSTALLATION` (the installation id), and the key, from the file: `npx wrangler secret put OH_GH_APP_KEY < path/to/the-key.pem` (on Windows PowerShell: `Get-Content -Raw path\to\the-key.pem | npx wrangler secret put OH_GH_APP_KEY`). GitHub's file begins `-----BEGIN RSA PRIVATE KEY-----` (PKCS#1); the Worker reads that as it is, and PKCS#8 (`-----BEGIN PRIVATE KEY-----`) too. To convert it anyway: `openssl pkcs8 -topk8 -nocrypt -in the-key.pem -out the-key-pkcs8.pem`.
    - Check: `curl https://api.openhistoria.com/v1/config` answers `"publishing": true`. No deploy is needed for secrets.

    The hub's workflow knows the App's posts by their author, the App's bot account `open-historia-publisher[bot]`; if the App is given another name, set the hub repository's Actions variable `HUB_PUBLISHER_LOGIN` to `<its-slug>[bot]`. A player banned or stopped from publishing by a moderator is refused. What a player may send is bounded by the settings below (`OH_HUB_*`); the files share R2's free 10 GB with sync (`OH_SYNC_TOTAL_GB` 8 + `OH_HUB_FILES_TOTAL_GB` 1). To stop the App at once: GitHub → the organization's Settings → GitHub Apps → Open Historia Publisher → **Suspend** (or delete the secrets).

17. **Permissions.** What each moderator may do is a list of permissions an administrator grants from the moderation page (a player's page → Permissions: a box each, with "Moderator" and "Administrator's permissions" filling them in one click). Administrators are still only the settings' (step 13), and hold every permission. Every grant and revocation is in the log.

    | Permission | Lets its holder |
    |---|---|
    | `reports.read` | read reports and close them |
    | `sanctions.warn` | warn a player |
    | `sanctions.mute` | mute in multiplayer, and stop an account publishing to the hub |
    | `sanctions.ban` | ban from multiplayer |
    | `stats.reset` | reset an account's stats |
    | `names.rename` | rename an account |
    | `profiles.hide` | hide a profile and show it again |
    | `hub.review` | put a hub post under review and take it off |
    | `hub.pin` | pin a hub post and unpin it |
    | `hub.labels` | put the hub's other labels on a post and take them off |
    | `hub.takedown` | take a hub post down and restore it |
    | `hub.lock` | lock a post's comments and unlock them |
    | `accounts.list` | list every account |
    | `accounts.delete` | delete an account |
    | `permissions.grant` | grant and take away permissions: only those they hold themselves, never their own, never another granter's; only an administrator grants this one |

    "Moderator" is the first eight (what moderators could do before permissions existed: migration `0006` gave it to every moderator); "Administrator's permissions" is all of them, and still does not make anyone an administrator.

## Settings you may change

| Setting | Default | What |
|---|---|---|
| `OH_SYNC_TOTAL_GB` | 8 | **The storage ceiling.** What ALL accounts may store in R2 together. R2's free storage is 10 GB in all and R2 bills past it, so once this is reached new uploads are refused with a message (`storage-full`) and everything else keeps working. 8 leaves room for the profiles, the leaderboard and what is uploaded between the cron's hourly counts. Raise it if you choose to pay for storage ($0.015 a GB a month past 10 GB: 100 GB is about $1.35 a month). |
| `OH_SYNC_QUOTA_MB` | 25 | Space ONE account has for synced things in R2 (encrypted, compressed): some twenty-five ordinary games, or a few with their own scenarios. With the ceiling at 8 GB that is 320 accounts filled to the brim, or about 4,000 at a typical 2 MB (scenarios from the community are not uploaded: below). Raise it together with `OH_SYNC_TOTAL_GB`. |
| `OH_SYNC_MAX_ITEM_MB` | 64 | The largest single item (a game or scenario, before compression). |
| `OH_SYNC_MAX_PACKS` | 2,000 | Packs (R2 objects) one account may hold. A sync is one pack, and the cron removes a pack once nothing points at it, so an account holds a few dozen. Also what keeps a listing of an account's packs to two pages. |
| `OH_SYNC_MAX_INDEX_KB` | 512 | What one account's rows may take in D1 (each item's chunk list, where its chunks are, its sealed description, and 200 bytes a row). A typical account is 30 to 60 KB. |
| `OH_SYNC_TOTAL_INDEX_MB` | 300 | **The database's ceiling.** What every account's rows may take in D1 together. A free D1 database is 500 MB, and a full one refuses every write, signing in among them; past this a sync that would add to the rows is refused (`storage-full`) instead. On the paid plan a database is 10 GB: raise it then. |
| `OH_SYNC_PUTS_PER_DAY` | 200 | R2 class A operations one account may cause in a UTC day: a pack stored. A press of Sync stores one; a first sync of a full 25 MB account, four. Past it, sync says when the day turns; what was committed stays. |
| `OH_SYNC_PUTS_PER_DAY_TOTAL` | 15,000 | The same for everyone together: 450,000 a month, which with the cron's own (below: its listings, and a profile a day for each account that reported) stays under R2's free 1,000,000. Raise it only with a spending notification set (step 3). |
| `OH_SYNC_READS_PER_DAY` | 2,000 | R2 class B operations one account may cause in a UTC day: a look whether a pack is there (one an upload, one for each pack a commit adds), a downloaded pack. |
| `OH_SYNC_READS_PER_DAY_TOTAL` | 200,000 | The same for everyone together: 6,000,000 a month of R2's free 10,000,000. |
| `OH_SYNC_ROWS_PER_DAY` | 3,000 | D1 rows the sync store may write for one account in a UTC day (3 an upload or a download; 4 and 2 an item for a commit, with or without its pack). |
| `OH_SYNC_ROWS_PER_DAY_TOTAL` | 60,000 | The same for everyone together: 60 % of D1's free 100,000 a day, so sync can never use up the writes that signing in needs. |
| `OH_CHANGES_PER_DAY` | 300 | An account's other signed-in writes in a UTC day: stats batches, achievements, its name, the leaderboard switch, scenario claims, reports, signing a device out, the vault's keys. |
| `OH_LOBBY_VERIFIED_ONLY` | off | `on`: public lobbies only for accounts signed in with Google, so a banned player cannot come back with a made-up address. Off, a ban follows the address or Google account it was given to, even through deleting the account and signing up again. |
| `OH_MAX_TURNS_PER_DAY` | 600 | Turns one account may add to the leaderboard in a UTC day. |
| `OH_MAX_TOKENS_PER_DAY` | 30,000,000 | Output tokens one account may add in a UTC day. |
| `OH_TURN_TTL_SECONDS` | 43200 | With a TURN relay, how long a credential lasts, and so how long a relayed game connection can last: the game does not renew one mid-game. 12 hours; at most 172800 (Cloudflare's 48 h). |
| `OH_ACCESS_TTL_SECONDS` | 14400 | Access token lifetime: four hours, so a session of play renews its token once (a renewal is a request and three rows; at 30 minutes it was the largest single cost per player). Every signed-in request except the lobby's checks its session in the database, so signing out, revoking a device, a password change and a deletion count at once whatever this is. The lobby checks tokens without the database, and so keeps a token up to this long: a deleted account can still open the lobby's listing that long. A ban and a mute do not wait for it: both are pushed to the lobby, which closes or marks the account's open sockets at once and keeps its own list for the sockets opened later with a token made before. |
| `OH_APP_ORIGINS` | the site, the apps, localhost | Pages allowed to call the API. |
| `OH_HUB_FILE_MB` | 25 | The largest file a player may publish through the server (GitHub's own limit for a file dragged into a post; at most 95). Images (a cover) at most 10 MB. |
| `OH_HUB_FILES_TOTAL_GB` | 1 | What every published file may take in R2 together. Past it publishing through the server says to publish on GitHub instead. |
| `OH_HUB_FILES_PER_DAY` | 20 | Files one account may publish through the server in 24 hours (a scenario and its cover are two). |
| `OH_HUB_MB_PER_DAY` | 150 | What those files may weigh together, per account and 24 hours. |
| `OH_HUB_POSTS_PER_DAY` | 10 | Posts one account may make through the server in 24 hours. |

## The day's budget

The rule: Cloudflare's free plan, as little of it as possible, and one player must never be able to stop the rest. So everything a signed-in player can make the Worker spend is counted per UTC day **before** it is spent, and a request past a bound is refused having cost one database read and no R2 call (`cloud/src/budget.js`).

| What is counted | One account | One network address | Everyone |
|---|---|---|---|
| R2 class A (a pack stored: one a sync) | 200 | 400 | 15,000 |
| R2 class B (a look whether a pack is there, a downloaded pack) | 2,000 | 4,000 | 200,000 |
| D1 rows written by sync | 3,000 | 6,000 | 60,000 |
| Other signed-in writes | 300 | – | – |

- **The address** is counted because an account costs only a Turnstile pass: all the accounts behind one address (an IPv6 /64 counts as one) share two accounts' worth. It is kept as a keyed hash that changes every day and is deleted two days later (the privacy policy says so).
- **The reserve.** Once half of a day's total is spent, an account and an address keep a fifth of their share for the rest of that day (40 packs, 400 reads, 600 rows an account). The second half then goes round in portions far larger than an ordinary day's sync; a first sync of a large library goes on the next day.
- **What it takes to reach a total.** Stopping commits for everyone for the rest of a UTC day takes at least 30 network addresses and 60 accounts spending all the rows they may, that day, and again every day; stopping uploads, about 115 addresses; downloads, 150.
- **What a refusal looks like.** 429 `sync-daily-limit` (the account's day), 429 `sync-daily-limit-network` (the address's), 503 `sync-busy` (everyone's), 429 `daily-limit` (other writes). Each carries `retryAt`, the next 00:00 UTC, and the game says "You can sync again after …" in the player's own date format; nothing on the device is lost, and single player, signing in and the lobbies are not affected.
- **What does not pass with the day:** an account holds at most 25 MB and 2,000 packs in R2 and 512 KB of rows in D1 (413 `quota`, 413 `too-many-items`); and everyone together at most 8 GB in R2 and 300 MB of rows in D1 (507 `storage-full`: "the space Open Historia has for synced things is full for now"). The cron counts both once an hour (one query); between counts the day's uploads are added to the last count. Full storage stops new uploads and nothing else: receiving, stats, achievements, the leaderboard, profiles, signing in and the lobbies do not store sync data (`cloud/test/storageCeiling.test.js`).
- **One request's work is bounded too:** one pack an upload (24 MB, 1,024 chunks; the device cuts them at 8 MB); four packs a download; 24 items, 64 new packs and 1 MB a commit (the device sends at most 20 items and 512 KB, and commits as it goes). A commit asks R2 once for each pack it adds, never for each chunk, and never lists.
- **The cron's own R2 listings** (looking for packs nothing points at, emptying deleted accounts) are at most 4,500 a day, and it writes at most 420 public profiles an hour (a profile changes at most once a day, with its account's daily report): a player's request never writes a profile's file.

## How sync uses storage: packs

Sync runs **only when the player presses Sync** (the owner's decision, 2026-12-07): never when the game starts, never on a timer, never in the background. That alone takes most of the load away. The rest is how a press is stored.

Before, each chunk of a changed game was an R2 object of its own: about twelve class A operations a sync, some 120 a player a day, and R2's free million a month ran out at about 210 players. Now the chunks a press adds go up **together, as one object (a pack), in the same request as the commit**: one class A operation, one class B and two requests a press, whatever it carries.

The trade-off, and how it is held:
- **A chunk is only gone when its whole pack is**, because R2 cannot delete part of an object. Left alone, a pack that is mostly dead chunks would hold its space for the sake of a few live ones. So the device keeps packs worth keeping: a chunk is taken from an old pack only if at least half of that pack's chunks would still be in use, and otherwise goes up again in the new pack; an unchanged item sitting in a mostly dead pack is moved to a pack apart from what changes (16 MB of that a sync at most). An account then holds at most about twice what its items take, and in practice little more than once (`enginePacks.test.js`: twenty syncs of a changing game end at under 2.5 times a fresh upload, before and after the cron).
- **More is uploaded than strictly changed**: up to a whole game (a few hundred KB compressed) where a handful of chunks would have done. Uploads cost nothing on R2; it is the player's connection that carries it, once a press.
- **A device that wants one chunk downloads its pack.** Downloads cost one class B operation a pack and no egress.
- **End-to-end encryption is unchanged**: a pack is the same sealed chunks in the batch framing, named by a keyed hash the server cannot compute. The server learns which items share a pack, which says little more than when they were synced, which it knew.
- **Resuming is unchanged**: commits are idempotent as before, and a pack that went up before its commit is remembered on the device and pointed at, not sent again.
- **The cron** removes a pack a day after nothing points at it. An account that syncs leaves one behind most days, so the cron now looks at accounts twelve times an hour (180 accounts an hour, about 4,300 a day; each look is one listing and about three rows). Past that many accounts syncing in a day, dead packs wait longer and count against their account's space and the ceiling until their turn.

## What is not uploaded at all: the community's own files

The owner, 2026-12-07: "can scenarios be synced by downloading from the ws repo to save? can other stuff be done that way too? make it so it doesnt add to the import counter to do that".

A scenario installed from the community hub and not changed since is **not uploaded**. What syncs is a reference, sealed like everything else: the post, the checked copy in the hub's releases it was installed from, and the fingerprint of the scenario's content. Another device downloads the file from the hub itself, through the same reader and import as an ordinary install, and keeps it only if what it became has that fingerprint (`src/account/sync/hubReference.js`).

| | In R2 | Counted against |
|---|---|---|
| A scenario from the community, unchanged | under 2 KB (the reference) | – |
| A scenario the player made or changed (measured on the desktop's store: even a small one exports 5.9 MB, because a scenario carries its map's geometry) | about 1.7 MB the first one; a second on the same map shares its chunks | the account's 25 MB, the ceiling |
| A game of 2.6 MB | about 0.35 MB | the same |

- **Decided by content, not by a mark.** The receiving device compares fingerprints; if they differ (the post was updated, the other device's copy was changed without the store noticing, the link was never true), the hub's file is not kept in its place: the sync says so, marks the item in the account, and the device that has the scenario uploads its own copy at its next sync. The same when the post is gone. Until another device has restored a reference, nobody has checked it (hubReference.js says what that leaves).
- **Never an import.** A download made by sync takes the copy whose downloads the hub does not count, and sends nothing to the import counter (`hubReference.test.js` fails if it ever does). The player's own first install is counted once, as before.
- **Cross-device.** Two desktop installs of one file have the same fingerprint (`hubReferenceStore.test.js`). The website's and the Android app's store was not held to the same test: if it exports a scenario differently from the desktop's, a reference between a computer and a phone is refused by the fingerprint and that scenario is uploaded after all (safe; nothing saved for it).
- **What else already travels by reference, or not at all:** the two scenarios that ship with the game (never listed for sync); downloaded map tiles and basemaps, music, language packs and translation models (never synced: each device fetches its own); the flag library (not synced; a flag set on a country travels inside its scenario or game). **Not done:** mods installed from the hub are uploaded with the rest of the mod list, because an installed mod does not record the post it came from (they are small: a list of them is typically tens of KB); and the game's own map geometry inside a scenario of the player's own (about 1.7 MB, once an account).

## Expected use of the free plan

Counted on the tests' stand-ins (D1 as SQLite, R2 in memory; `node cloud/dev/measure.mjs` prints them), **not on Cloudflare**. D1 counts every index entry a write changes as a row; those are added by hand below, so the row figures are estimates.

| What a player does | Requests | D1 rows written | R2 class A | R2 class B |
|---|---|---|---|---|
| Presses Sync after a session (a 2.6 MB game changed) | 2 | about 9 | 1 | 1 |
| …and the cron's look at that account afterwards | – | about 3 | 1 | – |
| Presses Sync with nothing changed anywhere | 1 | 0 | 0 | 0 |
| Presses Sync on another device, to receive | 2 | 3 | 0 | 1 a pack |
| First sync of a device (a game and its settings) | 2 | about 10 | 1 | 1 |
| Token renewal (once in four hours of use; a player who only plays renews once a day, for the report) | 1 | 3 | – | – |
| The daily report: counts and, if they changed, achievements, in one request, **at most once in 24 hours an account** (refused by the Worker after one read otherwise) | 1 | 3 | – | – |
| …and the public profile the cron then writes, once for that report | – | 2 | 1 | – |
| Opens the leaderboard, a profile, the lobby list | 1 each | 0 | 0 | 0 (cached five minutes; the lobby list five seconds) |
| Opens the Account page (the server's settings, the account, its devices) | 3 | 0 | 0 | 0 |

What still runs by itself, per signed-in player and day of play: **one token renewal and one report** (the profile follows). Nothing else: the leaderboard and profiles are read only when their screens are opened (and kept five minutes on the device), the lobby list only by the Lobbies tab, the account and its devices only by the Account page, a scenario claim only on pressing Publish, and sync only on a press. Signed-out players, and builds with no cloud, send nothing at all. `src/account/publicReads.test.js` and `src/account/sync/status.test.js` fail if any of that changes.

**Per daily player, signed in:** one who never presses Sync is 2 requests and about 8 rows a day (it was about 3.4 and 15 before the once-a-day report, and about 80 and 180 before sync became a button). One who presses Sync once after playing is about 4.6 requests, 21 rows, 3 class A operations and 1 class B (a fifth of them also receiving on a second device). The table below is in two columns because nobody knows yet how many will press it.

| Daily players, all signed in | 2,000 | 5,000 | 10,000 |
|---|---|---|---|
| Workers requests, of 100,000 a day: half press Sync / all do | 6,600 / 9,200 | 16,500 / 23,000 | 33,000 / 46,000 |
| **D1 rows written, of 100,000 a day**: none press Sync / half / all | 16,000 / 29,000 / 42,000 | 40,000 / 72,500 / **105,000** | 80,000 / **145,000 / 210,000** |
| D1 rows read, of 5,000,000 a day | about 0.5 M | about 1.2 M | about 2.4 M |
| R2 class A, of 1,000,000 a month: half / all | 120,000 / 180,000 | 300,000 / 430,000 | 580,000 / 730,000 |
| R2 class B, of 10,000,000 a month | under 100,000 | under 250,000 | under 500,000 |
| Durable Object requests, of 100,000 a day (a fifth of players in public lobbies) | 6,000 | 15,000 | 30,000 |
| R2 storage, of 10 GB (the ceiling is 8): accounts that sync × about 2 MB (their games; the community's scenarios are references) | 2 to 4 GB | 5 to 10 GB | 10 to 20 GB |
| **Fits the free plan?** | **Yes** | **Yes**, unless nearly everyone presses Sync every day (room for about 4,600 presses a day) | **Only if few sync**: the reports and renewals alone are 80,000 rows, which leaves room for about 1,500 presses a day |
| **Paid, a month** | $0 | $0; $5 (Workers Paid) if more than about 4,600 press Sync in a day; storage $0 to $1.75 | $5 (Workers Paid) once more than about 1,500 press Sync in a day; storage $0.15 to $3.60 |

Bounded whatever happens: sync's packs at 450,000 class A a month, the cron's listings at 135,000, profiles at 302,000 and the leaderboard at 720: 888,000 of R2's free 1,000,000. Sync's reads at 6,000,000 class B a month of 10,000,000. Sync's rows at 60,000 a day of D1's 100,000.

**What runs out first, honestly:**
1. **R2 storage**, at about 4,000 accounts that have synced (320 if every one filled its 25 MB; scenarios from the community take none of it). Nothing is billed: the ceiling refuses new uploads with a message, and everything else goes on. This is by accounts that ever synced, not by daily players, so it comes before anything below. To go past it, raise `OH_SYNC_TOTAL_GB` and pay R2's $0.015 a GB a month past 10 GB.
2. **D1 rows written** (100,000 a day). A signed-in player costs about 8 rows a day whatever they do (3 for the token renewal, 5 for the daily report and its profile), and about 13 more on a day they press Sync. So the plan carries about 12,500 daily signed-in players if none presses Sync, about 6,900 if half do, about 4,750 if all do. Past it every write fails until 00:00 UTC, signing in and renewing among them: the game says sync stopped or that it could not sign in, keeps everything on the device, and single player is never affected. Sync alone cannot do this (its own total is 60,000 a day). **5,000 daily signed-in players now fit, unless nearly all of them sync every day. 10,000 fit only while fewer than about 1,500 of them sync in a day.** The largest cost left per player is the daily report with its profile (5 rows), then the token renewal (3); for a player who syncs, the sync itself (about 13).
3. **The database's size** (500 MB on the free plan), at several thousand accounts that sync; sync's rows are held at 300 MB by the Worker.
4. Workers requests (100,000 a day) at about 21,000 daily signed-in players who all sync (50,000 if none does); R2 class A never, by the bounds above.

**The paid plan** (Workers Paid, $5 a month, checked against Cloudflare's pricing pages on 2026-12-07) includes 10 million requests a month, 50 million D1 rows written, 25 billion read, a 10 GB database and 1 million Durable Object requests: at 10,000 daily players who all sync this design uses about 1.4 million requests and 6.3 million rows a month, so $5 covers it, and the only other charge is R2 storage past 10 GB. On the paid plan nothing stops at a daily allowance and overuse is billed instead, so keep the day's totals (they bound what sync can spend), raise `OH_SYNC_ROWS_PER_DAY_TOTAL` and the two ceilings to what you are willing to pay for, and keep the notification of step 3.

| Service | Free allowance | Bounded at |
|---|---|---|
| Workers requests | 100,000 / day | not by the Worker (below) |
| Workers CPU time | 10 ms a request | Not measured. The largest requests are a commit with its pack (the device sends at most 512 KB of JSON and an 8 MB pack, which the Worker stores without reading past its frame headers) and an achievements report (at most 128 KB). Step 12: look at it after the first deploy |
| D1 queries | 50 a request, and a run of the cron | A commit of 24 items with its pack is 36, and the fullest run of the cron 36 (`cloud/test/budget.test.js` holds both under 50) |
| D1 rows written | 100,000 / day | sync: 60,000 / day in all. The daily report: one in 24 hours an account (about 5 rows with its profile). Signing in and renewing: per minute, not per day (below) |
| D1 rows read | 5,000,000 / day | each signed-in request checks its session (one read) and each counted request reads its four counters; the hourly leaderboard reads the whole `stats` table three times, and the hourly count every account's sync row: at 20,000 accounts that is about 2 M a day |
| D1 storage | 500 MB a database | sync's rows: 300 MB in all, 512 KB an account |
| R2 class A (writes, lists) | 1,000,000 / month | 888,000 / month (above) |
| R2 class B (reads) | 10,000,000 / month | 6,000,000 / month by sync; cache misses of profiles and the leaderboard are not counted |
| R2 storage | 10 GB | 8 GB of synced things in all, 25 MB an account |
| Durable Object requests | 100,000 / day | lobby sockets, messages at 1/20, alarms; keepalive pings are answered without waking it. One object holds at most 1,000 sockets |
| Durable Object duration, storage writes | 13,000 GB-s, 100,000 / day | well under 1 % (it hibernates between messages; one write per room change, ban or mute) |
| KV | not used | – |
| Cache API, Turnstile, cron triggers | free | 288 cron runs a day (twelve an hour: `[triggers]` in `wrangler.toml`) |

On the free plan a limit of Cloudflare's that is reached makes the requests of that kind fail until 00:00 UTC (R2: until the month turns); the game says so and keeps everything on the device, and single player is never affected.

**What can cost money:** the TURN relay (step 10) in `"cloudflare"` mode past 1,000 GB a month; and R2, which has a payment method, if its free allowance were passed. The Worker bounds what players can spend of R2 under that allowance: operations by the day's totals, storage by the ceiling (`OH_SYNC_TOTAL_GB`). What the ceiling cannot see: it is held against the cron's hourly count plus the day's uploads, so requests in flight together, and the uploads of the hour before midnight UTC until the next count, can pass it by their own size (megabytes, against a margin of 2 GB). The notification of step 3 is what tells you if anything else did.

**Limits worth knowing:**
- **Requests are not bounded by the Worker.** Anyone, signed in or not, can send requests until the plan's 100,000 a day are gone, and then every request fails until 00:00 UTC. Only Cloudflare can stop that before it reaches the Worker: add a free WAF rate-limiting rule on `api.openhistoria.com/v1/*` by IP in the dashboard (Security → WAF → Rate limiting rules).
- **Signing in is bounded per minute, not per day.** Sign-in, sign-up and recovery are limited to 10 a minute per address (`AUTH_LIMITER`), and every other signed-in write to 120 a minute per account (`WRITE_LIMITER`); both are counted per Cloudflare location, not worldwide. A sign-in writes about 5 rows and a token renewal 3 (once in four hours of use), and neither is counted in the day's budget: someone with a valid account who signs in or renews in a loop all day can still use a large part of D1's daily writes. The WAF rule above is what limits that too.
- **The free plan's 50 D1 queries** per request and per run of the cron are read from Cloudflare's D1 limits page (2026-12-07), with every statement of a batch counted as one, which is the careful reading. The code stays inside that; nothing was run on Cloudflare to see where the real line is.
- **One database is 500 MB** on the free plan, and a full one refuses every write. Sync's rows are the part that grows with use, so they have a ceiling of their own (`OH_SYNC_TOTAL_INDEX_MB`, 300 MB for everyone; 512 KB an account; a typical account is 30 to 60 KB, so some 5,000 to 10,000 accounts). The rest is not bounded by the Worker: an account's row and its sessions (about 1 KB), its stats, and its public achievements (up to 128 KB, typically a few KB). Watch the database's size in the dashboard past a few thousand accounts; the paid plan's database is 10 GB.
- One Durable Object holds the whole public lobby: at most 1,000 sockets, 8 per account. About 125 throwaway accounts could fill it. Sign-up passes Turnstile, a ban follows the address or Google account it was given to, and `OH_LOBBY_VERIFIED_ONLY = "on"` keeps public lobbies to Google accounts if that is ever needed.
- A ban or mute follows an email address typed at sign-up, which nobody verifies. Someone can get an address banned that is not theirs; its owner, signing up later, is told the ban came with the address, and the moderation page shows it as inherited, so lifting it is one look.
