# Accounts, Encrypted Sync, the Leaderboard and Public Lobbies

The owner, 2026-12-01: "make it so people can login with their google accounts or create a normal account and using cloudflare it syncs all their stuff across devices, creates a leaderboard of stats like number of turns, number of tokens (counts output), number imports on the scenarios theyve posted. also have it so it allows public multiplayer lobbies now with reporting and moderation so users can be banned from multiplayer (must have an account for this) you should also be able to click users on the leaderboard to see all their achievements", and "make sure to use as little cloudflare usage as you can and that everything is super efficient because I have a limited amount".

His decisions, which this design follows:
1. Sync is **end-to-end encrypted**; a forgotten password is recovered with a **recovery code** the player keeps; there is **no master key** (the accounts removed on 2026-09-28 had one).
2. **AI keys sync**, inside the same encrypted vault. In multiplayer a key still never leaves its device.
3. Every account is on the **leaderboard** under its display name, with an opt-out. Emails are never shown.
4. The public lobby server is **ported to Cloudflare** (a Durable Object). Games still connect player to player.

Signing in is optional: without an account the game is what it was. A build without `VITE_OH_CLOUD_URL` offers none of it. Setting up the cloud is [cloud/SETUP.md](../cloud/SETUP.md).

Related: [Achievements](achievements.md) · [Server & API](server.md) · [Web Build](web-build.md) · [Android App](mobile.md) · `server-mp/README.md` (the lobby protocol).

---

## The pieces

| Where | What |
|---|---|
| `cloud/` | One Cloudflare Worker (`src/index.js`) with D1 (`DB`), R2 (`BLOBS`), a Durable Object (`LOBBY`, `src/lobby/LobbyDO.js`), a rate limiter (`AUTH_LIMITER`) and an hourly cron. Its own `package.json`; tests in `cloud/test/` run in the root `npm test` (D1 as `node:sqlite` with the real migrations, R2 in memory, the Durable Object on a stand-in state). |
| `src/account/crypto.js` | Every key, on the device (@noble, since the Android app's `http://` WebView has no WebCrypto). |
| `src/account/session.js` | Signing up, in, out; tokens; the vault on this device; the account's settings. |
| `src/account/google.js` | Google sign-in on the website, the desktop app and Android. |
| `src/account/sync/` | The sync engine (`engine.js`), what is synced (`sources.js`), chunking (`chunks.js`), the requests (`remote.js`), when it runs and its status (`status.js`). |
| `src/account/stats.js` | Counting turns and output tokens, publishing the public achievements, claiming a published scenario. |
| `src/account/public.js` | The leaderboard, profiles, reports. |
| `src/Game/GameUI/account/` | The screens (Account, the recovery code, the leaderboard, profiles, reports, bans). |
| `src/multiplayer/publicRoom.js`, `signaling/lobbyServer.js` | Public lobbies from the game's side. |
| `server/oauthLanding.js` | Where Google's answer lands on the desktop app. |

## Accounts and tokens

- **Email + password.** The device derives, from the password and a random 16-byte salt, Argon2id (m = 19 MiB, t = 2, p = 1: OWASP's floor, about 0.5 s on a desktop) → `master`; HKDF gives `authKey` (sent) and `kek` (never sent). The server keeps `verifier = HMAC(OH_PEPPER, "oh/v1/auth" ‖ authKey)`, the salt and the parameters (`/v1/auth/prelogin` hands them back; for an unknown email it answers a stable made-up salt, so it does not tell who has an account). Sign-in compares in constant time.
- **Google.** OAuth 2.0 with PKCE, scopes `openid email profile`, ONE Web client and ONE redirect URI: the Worker's `/v1/auth/google/callback`. The state is `<nonce>.<base64url of the return address>`; the callback forwards the code only to the game's own places (an origin in `OH_APP_ORIGINS`; on `localhost`, only `/api/oauth/landing`; the Android apps' `<application id>://oauth`). The game sends code + verifier to `/v1/auth/google`; the Worker exchanges them with its secret, checks the ID token (Google's keys, issuer, audience, expiry, `email_verified`), and finds the account by Google's `sub`. An email that already has a password account is never joined to a Google sign-in by itself (its maker holds its vault).
  - website: the same tab goes to Google and comes back; `completeGoogleRedirect()` at boot;
  - desktop: the system browser (Google refuses embedded windows), back to `http://localhost:<port>/api/oauth/landing`, while the page waits on one request at `/api/oauth/wait`;
  - Android: a Custom Tab (`@capacitor/browser`), back through the intent filter for `<application id>://oauth` and `@capacitor/app`'s `appUrlOpen`.
- **Tokens.** An access token is an HS256 JWT (`OH_SESSION_SECRET`), 30 minutes: `{ sub, name, role, sid, vi?, iat, exp, mb?, mbr?, mm? }` (`sid` its session, `vi` a verified identity, `mb`/`mbr` a multiplayer ban until/reason, `mm` a mute). The Worker checks its signature and then reads its session from the database at every signed-in request (`index.js requireAuth`), so signing out, revoking a device, a password change and a deletion count at once; only the lobby checks it without a database read, and so keeps a token until it expires (bans and mutes reach it by push, and it keeps its own list of both for sockets opened later). The refresh token is 32 random bytes, kept as a SHA-256, replaced at every use; presenting a replaced one ends the session (it was copied), except within 60 seconds of the renewal, when it is a retry of a lost answer and renews again. The token such a retry replaces is remembered (`grace_hash`): if it is ever presented, two parties hold the session, and it ends. The pages of one origin (the desktop's screen and its hidden engine window) renew under a Web Lock and reread the stored tokens inside it, so they never present the same refresh token twice.
- **Turnstile** guards sign-up, sign-in and recovery: the game frames the Worker's `/v1/turnstile` page (only the API's hostname is listed for the site key) and takes the token by `postMessage` addressed to its own origin. `AUTH_LIMITER` allows 10 attempts a minute per address, and per email for sign-in.
- **Display names**: 3 to 24 characters of letters, marks, digits, spaces and `_ - . '` in any script, at least one letter or digit, unique by NFKC + lower case, changed at most once a day. No word lists: an offensive name is a report, and a moderator renames it.
- **Admins**: only by something nobody can claim at sign-up: account ids in the secret `OH_ADMIN_ACCOUNTS`, or a Google identity whose Google-verified address is in the secret `OH_ADMIN_EMAILS` (never a password account's typed email). Settled at every sign-in and renewal, and at every request of the moderation routes, both ways. Administrators make moderators; moderators cannot act on one another.

## The vault (end-to-end encryption)

A **vault key**, 32 random bytes, is made on the first device. The server keeps it only wrapped (XChaCha20-Poly1305, 24-byte nonce, associated data `oh/v1/vault`):

| Wrapping | Made from | Who has it |
|---|---|---|
| `vault_password` | the password's `kek` | email accounts |
| `vault_recovery` | the recovery code (20 random bytes, 32 Crockford base32 letters): `HKDF("recovery-kek")`; the server checks `HKDF("recovery-auth")` before handing it out | every account |
| `vault_passphrase` | Argon2id of an optional vault passphrase | Google accounts that set one |

`vault_check` is an HMAC of a proof derived from the vault key itself; replacing the recovery code or setting a passphrase needs it, so a stolen session cannot swap a wrapping for garbage and lock the player out.

- **Forgot password**: email + recovery code → `/v1/auth/recover/start` (the code's proof) → the recovery-wrapped key and a 5-minute reset token → the device unwraps it, derives the new password's keys, wraps again → `/recover/finish`. Every other device is signed out.
- **A Google account's first device** makes the vault and shows the recovery code; another device opens it with the code or the passphrase.
- `session.test.js` runs sign-up, sign-in, recovery, a new recovery code and token theft against the real Worker and checks every request body: no password, recovery code or vault key, in any encoding, ever leaves the device, and the server's row holds none of them.

From the vault key, HKDF gives the item-id key, the chunk-id key, the chunk key, the meta key and the chunk-cutting seed (`vaultKeys`).

## Sync

**What** (`sources.js`), through the requests every platform already answers (the desktop's own server; IndexedDB behind `runtime/web/router.js` on the website and Android):

| Kind | Read | Written | On a conflict |
|---|---|---|---|
| game | `GET /api/games/:id/export` | new: `POST /api/games/import`; update: `PUT /api/games/:id/sync` (keeps id, order, active, restore points) | both copies kept |
| scenario (not the two built in) | `GET /api/scenarios/:id/export`, or, for an unedited hub copy, a pointer to its post | `POST /api/scenarios/import?select=0`, `PUT /api/scenarios/:id/import`; a pointer is downloaded from the hub | both copies kept |
| workshop | `GET /api/mapeditor/documents/:id` | `POST`/`PUT` documents | both copies kept |
| settings | `GET /api/ui-settings` + `SETTINGS_KEYS` of localStorage | the same | merged setting by setting against what this device last synced; where both changed one, the first to the server wins and this device's is kept as a backup |
| keys | `KEY_SETTINGS_KEYS` (`ai_connections`, …); a device that has keys and meets the account for the first time asks first | the same | merged the same way, the AI connections and the fallback list entry by entry |
| achievements | `GET /api/achievements` | `PUT` (the store merges) | merged |

Not synced: restore points (twelve worlds each), downloaded tiles and basemaps, the hub cache, translation models, music, logs, the multiplayer device key, anything that describes the device.

**How** (`engine.js`):
1. **Pull** `GET /v1/sync/index?since=<rev>`: the rows changed since this device last looked (usually none).
2. **Apply** them, scenarios first (games name them; a game's description carries its scenario's sync key, mapped to this device's local id). Chunks are downloaded only if this device cannot make them from its own unchanged copy (it is cut the same way, and its chunks reused). A downloaded chunk is opened and checked against its id.
3. **Push**: each item whose stamp moved (its `updatedAt`, or its content as canonical JSON for the one-of-a-kind ones) is read, cut, and its chunks uploaded only if the account does not hold them (the device knows every chunk id in its index). Commits point items at their new chunk lists, each compare-and-set on the revision it built on, and are sent as the push goes: at most 20 items, 500 new chunks and 512 KB each (the server takes 24, 2,048 and 1 MB), so a library met for the first time goes up in steps and keeps what it committed when the account's day of uploads or the network stops it. A commit answered `missing` (the cron collected a chunk meanwhile) uploads those chunks and commits again.
4. A commit refused because another device got there first is settled as an incoming change (both copies, or merged), then pushed once more. The same content on both sides is never a conflict.
5. The device remembers (localStorage, per account and vault) the revision it last pulled, and each item's kind, local id, revision, stamp and chunk list, recorded row by row as they are applied, so a run that fails partway repeats nothing. That holds for a commit whatever was lost on the way (`engineIdempotent.test.js`): what a commit is about to send is written down first (`sent`), so when the server applied it and only the answer was lost, the next pull knows the row for its own by its chunk list; a new item's key is chosen once and kept (`keys`) until its commit is answered, so a commit sent again names the same item; and a commit answered "changed first" whose current row holds what was sent was the earlier attempt. It never advances past what it pulled: a commit's revision may have skipped another device's change. A row it cannot read is set aside (Sync now tries it again) and the run goes past it; a kind whose store cannot be listed sits the run out.
6. **The first time** a device meets an account (`status.js`), the run only receives (`run({ push: false })`) and looks at what the device has of its own. With games, scenarios, Workshop maps, mods, achievements or AI connections, the Account page asks once (Sync now / Not now), and until the answer is yes the device only receives; with none (a new device), it syncs both ways. The AI keys have their own question after that one.

**Chunks** (`chunks.js`): FastCDC on each part's bytes (a gear table from the vault key; masks on the hash's high bits; average 32 KB for parts up to 1 MB, 128 KB up to 16 MB, 1 MB above), then deflate (`CompressionStream`; stored when it does not help), then XChaCha20-Poly1305 with the chunk's id as associated data. An id is 18 bytes of HMAC of the plain bytes: content-addressed within the account, unguessable by the server. A time skip that changes a number in a 3 MB world re-uploads about 5 % of it (`engine.test.js`).

**Safety**: the game loaded on the device (played, or behind the menu) is never written under, and the one being played is not read mid-turn (`configureSync({ gameLoaded, gameInPlay })`); what waits for it goes when another game is opened or it is left. A scenario, game details or Workshop map open in its editor is not written under (`openEditors.js`). Settings, keys and mods are not written while a game is played. A deleted item travels as a tombstone and goes to the other device's Recently deleted, like any deletion. A kind that suddenly lists fewer than half of three or more known items deletes nothing that sync (a failed read is likelier than a purge), and says so.

**When** (`status.js`): at start and sign-in (vault open), back at the main menu if anything changed, when the game is put away, at most every 15 minutes while things change (one timer, set by the first change), on Sync now, and when what waited for the loaded game can go. Never per action.

**Server** (`cloud/src/sync.js`): `sync_items` (one row per item: opaque id, revision, size, chunk ids, sealed description, device label), `sync_users` (revision counter, bytes, chunks and index space used, the day's counters, the cron's collection state); chunks in R2 at `u/<account>/c/<id>`, and R2 itself is the record of which chunks exist (no D1 row per chunk). Batches are framed `[u8 id length][id][u32 LE length][bytes]` (`src/account/wire.js`, shared), at most 64 chunks. Every request spends what it will cost before it costs anything (`cloud/src/budget.js`; SETUP.md "The day's budget"): R2 writes and listings, R2 reads and D1 rows, per UTC day, for the account, its network address and everyone together, with a reserve past half of a total; a refusal is 429 `sync-daily-limit`, 429 `sync-daily-limit-network` or 503 `sync-busy`. What an account holds is bounded too: the quota (`OH_SYNC_QUOTA_MB`, 413 `{ used, quota }`), the number of chunks, and what its rows take in D1 (413 `too-many-items`); the space is reserved in a conditional update before anything is written. A commit carries at most 24 items and 2,048 new chunks, needs a chunk in every item that is not deleted, writes only items whose added chunks R2 holds (a HEAD each for a few, a listing of the account's chunks for many), else answers `missing`; its revision bump and rows are one transaction, and so is the index's read. The cron (three runs an hour, each inside the free plan's 50 database queries) collects a chunk in two looks a day apart (at most every 6 hours an account), never one a commit just took, empties a deleted account's chunks, and once a day removes the rows of items deleted more than 90 days ago (a device away longer keeps its copy, and pushes it as a new item if it changes).

## Stats, the leaderboard and profiles

- **Turns**: `oh:turn-complete` with `detail.skip` (a time skip: `gameplay.js` sets it from the skip's phase tracker) and `oh:shared-round-landed`. **Output tokens**: `telemetry.js`'s `oh:ai-generation-complete` now carries `outputTokens` (the provider's usage, thinking included, or the answer's length / 4). Counted only while signed in; sent in batches (every 10 turns, when the game is put away, leftovers at start) to `POST /v1/stats`, held to `OH_MAX_TURNS_PER_DAY` / `OH_MAX_TOKENS_PER_DAY` per UTC day. Moderators can reset an account's numbers. A shared game's host engine window counts nothing of its own.
- **Imports**: Publish, while signed in, claims the scenario's `Scenario-Key` (`POST /v1/hub/claim`) before the post exists. The cron reads the import counter's counts (service binding) and the hub index's posts, and credits a post's imports to the account that claimed its key BEFORE the post was made (so nobody can claim someone else's public post).
- **The leaderboard** is made by the cron into `public/leaderboard.json` in R2 (top 100 per board, listed and visible accounts only); `GET /v1/leaderboard` serves it from the isolate, the edge cache (5 minutes, custom domain only) or R2, never D1.
- **Profiles**: `POST /v1/profile/achievements` takes the unlocked achievements (titles, descriptions, icons, dates, the scenario's name) and the progress of the ones that count across games (`stats.js publicAchievementsOf`, from the achievements profile); `public/profiles/<id>.json` is written at once the first time and by a moderator's action; after that a change marks the profile stale and the hourly cron writes it (100 an hour at most), so no number of requests makes more R2 writes than that. Its version, which every link carries (`?v=`), goes up with each write, so a cached copy is replaced. An unlisted or hidden account has none (the file is removed at once; an edge copy lives up to five minutes, and the leaderboard drops the name at its next hourly making). The same achievements reported again write nothing.

## Public lobbies

`server-mp` ported to one Durable Object (`cloud/src/lobby/`), with its protocol and budgets (see `server-mp/README.md`), and these changes:
- **An account is required.** The token rides in `Sec-WebSocket-Protocol: oh-lobby.v1, bearer.<token>`; the Worker refuses an invalid one (401) or a banned one (403 with reason, until and the appeal contact) before the object wakes, and forwards the account to it. Listing over HTTP needs a bearer token too, and is cached 5 s (isolate, then edge).
- **Bans** from the moderation API reach the object at once (`/internal/ban`): that account's sockets get the `banned` error and close (4003), its rooms go, and new upgrades are refused. 2 rooms and 8 sockets per account, besides the per-address limits.
- The host learns who is knocking (`account: { id, name, muted }` on each offer) and the listing names the host's account; the game keeps a player's account with their seat, so players can be reported: from the public listing (the host), the lobby's seat list, the round bar's Players and the game menu's Players (`src/multiplayer/client/reportTargets.js` says whom; never yourself, never in an invite code's game).
- **Mutes** reach the object the same way (`/internal/mute`): the account's open sockets are marked, its rooms go (a muted account hosts nothing), and the object keeps the mute, as it keeps a ban, until it ends or until every token made before it has expired, so a socket opened later with an older token is muted too.
- **Hibernation**: no timers; a literal `ping` is answered by `setWebSocketAutoResponse` without waking the object; socket state lives in attachments, rooms, bans and mutes in storage; the 30-second grace ends by an alarm.
- **Rooms**: a public room's id is `roomIdFor(hostKey, nonce)`; its secret is derived from the room id, or from a password (so only those who know it can make the host's join proof; the server never learns it). The result is an ordinary invite token: the session code joins with it unchanged.
- **TURN**: `none` (direct, as invite codes), `coturn` (server-mp's scheme) or `cloudflare` (Realtime TURN). With a relay, connections are relay-only and each gets its own credential. A relayed connection lasts as long as its credential, and the game does not renew one mid-game (that would take an ICE restart), so credentials are asked for 12 hours (`OH_TURN_TTL_SECONDS`, at most 48).
- Private invite-code games are unchanged: Nostr relays, no account.

## Reports and moderation

`POST /v1/reports { reported, category, note?, message?, room? }`: categories from a closed list; 10 a day per reporter, one per player an hour. Moderators open `/mod` (served by the Worker) from Account → Moderation; the access token rides in the address's fragment. They review reports, and warn, mute, ban (days or for good, with a reason the player is shown), unban, reset stats, rename, hide or show a profile; administrators make moderators. Every action is a row of `mod_actions`. Reports are kept 12 months, the log 24 (cron). A ban or mute outlives its account under a keyed hash of the identity it was given to (`sanctions.js`); one a new account takes on from an address nobody verified (a password sign-up's) is marked: the player's ban notice and the moderator's view both say it came with the address, and the log has a `sanction-inherited` line.

## Routes

| Route | Auth | What |
|---|---|---|
| `GET /v1/config` | – | `{ accounts, google, googleClientId, redirectUri, turnstile, turnstileSiteKey, turnstileUrl, emailVerification, appeal, quotaBytes, maxItemBytes }` |
| `GET /v1/turnstile?origin=` | – | the framed robot check |
| `POST /v1/auth/prelogin` `signup` `login` `refresh` `logout` `recover/start` `recover/finish` `google` | – | sign-in |
| `GET /v1/auth/google/callback` | – | forwards Google's code to the game |
| `POST /v1/auth/password` | yes | change password |
| `POST /v1/vault`, `GET /v1/vault`, `POST /v1/vault/recovery` `passphrase` `recovery-code` | yes | the wrappings |
| `GET PATCH DELETE /v1/account`, `DELETE /v1/account/warning`, `GET /v1/account/devices`, `DELETE /v1/account/devices/:id` | yes | the account |
| `GET /v1/sync/index`, `POST /v1/sync/chunks`, `POST /v1/sync/chunks/get`, `POST /v1/sync/commit` | yes | sync |
| `POST /v1/stats`, `POST /v1/profile/achievements`, `POST /v1/hub/claim` | yes | numbers |
| `GET /v1/leaderboard`, `GET /v1/profiles/:id?v=` | – | public, cached |
| `POST /v1/reports` | yes | report a player |
| `GET /v1/mod/reports`, `POST /v1/mod/reports/:id`, `GET /v1/mod/accounts?q=`, `GET /v1/mod/accounts/:id`, `POST /v1/mod/actions`, `GET /v1/mod/log`, `GET /mod` | moderator | moderation |
| `GET /v1/lobby/ws`, `GET /v1/lobby/rooms` | yes | public lobbies |

## Efficiency

The owner's budget is Cloudflare's free plan; SETUP.md has the expected use per 100 daily players. The rules that keep it there: no polling anywhere (the desktop's Google sign-in waits on one held request; the lobby list is fetched when opened, filtered or refreshed); sync on a few events and at most every 15 minutes, uploading only chunks the account lacks; stats in batches; the leaderboard and profiles as files in R2 behind the edge cache, never read from D1, and written by the cron; a session checked with one read by primary key; the lobby hibernates and checks tokens without the database; a ban reaches the lobby once, not per message. And what a player can make the Worker spend is counted per day, for the account, its address and everyone (`cloud/src/budget.js`), so that no small group can use up what the others need.
