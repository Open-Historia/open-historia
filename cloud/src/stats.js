/*! Open Historia — stats, the leaderboard, public profiles and the scenario import credit © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Three numbers per account: turns played (time skips completed), output
// tokens (what the player's AI wrote, counted from the providers' own usage
// figures, estimated where a provider gives none), and imports of the
// scenarios the player published while signed in.
//
// The game reports its turns and tokens itself, ONE report in 24 hours at
// most (the owner, 2026-12-07; held here too, so a changed game cannot spend
// more), so they are only as honest as the client: each report is held to
// cheap bounds (OH_MAX_TURNS_PER_DAY, OH_MAX_TOKENS_PER_DAY) and moderators
// can reset an account's stats. No heavier anti-cheat, by design.
//
// Reading costs almost nothing: the hourly cron makes the leaderboard into one
// JSON file in R2, and each public profile is one JSON file; both are served
// through the edge cache (on a custom domain) and an in-isolate copy. No read
// of the leaderboard or a profile touches D1.
//
// Writing a profile's file is an R2 write, which the free plan counts, so a
// player's requests never make one: the daily report marks the profile stale
// (in the row it writes anyway), and the cron writes the stale ones, a bounded
// number each run (PROFILES_A_RUN), so a profile's file changes at most once
// a day. What a moderator does, and unlisting, hiding or deleting (which
// removes the file), take effect at once.

import { nowSeconds } from "./accounts.js";
import { utcDay } from "./budget.js";
import { fail, json, readJson } from "./http.js";
import { sha256Hex } from "./tokens.js";

export const BOARD_SIZE = 100;
const PROFILE_TTL_SECONDS = 300;
const BOARD_TTL_SECONDS = 300;
const MEMORY_TTL_MS = 60_000;

export const LEADERBOARD_KEY = "public/leaderboard.json";
export const profileKey = (id) => `public/profiles/${id}.json`;

const whole = (value) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
};

// --- Reporting -------------------------------------------------------------------------

// The owner, 2026-12-07: "the game should only update the leaderboard if it
// hasn't updated it in the last 24 hours". An account's numbers and its
// public achievements are ONE report, taken at most once in 24 hours. The
// rule is held here and not only by the game: a report inside that time is
// refused after one read of the account's row, before anything is written
// (it is not even counted among the account's changes of the day).
export const REPORT_EVERY_SECONDS = 24 * 3600;

// The batch ids an account sent last: a batch sent again is not counted.
const BATCHES_KEPT = 8;
const BATCH_ID = /^[A-Za-z0-9_-]{1,40}$/;

const KEY = /^(global|scenario):\S{1,300}$/;
const text = (value, max) => String(value ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim().slice(0, max);
const MAX_UNLOCKED = 2000;
const MAX_PROGRESS = 500;
// The whole report. The free plan gives a request 10 ms of processor time,
// and every row is cleaned: 128 KB is some 400 achievements with their words.
const ACHIEVEMENTS_BYTES = 128 * 1024;

// Accounts whose import count the cron writes in one run.
const IMPORTS_A_RUN = 5;

const cleanAchievement = (row, { withProgress = false } = {}) => {
  if (!row || typeof row !== "object" || typeof row.key !== "string" || !KEY.test(row.key)) return null;
  const out = {
    key: row.key,
    title: text(row.title, 80),
    description: text(row.description, 240),
    icon: text(row.icon, 24),
    ...(text(row.scenario, 120) ? { scenario: text(row.scenario, 120) } : {}),
  };
  if (!out.title) return null;
  if (withProgress) {
    const target = whole(row.target);
    if (!target) return null;
    return { ...out, value: Math.min(whole(row.value), target), target };
  }
  const at = text(row.at, 40);
  return at ? { ...out, at, ...(text(row.date, 20) ? { date: text(row.date, 20) } : {}) } : null;
};

// The public achievements as they are kept: { unlocked, progress, globalTotal }.
const cleanAchievements = (body) => {
  const unlocked = (Array.isArray(body?.unlocked) ? body.unlocked : []).slice(0, MAX_UNLOCKED).map((row) => cleanAchievement(row)).filter(Boolean);
  const progress = (Array.isArray(body?.progress) ? body.progress : []).slice(0, MAX_PROGRESS).map((row) => cleanAchievement(row, { withProgress: true })).filter(Boolean);
  return { unlocked, progress, globalTotal: Math.min(whole(body?.globalTotal), 10_000) };
};

const batchesIn = (value) => {
  try {
    const list = JSON.parse(value || "[]");
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
};

// One report: turns and output tokens to add (each held to the day's bound,
// OH_MAX_TURNS_PER_DAY and OH_MAX_TOKENS_PER_DAY: one report is one day), and
// the public achievements when the game sends them.
//   - Inside 24 hours of the last one: 429 "report-daily", with `retryAt`.
//     One read, nothing written.
//   - The same batch again (its answer was lost): answered as taken, counted
//     once, nothing written.
//   - Otherwise two statements in one transaction: the account's numbers
//     (written only if no other report got there first: reports sent together
//     cannot both be taken), and its profile, marked for the cron, which
//     writes the public file. A player's request never writes that file.
const takeReport = async (env, config, auth, { turns = 0, tokens = 0, batch = "", achievements = null }) => {
  const db = env.DB;
  const now = nowSeconds();
  const last = await db.prepare("SELECT reported_at, last_batch FROM stats WHERE account_id = ?").bind(auth.sub).first();
  const lastAt = Number(last?.reported_at || 0);
  if (batch && batchesIn(last?.last_batch).includes(batch)) return json({ kept: { turns: 0, outputTokens: 0 }, already: true, nextAt: lastAt + REPORT_EVERY_SECONDS });
  if (lastAt && now - lastAt < REPORT_EVERY_SECONDS) {
    fail(429, "report-daily", "The leaderboard takes one update a day from each account.", { retryAt: lastAt + REPORT_EVERY_SECONDS });
  }
  // Nothing to report is not a report: the day is not spent on it.
  if (!turns && !tokens && !achievements) return json({ kept: { turns: 0, outputTokens: 0 } });
  const cut = now - REPORT_EVERY_SECONDS;
  const value = achievements ? JSON.stringify(achievements) : null;
  const outcomes = await db.batch([
    db.prepare(
      `INSERT INTO stats (account_id, turns, output_tokens, updated_at, reported_at, last_batch)
       VALUES (?1, ?2, ?3, ?4, ?4, CASE WHEN ?5 = '' THEN '[]' ELSE json_array(?5) END)
       ON CONFLICT(account_id) DO UPDATE SET
         turns = turns + ?2, output_tokens = output_tokens + ?3, updated_at = ?4, reported_at = ?4,
         last_batch = CASE WHEN ?5 = '' THEN last_batch ELSE (
           SELECT json_group_array(value) FROM (
             SELECT value FROM (
               SELECT ?5 AS value, 0 AS place
               UNION ALL SELECT j.value, j.key + 1 FROM json_each(COALESCE(stats.last_batch, '[]')) j
             ) ORDER BY place LIMIT ${BATCHES_KEPT})) END
       WHERE reported_at <= ?6`,
    ).bind(auth.sub, turns, tokens, now, batch, cut),
    // Only beside a report that was taken (its stamp is this request's).
    db.prepare(
      `INSERT INTO profiles (account_id, version, achievements, updated_at, stale)
       SELECT ?1, 1, COALESCE(?2, '{}'), ?3, 1 WHERE (SELECT reported_at FROM stats WHERE account_id = ?1) = ?3
       ON CONFLICT(account_id) DO UPDATE SET achievements = COALESCE(?2, achievements), updated_at = ?3, stale = 1`,
    ).bind(auth.sub, value, now),
  ]);
  if (!outcomes[0]?.meta?.changes) {
    fail(429, "report-daily", "The leaderboard takes one update a day from each account.", { retryAt: now + REPORT_EVERY_SECONDS });
  }
  return json({
    kept: { turns, outputTokens: tokens },
    nextAt: now + REPORT_EVERY_SECONDS,
    ...(achievements ? { unlocked: achievements.unlocked.length, progress: achievements.progress.length } : {}),
  });
};

// POST /v1/stats { turns, outputTokens, batch?, achievements? } → what was kept.
export const reportStats = async (request, env, config, auth) => {
  const body = await readJson(request, ACHIEVEMENTS_BYTES + 4 * 1024);
  return takeReport(env, config, auth, {
    turns: Math.min(whole(body.turns), config.maxTurnsPerDay),
    tokens: Math.min(whole(body.outputTokens), config.maxTokensPerDay),
    batch: typeof body.batch === "string" && BATCH_ID.test(body.batch) ? body.batch : "",
    achievements: body.achievements && typeof body.achievements === "object" ? cleanAchievements(body.achievements) : null,
  });
};

// --- Public achievements ------------------------------------------------------------------

// POST /v1/profile/achievements { unlocked: [...], progress: [...], globalTotal }
// The player's unlocks are public by design (they are what a profile shows);
// nothing else about their games is. The game sends them inside its daily
// report (above); sent by themselves they are that day's report all the same.
export const reportAchievements = async (request, env, config, auth) => {
  const body = await readJson(request, ACHIEVEMENTS_BYTES);
  const achievements = cleanAchievements(body);
  const answer = await takeReport(env, config, auth, { achievements });
  return answer;
};

// The public profile's JSON, written to R2 (or removed: a hidden, unlisted or
// deleted account has none). Its version goes up with each write, and every
// link carries it, so no cache serves an old copy for long.
//   - `now` (a moderator's action, the cron): written at once.
//   - otherwise (a player's own request): written at once only if it never
//     was; else marked stale for the cron, so no number of requests makes
//     more R2 writes than the cron's bounded few.
// writeProfileLogged for work that runs after the answer (ctx.waitUntil): a
// failure there would otherwise vanish without a trace.
export const PROFILES_A_RUN = 200;

export const writeProfileLogged = (env, accountId, options) => writeProfile(env, accountId, options).catch((error) => {
  console.error(`cloud: the public profile of ${accountId} was not written`, error?.message || error);
  return null;
});

export const writeProfile = async (env, accountId, { now: atOnce = false } = {}) => {
  const db = env.DB;
  const account = await db.prepare("SELECT id, display_name, listed, hidden, created_at FROM accounts WHERE id = ?").bind(accountId).first();
  if (!account || !account.listed || account.hidden) {
    await env.BLOBS.delete(profileKey(accountId));
    return null;
  }
  const stats = await db.prepare("SELECT turns, output_tokens, imports FROM stats WHERE account_id = ?").bind(accountId).first();
  const bumped = await db.prepare(
    `INSERT INTO profiles (account_id, version, achievements, updated_at, written_at) VALUES (?1, 1, '{}', ?2, ?2)
     ON CONFLICT(account_id) DO UPDATE SET version = version + 1, written_at = ?2, stale = 0 WHERE ?3 OR written_at = 0
     RETURNING version, achievements`,
  ).bind(accountId, nowSeconds(), atOnce ? 1 : 0).first();
  if (!bumped) {
    await db.prepare("UPDATE profiles SET stale = 1 WHERE account_id = ? AND stale = 0").bind(accountId).run();
    return null;
  }
  const profile = profileOf(account, stats, bumped.achievements, bumped.version);
  await env.BLOBS.put(profileKey(accountId), JSON.stringify(profile), { httpMetadata: { contentType: "application/json" } });
  return profile;
};

// What a public profile's file says.
const profileOf = (account, stats, achievementsText, version) => {
  let achievements = { unlocked: [], progress: [], globalTotal: 0 };
  try {
    achievements = { ...achievements, ...JSON.parse(achievementsText || "{}") };
  } catch {
    // a damaged row shows no achievements rather than failing the profile
  }
  return {
    id: account.id,
    name: account.display_name,
    version: Number(version || 1),
    joined: utcDay(account.created_at).slice(0, 7),
    stats: { turns: Number(stats?.turns || 0), outputTokens: Number(stats?.output_tokens || 0), imports: Number(stats?.imports || 0) },
    achievements,
    updatedAt: new Date().toISOString(),
  };
};

// The cron: the profiles that changed since they were last written. Two
// queries however many profiles (the free plan allows a run 50), and one R2
// write each.
export const writeStaleProfiles = async (env, { profiles = PROFILES_A_RUN } = {}) => {
  const db = env.DB;
  const { results } = await db.prepare(
    `SELECT p.account_id, p.version, p.achievements, a.id, a.display_name, a.listed, a.hidden, a.created_at, s.turns, s.output_tokens, s.imports
     FROM profiles p LEFT JOIN accounts a ON a.id = p.account_id LEFT JOIN stats s ON s.account_id = p.account_id
     WHERE p.stale = 1 LIMIT ?`,
  ).bind(profiles).all();
  if (!results?.length) return 0;
  const written = [];
  const settled = [];
  for (const row of results) {
    try {
      // Unlisted, hidden or gone meanwhile: no file, and no longer stale.
      if (!row.id || !row.listed || row.hidden) await env.BLOBS.delete(profileKey(row.account_id));
      else {
        await env.BLOBS.put(profileKey(row.account_id), JSON.stringify(profileOf(row, row, row.achievements, Number(row.version) + 1)), { httpMetadata: { contentType: "application/json" } });
        written.push(row.account_id);
      }
      settled.push(row.account_id);
    } catch (error) {
      console.error(`cloud: the public profile of ${row.account_id} was not written`, error?.message || error);
    }
  }
  if (settled.length) {
    await db.prepare(
      `UPDATE profiles SET stale = 0, written_at = ?1,
         version = version + (CASE WHEN account_id IN (SELECT value FROM json_each(?2)) THEN 1 ELSE 0 END)
       WHERE account_id IN (SELECT value FROM json_each(?3))`,
    ).bind(nowSeconds(), JSON.stringify(written), JSON.stringify(settled)).run();
  }
  return written.length;
};

// --- Serving the public JSON -----------------------------------------------------------------

const memory = new Map();
// When each profile was last read from R2 past its cached copy (getProfile).
const freshReads = new Map();
const FRESH_EVERY_MS = 5000;
export const __clearPublicMemory = () => {
  memory.clear();
  freshReads.clear();
};

// `fresh`: skip both copies (they are older than what was asked for) and
// read R2, putting what it holds in their place.
const cachedPublic = async (env, ctx, objectKey, cacheUrl, ttl, { fresh = false } = {}) => {
  const hit = fresh ? null : memory.get(cacheUrl);
  if (hit && Date.now() - hit.at < MEMORY_TTL_MS) return hit.body;
  const edge = typeof caches !== "undefined" ? caches.default : null;
  const request = new Request(cacheUrl);
  const cached = edge && !fresh ? await edge.match(request) : null;
  if (cached) {
    const body = await cached.text();
    memory.set(cacheUrl, { at: Date.now(), body });
    return body;
  }
  const object = await env.BLOBS.get(objectKey);
  const body = object ? await object.text() : null;
  if (body !== null) {
    memory.set(cacheUrl, { at: Date.now(), body });
    if (memory.size > 500) memory.delete(memory.keys().next().value);
    if (edge) ctx?.waitUntil?.(edge.put(request, new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${ttl}` } })));
  }
  return body;
};

const publicJson = (body, ttl, cors) => new Response(body, {
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${ttl}`, "X-Content-Type-Options": "nosniff", ...cors },
});

export const getLeaderboard = async (request, env, config, ctx, cors) => {
  const body = await cachedPublic(env, ctx, LEADERBOARD_KEY, "https://cache.openhistoria.internal/leaderboard", BOARD_TTL_SECONDS);
  return publicJson(body ?? JSON.stringify({ generatedAt: null, boards: { turns: [], outputTokens: [], imports: [] } }), BOARD_TTL_SECONDS, cors);
};

const versionIn = (body) => {
  try {
    return Number(JSON.parse(body)?.version) || 0;
  } catch {
    return 0;
  }
};

// Cached under the id alone, so a made-up ?v= is no way around the cache
// (each would be an R2 read and a Worker run of its own). The version a link
// carries only says how new a copy must be: an older cached one is read again.
export const getProfile = async (request, env, config, ctx, cors, id, url) => {
  if (!/^a[0-9a-f]{24}$/.test(id)) fail(404, "no-profile", "There is no such player.");
  const version = Math.max(0, Math.trunc(Number(url.searchParams.get("v")) || 0));
  const cacheUrl = `https://cache.openhistoria.internal/profiles/${id}`;
  let body = await cachedPublic(env, ctx, profileKey(id), cacheUrl, PROFILE_TTL_SECONDS);
  if (body !== null && version > versionIn(body) && Date.now() - (freshReads.get(id) ?? 0) > FRESH_EVERY_MS) {
    // At most one such read per profile every few seconds: a version from
    // the future is no way around the cache either.
    freshReads.delete(id);
    freshReads.set(id, Date.now());
    if (freshReads.size > 500) freshReads.delete(freshReads.keys().next().value);
    body = await cachedPublic(env, ctx, profileKey(id), cacheUrl, PROFILE_TTL_SECONDS, { fresh: true });
  }
  if (body === null) fail(404, "no-profile", "This player's profile is not public.");
  return publicJson(body, PROFILE_TTL_SECONDS, cors);
};

// --- The hourly making of the leaderboard ------------------------------------------------------

const BOARDS = Object.freeze([
  ["turns", "turns"],
  ["outputTokens", "output_tokens"],
  ["imports", "imports"],
]);

export const materializeLeaderboard = async (env) => {
  const boards = {};
  for (const [name, column] of BOARDS) {
    const { results } = await env.DB.prepare(
      `SELECT a.id, a.display_name, s.${column} AS value, s.reported_at, p.version
       FROM stats s JOIN accounts a ON a.id = s.account_id LEFT JOIN profiles p ON p.account_id = a.id
       WHERE a.listed = 1 AND a.hidden = 0 AND s.${column} > 0
       ORDER BY s.${column} DESC, a.created_at ASC LIMIT ?`,
    ).bind(BOARD_SIZE).all();
    boards[name] = (results || []).map((row, index) => ({ rank: index + 1, id: row.id, name: row.display_name, value: Number(row.value), v: Number(row.version || 0), at: Number(row.reported_at || 0) }));
  }
  const body = JSON.stringify({ generatedAt: new Date().toISOString(), boards });
  await env.BLOBS.put(LEADERBOARD_KEY, body, { httpMetadata: { contentType: "application/json" } });
  return boards;
};

// --- Scenarios published while signed in ---------------------------------------------------------

// The Scenario-Key line the game's Publish button writes into a hub post
// (src/runtime/hubPosts.js SCENARIO_KEY_LINE): the game's own format, read as such.
const SCENARIO_KEY = /^\s*Scenario-Key:\s*([A-Za-z0-9-]{8,64})\s*$/im;
export const HUB_INDEX_URL = "https://raw.githubusercontent.com/Open-Historia/Open-historia-scenarios/hub-index/index.json";

// POST /v1/hub/claim { key }: sent when the player presses Publish, BEFORE the
// post exists. The first claim of a key wins; it only counts for a post made
// after it, so nobody can claim someone else's scenario once it is public.
export const claimScenario = async (request, env, config, auth) => {
  const body = await readJson(request, 2048);
  const key = String(body.key ?? "");
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) fail(400, "bad-key", "That is not a scenario key.");
  await env.DB.prepare("INSERT OR IGNORE INTO hub_claims (key_hash, account_id, claimed_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(`oh/v1/scenario-key\n${key}`), auth.sub, nowSeconds()).run();
  const row = await env.DB.prepare("SELECT account_id FROM hub_claims WHERE key_hash = ?").bind(await sha256Hex(`oh/v1/scenario-key\n${key}`)).first();
  return json({ ok: true, yours: row?.account_id === auth.sub });
};

// Imports per account: the counter's counts (tools/import-counter, bound as
// IMPORT_COUNTER) of each released post whose Scenario-Key an account claimed
// before the post was made. Written only where the number changed.
export const countImports = async (env, { fetchImpl = fetch } = {}) => {
  if (!env.IMPORT_COUNTER?.fetch) return 0;
  const countsResponse = await env.IMPORT_COUNTER.fetch(new Request("https://import-counter/counts"));
  if (!countsResponse.ok) return 0;
  const counts = await countsResponse.json();
  const indexResponse = await fetchImpl(HUB_INDEX_URL, { cf: { cacheTtl: 3600 } });
  if (!indexResponse.ok) return 0;
  const index = await indexResponse.json();
  const { results } = await env.DB.prepare("SELECT key_hash, account_id, claimed_at FROM hub_claims").all();
  const claims = new Map((results || []).map((row) => [row.key_hash, row]));
  if (!claims.size) return 0;
  const totals = new Map();
  for (const post of Array.isArray(index?.posts) ? index.posts : []) {
    const key = SCENARIO_KEY.exec(String(post?.body ?? ""))?.[1];
    if (!key) continue;
    const claim = claims.get(await sha256Hex(`oh/v1/scenario-key\n${key}`));
    const madeAt = Math.floor(Date.parse(post.created_at) / 1000);
    if (!claim || !Number.isFinite(madeAt) || claim.claimed_at > madeAt) continue;
    const count = whole(counts?.[String(post.number)]?.count);
    totals.set(claim.account_id, (totals.get(claim.account_id) || 0) + count);
  }
  // What each of those accounts has now, in one read; then the few that
  // changed (IMPORTS_A_RUN a run: the rest follow at the next), each one
  // statement, and their profiles marked for the cron's writing.
  const { results: stored } = await env.DB.prepare("SELECT account_id, imports FROM stats WHERE account_id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify([...totals.keys()])).all();
  const now = new Map((stored || []).map((row) => [row.account_id, Number(row.imports || 0)]));
  const changed = [...totals].filter(([account, imports]) => (now.get(account) ?? 0) !== imports).slice(0, IMPORTS_A_RUN);
  if (!changed.length) return 0;
  const at = nowSeconds();
  await env.DB.batch([
    ...changed.map(([account, imports]) => env.DB.prepare(
      `INSERT INTO stats (account_id, imports, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET imports = excluded.imports, updated_at = excluded.updated_at`,
    ).bind(account, imports, at)),
    env.DB.prepare(
      `INSERT INTO profiles (account_id, version, achievements, updated_at, stale)
       SELECT value, 1, '{}', ?1, 1 FROM json_each(?2) WHERE true
       ON CONFLICT(account_id) DO UPDATE SET stale = 1`,
    ).bind(at, JSON.stringify(changed.map(([account]) => account))),
  ]);
  return changed.length;
};
