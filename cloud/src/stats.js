/*! Open Historia — stats, the leaderboard, public profiles and the scenario import credit © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Three numbers per account: turns played (time skips completed), output
// tokens (what the player's AI wrote, counted from the providers' own usage
// figures, estimated where a provider gives none), and imports of the
// scenarios the player published while signed in.
//
// The game reports its turns and tokens itself, a batch at a time (at most
// every few turns, and when the game is put away), so they are only as honest
// as the client: the server holds each account to cheap daily bounds
// (OH_MAX_TURNS_PER_DAY, OH_MAX_TOKENS_PER_DAY) and moderators can reset an
// account's stats. No heavier anti-cheat, by design.
//
// Reading costs almost nothing: the hourly cron makes the leaderboard into one
// JSON file in R2, and each public profile is one JSON file written when it
// changes; both are served through the edge cache (on a custom domain) and an
// in-isolate copy. No read of the leaderboard or a profile touches D1.

import { nowSeconds } from "./accounts.js";
import { fail, json, readJson } from "./http.js";
import { sha256Hex } from "./tokens.js";

export const BOARD_SIZE = 100;
const PROFILE_TTL_SECONDS = 300;
const BOARD_TTL_SECONDS = 300;
const MEMORY_TTL_MS = 60_000;

export const LEADERBOARD_KEY = "public/leaderboard.json";
export const profileKey = (id) => `public/profiles/${id}.json`;

const utcDay = (seconds = nowSeconds()) => new Date(seconds * 1000).toISOString().slice(0, 10);
const whole = (value) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
};

// --- Reporting -------------------------------------------------------------------------

// POST /v1/stats { turns, outputTokens } → what was kept, and the totals.
export const reportStats = async (request, env, config, auth, ctx) => {
  const body = await readJson(request, 4 * 1024);
  const turns = Math.min(whole(body.turns), config.maxTurnsPerDay);
  const tokens = Math.min(whole(body.outputTokens), config.maxTokensPerDay);
  if (!turns && !tokens) return json({ kept: { turns: 0, outputTokens: 0 } });
  const db = env.DB;
  const day = utcDay();
  const today = await db.prepare("SELECT turns, output_tokens FROM stats_daily WHERE account_id = ? AND day = ?").bind(auth.sub, day).first();
  const keptTurns = Math.max(0, Math.min(turns, config.maxTurnsPerDay - Number(today?.turns || 0)));
  const keptTokens = Math.max(0, Math.min(tokens, config.maxTokensPerDay - Number(today?.output_tokens || 0)));
  if (keptTurns || keptTokens) {
    await db.batch([
      db.prepare(
        `INSERT INTO stats_daily (account_id, day, turns, output_tokens) VALUES (?, ?, ?, ?)
         ON CONFLICT(account_id, day) DO UPDATE SET turns = turns + excluded.turns, output_tokens = output_tokens + excluded.output_tokens`,
      ).bind(auth.sub, day, keptTurns, keptTokens),
      db.prepare(
        `INSERT INTO stats (account_id, turns, output_tokens, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(account_id) DO UPDATE SET turns = turns + excluded.turns, output_tokens = output_tokens + excluded.output_tokens, updated_at = excluded.updated_at`,
      ).bind(auth.sub, keptTurns, keptTokens, nowSeconds()),
    ]);
    ctx?.waitUntil?.(writeProfile(env, auth.sub));
  }
  return json({ kept: { turns: keptTurns, outputTokens: keptTokens } });
};

// --- Public achievements ------------------------------------------------------------------

const KEY = /^(global|scenario):\S{1,300}$/;
const text = (value, max) => String(value ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim().slice(0, max);
const MAX_UNLOCKED = 2000;
const MAX_PROGRESS = 500;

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

// POST /v1/profile/achievements { unlocked: [...], progress: [...], globalTotal }
// The player's unlocks are public by design (they are what a profile shows);
// nothing else about their games is.
export const reportAchievements = async (request, env, config, auth, ctx) => {
  const body = await readJson(request, 512 * 1024);
  const unlocked = (Array.isArray(body.unlocked) ? body.unlocked : []).slice(0, MAX_UNLOCKED).map((row) => cleanAchievement(row)).filter(Boolean);
  const progress = (Array.isArray(body.progress) ? body.progress : []).slice(0, MAX_PROGRESS).map((row) => cleanAchievement(row, { withProgress: true })).filter(Boolean);
  const value = JSON.stringify({ unlocked, progress, globalTotal: Math.min(whole(body.globalTotal), 10_000) });
  const now = nowSeconds();
  await env.DB.prepare(
    `INSERT INTO profiles (account_id, version, achievements, updated_at) VALUES (?, 1, ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET achievements = excluded.achievements, updated_at = excluded.updated_at`,
  ).bind(auth.sub, value, now).run();
  ctx?.waitUntil?.(writeProfile(env, auth.sub));
  return json({ ok: true, unlocked: unlocked.length, progress: progress.length });
};

// The public profile's JSON, written to R2 (or removed: a hidden, unlisted or
// deleted account has none). Its version goes up with each write, and every
// link carries it, so no cache serves an old copy for long.
export const writeProfile = async (env, accountId) => {
  const db = env.DB;
  const account = await db.prepare("SELECT id, display_name, listed, hidden, created_at FROM accounts WHERE id = ?").bind(accountId).first();
  if (!account || !account.listed || account.hidden) {
    await env.BLOBS.delete(profileKey(accountId));
    return null;
  }
  const stats = await db.prepare("SELECT turns, output_tokens, imports FROM stats WHERE account_id = ?").bind(accountId).first();
  const bumped = await db.prepare(
    `INSERT INTO profiles (account_id, version, achievements, updated_at) VALUES (?, 1, '{}', ?)
     ON CONFLICT(account_id) DO UPDATE SET version = version + 1 RETURNING version, achievements`,
  ).bind(accountId, nowSeconds()).first();
  let achievements = { unlocked: [], progress: [], globalTotal: 0 };
  try {
    achievements = { ...achievements, ...JSON.parse(bumped?.achievements || "{}") };
  } catch {
    // a damaged row shows no achievements rather than failing the profile
  }
  const profile = {
    id: account.id,
    name: account.display_name,
    version: Number(bumped?.version || 1),
    joined: utcDay(account.created_at).slice(0, 7),
    stats: { turns: Number(stats?.turns || 0), outputTokens: Number(stats?.output_tokens || 0), imports: Number(stats?.imports || 0) },
    achievements,
    updatedAt: new Date().toISOString(),
  };
  await env.BLOBS.put(profileKey(accountId), JSON.stringify(profile), { httpMetadata: { contentType: "application/json" } });
  return profile;
};

// --- Serving the public JSON -----------------------------------------------------------------

const memory = new Map();
export const __clearPublicMemory = () => memory.clear();

const cachedPublic = async (env, ctx, objectKey, cacheUrl, ttl) => {
  const hit = memory.get(cacheUrl);
  if (hit && Date.now() - hit.at < MEMORY_TTL_MS) return hit.body;
  const edge = typeof caches !== "undefined" ? caches.default : null;
  const request = new Request(cacheUrl);
  const cached = edge ? await edge.match(request) : null;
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

export const getProfile = async (request, env, config, ctx, cors, id, url) => {
  if (!/^a[0-9a-f]{24}$/.test(id)) fail(404, "no-profile", "There is no such player.");
  const version = Math.max(0, Math.trunc(Number(url.searchParams.get("v")) || 0));
  const body = await cachedPublic(env, ctx, profileKey(id), `https://cache.openhistoria.internal/profiles/${id}?v=${version}`, PROFILE_TTL_SECONDS);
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
      `SELECT a.id, a.display_name, s.${column} AS value, p.version
       FROM stats s JOIN accounts a ON a.id = s.account_id LEFT JOIN profiles p ON p.account_id = a.id
       WHERE a.listed = 1 AND a.hidden = 0 AND s.${column} > 0
       ORDER BY s.${column} DESC, a.created_at ASC LIMIT ?`,
    ).bind(BOARD_SIZE).all();
    boards[name] = (results || []).map((row, index) => ({ rank: index + 1, id: row.id, name: row.display_name, value: Number(row.value), v: Number(row.version || 0) }));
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
  let changed = 0;
  for (const [account, imports] of totals) {
    const current = await env.DB.prepare("SELECT imports FROM stats WHERE account_id = ?").bind(account).first();
    if (Number(current?.imports || 0) === imports) continue;
    await env.DB.prepare(
      `INSERT INTO stats (account_id, imports, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET imports = excluded.imports, updated_at = excluded.updated_at`,
    ).bind(account, imports, nowSeconds()).run();
    await writeProfile(env, account);
    changed += 1;
  }
  return changed;
};
