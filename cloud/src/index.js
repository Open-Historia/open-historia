/*! Open Historia — the cloud Worker: every route, and the hourly cron © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One Worker for everything the optional cloud does (SETUP.md has the
// resources, docs/accounts.md the design):
//
//   /v1/config, /v1/turnstile                      public settings, the robot check
//   /v1/auth/*                                     sign up, in, out, recovery, Google
//   /v1/vault/*                                    the vault key's wrappings
//   /v1/account/*                                  name, leaderboard switch, devices, deletion
//   /v1/sync/*                                     the encrypted sync store (sync.js)
//   /v1/stats, /v1/profile/achievements, /v1/hub/claim
//   /v1/leaderboard, /v1/profiles/:id              public, cached at the edge
//   /v1/hub/files, /v1/hub/publish, /v1/hub/mine   publishing to the hub through the account (publish.js)
//   /v1/reports, /v1/mod/*, /mod                   reports and moderation (the hub's posts: hub.js;
//                                                  what each moderator may do: permissions.js)
//   /v1/lobby/*                                    public multiplayer lobbies (the LobbyDO)
//
// Authorization is a bearer access token (tokens.js) whose session is read
// from the database at every signed-in request (requireAuth below): signing
// out, revoking a device, a password change and a deletion count at once.
// Only the lobby checks its tokens without that read. Moderators' roles are
// read again from the database, and an administrator's from the settings.
// Moderators' permissions are read again from the database at every call too.
//
// What a signed-in player can make the Worker spend is counted per day
// (budget.js): the sync store counts its own R2 and D1 operations, and every
// other signed-in write is one of the account's changes of the day.

import { changePassword, createVault, googleSignIn, login, logout, prelogin, publicConfig, readVault, recoverFinish, recoverStart, refresh, replaceRecoveryCode, setPassphrase, signup, vaultByRecovery } from "./auth.js";
import { clearWarning, deleteAccount, getAccount, listDevices, patchAccount, revokeDevice } from "./accountRoutes.js";
import { sessionStands } from "./accounts.js";
import { countStored, cronPages, noteCronPages, pruneSpend, spendChange, utcDay } from "./budget.js";
import { accountsEnabled, readConfig } from "./config.js";
import { googleCallback } from "./google.js";
import { corsHeaders, errorResponse, fail, html, json } from "./http.js";
import { handleLobby } from "./lobbyRoutes.js";
import { MOD_PAGE } from "./modPage.js";
import { actOnHubPost, getHubPost, hubStatus, listHubPosts } from "./hub.js";
import { closeReport, fileReport, getModAccount, listAllAccounts, listReports, moderate, modLog, modMe, pruneModeration, searchAccounts } from "./moderation.js";
import { claimHubPost, myHubPosts, publishToHub, removeHubPost, serveHubFile, uploadHubFile } from "./publish.js";
import { claimScenario, countImports, getLeaderboard, getProfile, materializeLeaderboard, reportAchievements, reportStats, writeStaleProfiles } from "./stats.js";
import { collectGarbage, commitItems, downloadPacks, pruneTombstones, purgeDeleted, syncIndex, uploadPack } from "./sync.js";
import { bearerOf, verifyJwt } from "./tokens.js";
import { turnstilePage } from "./turnstile.js";

export { LobbyDO } from "./lobby/LobbyDO.js";

// A signed access token whose session still stands: a device signed out,
// revoked or cut off by a password change or recovery, and a deleted
// account, lose access at once (accounts.js sessionStands), not when their
// token runs out. The lobby checks its tokens without a database read, and so
// keeps them up to OH_ACCESS_TTL_SECONDS; bans reach it at once by push.
const requireAuth = async (request, env, config) => {
  const claims = await verifyJwt(config.sessionSecret, bearerOf(request));
  if (!claims) fail(401, "signed-out", "Sign in again.");
  if (!(await sessionStands(env.DB, claims))) fail(401, "signed-out", "Your session ended. Sign in again.");
  return claims;
};

// Signed-in writes, each limited per account and minute (WRITE_LIMITER), and
// per day by the budget: the sync store's routes ("sync") spend what they
// cost themselves (sync.js), every other one ("change") is one of the
// account's changes of the day. A limiter that cannot be asked lets the
// request through, as the sign-in limiter does; the day's count still stands.
const limitWrites = async (env, auth) => {
  if (!env.WRITE_LIMITER?.limit) return;
  let success = true;
  try {
    ({ success } = await env.WRITE_LIMITER.limit({ key: `write:${auth.sub}` }));
  } catch (error) {
    console.warn("cloud: the write limiter could not be asked", error?.message || error);
  }
  if (!success) fail(429, "slow-down", "Too many changes at once. Wait a minute and try again.");
};

// [method, pattern, handler(request, env, config, ctx, url, match), needs auth, a limited write: "sync" | "change" | "report" | "limit"]
// ("limit": the per-minute limiter only, for reads that cost a call to GitHub.)
// ("report": the leaderboard's daily report, which stats.js holds to one in 24
// hours itself, refusing a second after one read and before any write: it is
// not counted among the day's changes, which would be a row written each time.)
const ROUTES = [
  ["POST", /^\/v1\/auth\/prelogin$/, (r, e, c) => prelogin(r, e, c)],
  ["POST", /^\/v1\/auth\/signup$/, (r, e, c) => signup(r, e, c)],
  ["POST", /^\/v1\/auth\/login$/, (r, e, c) => login(r, e, c)],
  ["POST", /^\/v1\/auth\/refresh$/, (r, e, c) => refresh(r, e, c)],
  ["POST", /^\/v1\/auth\/logout$/, (r, e) => logout(r, e)],
  ["POST", /^\/v1\/auth\/recover\/start$/, (r, e, c) => recoverStart(r, e, c)],
  ["POST", /^\/v1\/auth\/recover\/finish$/, (r, e, c) => recoverFinish(r, e, c)],
  ["POST", /^\/v1\/auth\/google$/, (r, e, c) => googleSignIn(r, e, c)],
  ["POST", /^\/v1\/auth\/password$/, (r, e, c, x, u, m, a) => changePassword(r, e, c, a), true],
  ["POST", /^\/v1\/vault$/, (r, e, c, x, u, m, a) => createVault(r, e, c, a), true, "change"],
  ["GET", /^\/v1\/vault$/, (r, e, c, x, u, m, a) => readVault(r, e, c, a), true],
  ["POST", /^\/v1\/vault\/recovery$/, (r, e, c, x, u, m, a) => vaultByRecovery(r, e, c, a), true],
  ["POST", /^\/v1\/vault\/passphrase$/, (r, e, c, x, u, m, a) => setPassphrase(r, e, c, a), true, "change"],
  ["POST", /^\/v1\/vault\/recovery-code$/, (r, e, c, x, u, m, a) => replaceRecoveryCode(r, e, c, a), true, "change"],
  ["GET", /^\/v1\/account$/, (r, e, c, x, u, m, a) => getAccount(r, e, c, a), true],
  ["PATCH", /^\/v1\/account$/, (r, e, c, x, u, m, a) => patchAccount(r, e, c, a, x), true, "change"],
  ["DELETE", /^\/v1\/account$/, (r, e, c, x, u, m, a) => deleteAccount(r, e, c, a), true],
  ["DELETE", /^\/v1\/account\/warning$/, (r, e, c, x, u, m, a) => clearWarning(r, e, c, a), true, "change"],
  ["GET", /^\/v1\/account\/devices$/, (r, e, c, x, u, m, a) => listDevices(r, e, c, a), true],
  ["DELETE", /^\/v1\/account\/devices\/([A-Za-z0-9_-]{1,64})$/, (r, e, c, x, u, m, a) => revokeDevice(r, e, c, a, m[1]), true, "change"],
  ["GET", /^\/v1\/sync\/index$/, (r, e, c, x, u, m, a) => syncIndex(r, e, c, a, u), true],
  ["POST", /^\/v1\/sync\/pack\/([A-Za-z0-9_-]{24})$/, (r, e, c, x, u, m, a) => uploadPack(r, e, c, a, m[1]), true, "sync"],
  ["POST", /^\/v1\/sync\/packs\/get$/, (r, e, c, x, u, m, a) => downloadPacks(r, e, c, a), true, "sync"],
  ["POST", /^\/v1\/sync\/commit$/, (r, e, c, x, u, m, a) => commitItems(r, e, c, a), true, "sync"],
  ["POST", /^\/v1\/stats$/, (r, e, c, x, u, m, a) => reportStats(r, e, c, a), true, "report"],
  ["POST", /^\/v1\/profile\/achievements$/, (r, e, c, x, u, m, a) => reportAchievements(r, e, c, a), true, "report"],
  ["POST", /^\/v1\/hub\/claim$/, (r, e, c, x, u, m, a) => claimScenario(r, e, c, a), true, "change"],
  // Publishing to the hub through the account (publish.js): a file, then its post.
  ["POST", /^\/v1\/hub\/files$/, (r, e, c, x, u, m, a) => uploadHubFile(r, e, c, a, u), true, "change"],
  ["POST", /^\/v1\/hub\/publish$/, (r, e, c, x, u, m, a) => publishToHub(r, e, c, a), true, "change"],
  ["GET", /^\/v1\/hub\/mine$/, (r, e, c, x, u, m, a) => myHubPosts(r, e, c, a), true],
  ["POST", /^\/v1\/hub\/posts\/(\d{1,8})\/claim$/, (r, e, c, x, u, m, a) => claimHubPost(r, e, c, a, m[1]), true, "change"],
  ["POST", /^\/v1\/hub\/posts\/(\d{1,8})\/remove$/, (r, e, c, x, u, m, a) => removeHubPost(r, e, c, a, m[1]), true, "change"],
  ["POST", /^\/v1\/reports$/, (r, e, c, x, u, m, a) => fileReport(r, e, c, a), true, "change"],
  ["GET", /^\/v1\/mod\/me$/, (r, e, c, x, u, m, a) => modMe(r, e, c, a), true],
  ["GET", /^\/v1\/mod\/reports$/, (r, e, c, x, u, m, a) => listReports(r, e, c, a, u), true],
  ["POST", /^\/v1\/mod\/reports\/([A-Za-z0-9_-]{1,64})$/, (r, e, c, x, u, m, a) => closeReport(r, e, c, a, m[1]), true],
  ["GET", /^\/v1\/mod\/accounts$/, (r, e, c, x, u, m, a) => searchAccounts(r, e, c, a, u), true],
  ["GET", /^\/v1\/mod\/accounts\/([A-Za-z0-9_-]{1,64})$/, (r, e, c, x, u, m, a) => getModAccount(r, e, c, a, m[1]), true],
  ["POST", /^\/v1\/mod\/actions$/, (r, e, c, x, u, m, a) => moderate(r, e, c, a, x), true],
  ["GET", /^\/v1\/mod\/log$/, (r, e, c, x, u, m, a) => modLog(r, e, c, a, u), true],
  ["GET", /^\/v1\/mod\/admin\/accounts$/, (r, e, c, x, u, m, a) => listAllAccounts(r, e, c, a, u), true],
  // The community hub's posts (hub.js): each GitHub call counted like a write.
  ["GET", /^\/v1\/mod\/hub$/, (r, e, c, x, u, m, a) => hubStatus(r, e, c, a), true],
  ["GET", /^\/v1\/mod\/hub\/posts$/, (r, e, c, x, u, m, a) => listHubPosts(r, e, c, a, u), true, "limit"],
  ["GET", /^\/v1\/mod\/hub\/posts\/(\d{1,8})$/, (r, e, c, x, u, m, a) => getHubPost(r, e, c, a, m[1]), true, "limit"],
  ["POST", /^\/v1\/mod\/hub\/posts\/(\d{1,8})$/, (r, e, c, x, u, m, a) => actOnHubPost(r, e, c, a, m[1]), true, "change"],
];

const withCors = (response, cors) => {
  if (!cors["Access-Control-Allow-Origin"] || response.status === 101) return response;
  const out = new Response(response.body, response);
  for (const [key, value] of Object.entries(cors)) out.headers.set(key, value);
  return out;
};

export const handleRequest = async (request, env, ctx) => {
  const config = readConfig(env);
  const url = new URL(request.url);
  const cors = corsHeaders(request, config);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  try {
    const path = url.pathname;
    if (path === "/v1/config" && request.method === "GET") return withCors(json(publicConfig(config), 200, { "Cache-Control": "public, max-age=300" }), cors);
    // A published file is public while its post is up: served whatever else is on.
    const published = /^\/v1\/hub\/files\/([0-9a-f]{64})\/([^/]{1,90})$/.exec(path);
    if (published && (request.method === "GET" || request.method === "HEAD")) return await serveHubFile(request, env, published[1], published[2]);
    if (!accountsEnabled(config)) fail(503, "accounts-off", "Accounts are not switched on on this server yet.");
    if (path === "/v1/turnstile") return turnstilePage(url, config);
    if (path === "/v1/auth/google/callback") return googleCallback(url, config);
    if (path === "/mod" || path === "/mod/") {
      return html(MOD_PAGE, 200, { "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
    }
    if (path.startsWith("/v1/lobby/")) {
      const lobby = await handleLobby(request, env, ctx, url);
      if (lobby) return withCors(lobby, cors);
    }
    if (path === "/v1/leaderboard" && request.method === "GET") return getLeaderboard(request, env, config, ctx, cors);
    const profile = /^\/v1\/profiles\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (profile && request.method === "GET") return await getProfile(request, env, config, ctx, cors, profile[1], url);
    for (const [method, pattern, handler, needsAuth, limited] of ROUTES) {
      if (method !== request.method) continue;
      const match = pattern.exec(path);
      if (!match) continue;
      const auth = needsAuth ? await requireAuth(request, env, config) : null;
      if (limited) await limitWrites(env, auth);
      if (limited === "change") await spendChange(env, config, request, auth.sub);
      return withCors(await handler(request, env, config, ctx, url, match, auth), cors);
    }
    fail(404, "not-found", "There is nothing here.");
  } catch (error) {
    return withCors(errorResponse(error), cors);
  }
};

// The cron. Cloudflare's free plan allows a run 50 database queries, so every
// step is a fixed few queries or a capped number of accounts (the numbers in
// the margin are each step's most), and the work is spread over twelve runs an
// hour (wrangler.toml):
//   - the hourly run (minute 0): imports, the leaderboard, a little sync
//     garbage, deleted accounts, old sessions, the profiles that waited, what
//     sync stores for everyone (the storage ceiling's count), the counts of
//     days gone by, and at 03:00 UTC the old reports and log lines and the
//     rows of items deleted long ago;
//   - the eleven light runs (every five minutes between): sync garbage, more
//     accounts of it, and a few more of the profiles that waited. Sync is one
//     pack a press now, so an account that syncs leaves a dead pack behind
//     most days, and a look of the cron is what frees it: 180 accounts an
//     hour, some 4,300 a day.
// R2 listings the cron makes are bounded per day (budget.js cronPages).
// (Not exported: the runtime takes every export of this module for a handler.)
const HOURLY_CRON = "0 * * * *";

// Profiles a light run writes (the hourly one writes stats.js PROFILES_A_RUN):
// 420 an hour in all (an account's profile changes at most once a day, with
// its daily report, so that is ten thousand accounts a day), which with the
// packs and the cron's listings stays under R2's free million class A
// operations a month (SETUP.md).
const LIGHT_PROFILES = 20;

export const runScheduled = async (env, { at = Date.now(), light = false } = {}) => {
  const now = Math.floor(at / 1000);
  const db = env.DB;
  const pages = await cronPages(db, now).catch(() => ({ left: 0 })); // 1
  const before = pages.left;
  const steps = light
    ? {
      garbage: () => collectGarbage(env, { now, accounts: 16, pages }), // 33
      profiles: () => writeStaleProfiles(env, { profiles: LIGHT_PROFILES }), // 2
    }
    : {
      imports: () => countImports(env), // 8
      leaderboard: () => materializeLeaderboard(env), // 3
      garbage: () => collectGarbage(env, { now, accounts: 4, pages }), // 9
      purge: () => purgeDeleted(env, { pages }), // 2
      sessions: () => db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now).run(), // 1
      resets: () => db.prepare("DELETE FROM resets WHERE expires_at < ?").bind(now).run(), // 1
      profiles: () => writeStaleProfiles(env), // 2
      stored: () => countStored(db, now), // 1
      spend: () => pruneSpend(db, now), // 1
      ...(new Date(at).getUTCHours() === 3 ? { moderation: () => pruneModeration(env, now), tombstones: () => pruneTombstones(env, { now }) } : {}), // 3 + 2
    };
  const outcome = {};
  // Imports first: the leaderboard and the profiles then show what they just became.
  for (const name of Object.keys(steps)) {
    try {
      outcome[name] = await steps[name]();
    } catch (error) {
      outcome[name] = `failed: ${error?.message || error}`;
      console.error(`cloud cron: ${name} failed`, error);
    }
  }
  if (Number.isFinite(before) && pages.left < before) await noteCronPages(db, now, before - pages.left).catch(() => {}); // 1
  return outcome;
};

export default {
  fetch: handleRequest,
  scheduled: (event, env, ctx) => ctx.waitUntil(runScheduled(env, { at: event.scheduledTime, light: event.cron !== HOURLY_CRON })),
};
