/*! Open Historia — stats, the leaderboard, public profiles and import credit: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/stats.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { runScheduled } from "../src/index.js";
import { __clearPublicMemory, countImports, writeStaleProfiles } from "../src/stats.js";
import { fakeEnv } from "./fakeCloud.js";
import { call, makeAccount } from "./helpers.js";

test("stats are added in batches and held to the day's bounds", async () => {
  const env = fakeEnv({ OH_MAX_TURNS_PER_DAY: "50", OH_MAX_TOKENS_PER_DAY: "1000" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const first = await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 30, outputTokens: 600 } });
  assert.deepEqual(first.data.kept, { turns: 30, outputTokens: 600 });
  const second = await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 30, outputTokens: 600 } });
  assert.deepEqual(second.data.kept, { turns: 20, outputTokens: 400 }, "only what is left of the day");
  const third = await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 5, outputTokens: 5 } });
  assert.deepEqual(third.data.kept, { turns: 0, outputTokens: 0 });
  const silly = await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: -4, outputTokens: "lots" } });
  assert.deepEqual(silly.data.kept, { turns: 0, outputTokens: 0 });
  const row = await env.DB.prepare("SELECT turns, output_tokens FROM stats WHERE account_id = ?").bind(ada.id).first();
  assert.deepEqual({ ...row }, { turns: 50, output_tokens: 1000 });
});

test("the leaderboard is made by the cron, lists only listed, visible accounts, and is read without D1", async () => {
  __clearPublicMemory();
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  const cy = await makeAccount(env, { email: "cy@example.test", name: "Cyd", fill: 17 });
  await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 10, outputTokens: 500 } });
  await call(env, "POST", "/v1/stats", { token: bo.token, body: { turns: 20, outputTokens: 100 } });
  await call(env, "POST", "/v1/stats", { token: cy.token, body: { turns: 99, outputTokens: 999 } });
  await call(env, "PATCH", "/v1/account", { token: cy.token, body: { listed: false } });
  await runScheduled(env);
  const reads = env.DB.reads;
  const board = await call(env, "GET", "/v1/leaderboard");
  assert.equal(env.DB.reads, reads, "reading the leaderboard never touches D1");
  assert.match(board.headers.get("Cache-Control"), /public, max-age=\d+/);
  assert.deepEqual(board.data.boards.turns.map((row) => [row.rank, row.name, row.value]), [[1, "Bob", 20], [2, "Ada", 10]]);
  assert.deepEqual(board.data.boards.outputTokens.map((row) => row.name), ["Ada", "Bob"]);
  assert.ok(!JSON.stringify(board.data).includes("@"), "no email is ever on the leaderboard");
  assert.ok(board.data.boards.turns.every((row) => row.v >= 1), "each row links a profile version");
});

test("a public profile shows stats and every unlocked achievement; hidden and unlisted ones are not public", async () => {
  __clearPublicMemory();
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 3, outputTokens: 30 } });
  const sent = await call(env, "POST", "/v1/profile/achievements", {
    token: ada.token,
    body: {
      unlocked: [
        { key: "global:first-skip", title: "First steps", description: "Finish a time skip.", icon: "clock", at: "2026-12-01T10:00:00.000Z", date: "1914-07-28" },
        { key: "scenario:great-war/kaiser", title: "Kaiser", description: "Win as Germany.", icon: "crown", at: "2026-12-01T11:00:00.000Z", scenario: "The Great War" },
        { key: "bad key", title: "Nope", at: "x" },
        { key: "global:no-title", at: "2026-12-01T10:00:00.000Z" },
      ],
      progress: [{ key: "global:wars", title: "Warmonger", description: "Win 10 wars.", value: 15, target: 10 }],
      globalTotal: 1,
    },
  });
  assert.equal(sent.data.unlocked, 2);
  // A profile's file is written at once the first time; a later change waits for the cron.
  assert.equal(await writeStaleProfiles(env), 1);
  __clearPublicMemory();
  const profile = await call(env, "GET", `/v1/profiles/${ada.id}?v=2`);
  assert.equal(profile.status, 200);
  assert.equal(profile.data.name, "Ada");
  assert.deepEqual(profile.data.stats, { turns: 3, outputTokens: 30, imports: 0 });
  assert.deepEqual(profile.data.achievements.unlocked.map((row) => row.key), ["global:first-skip", "scenario:great-war/kaiser"]);
  assert.equal(profile.data.achievements.unlocked[1].scenario, "The Great War");
  assert.deepEqual(profile.data.achievements.progress[0], { key: "global:wars", title: "Warmonger", description: "Win 10 wars.", icon: "", value: 10, target: 10 });
  assert.ok(!JSON.stringify(profile.data).includes("@"));
  await call(env, "PATCH", "/v1/account", { token: ada.token, body: { listed: false } });
  __clearPublicMemory();
  assert.equal((await call(env, "GET", `/v1/profiles/${ada.id}?v=9`)).status, 404);
});

test("imports count for a scenario claimed before its post was made, and only then", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  assert.equal((await call(env, "POST", "/v1/hub/claim", { token: ada.token, body: { key: "ada-scenario-key-1" } })).data.yours, true);
  // Bo tries to claim the same key afterwards: the first claim stands.
  assert.equal((await call(env, "POST", "/v1/hub/claim", { token: bo.token, body: { key: "ada-scenario-key-1" } })).data.yours, false);
  // Bo claims an old post's key (made before any claim): it never counts.
  await call(env, "POST", "/v1/hub/claim", { token: bo.token, body: { key: "someone-elses-old-key" } });
  const future = new Date(Date.now() + 60_000).toISOString();
  const past = new Date(Date.now() - 86_400_000).toISOString();
  env.IMPORT_COUNTER = { fetch: async () => new Response(JSON.stringify({ 11: { count: 40 }, 12: { count: 7 }, 13: { count: 2 } })) };
  const index = {
    posts: [
      { number: 11, created_at: future, body: "### Description\nA scenario\n\nScenario-Key: ada-scenario-key-1\n" },
      { number: 12, created_at: past, body: "Scenario-Key: someone-elses-old-key" },
      { number: 13, created_at: future, body: "no key here" },
    ],
  };
  const changed = await countImports(env, { fetchImpl: async () => new Response(JSON.stringify(index)) });
  assert.equal(changed, 1);
  const rows = await env.DB.prepare("SELECT account_id, imports FROM stats ORDER BY imports DESC").all();
  assert.deepEqual(rows.results.map((row) => [row.account_id, row.imports]), [[ada.id, 40]]);
});

test("M1: reports sent together are held to the day's bounds between them", async () => {
  const env = fakeEnv({ OH_MAX_TURNS_PER_DAY: "600" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  env.DB.latencyMs = 5;
  const answers = await Promise.all(Array.from({ length: 10 }, () => call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 600 } })));
  env.DB.latencyMs = 0;
  const kept = answers.reduce((sum, answer) => sum + answer.data.kept.turns, 0);
  assert.equal(kept, 600);
  assert.equal(await env.DB.prepare("SELECT turns FROM stats WHERE account_id = ?").bind(ada.id).first("turns"), 600);
});

test("M2: a batch sent again (its answer was lost) is counted once", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const body = { turns: 3, outputTokens: 100, batch: "b-0001" };
  assert.equal((await call(env, "POST", "/v1/stats", { token: ada.token, body })).data.kept.turns, 3);
  const again = await call(env, "POST", "/v1/stats", { token: ada.token, body });
  assert.equal(again.status, 200);
  assert.deepEqual(again.data.kept, { turns: 0, outputTokens: 0 });
  await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 2, batch: "b-0002" } });
  assert.equal(await env.DB.prepare("SELECT turns FROM stats WHERE account_id = ?").bind(ada.id).first("turns"), 5);
});

test("M12: a profile is cached under its id; ?v= reads R2 again only past the cached copy's version", async () => {
  __clearPublicMemory();
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 3 } });
  const first = await call(env, "GET", `/v1/profiles/${ada.id}?v=1`);
  assert.equal(first.status, 200);
  const version = first.data.version;
  const reads = env.BLOBS.ops.b;
  for (const v of [0, 1, version, 12345678 % (version + 1)]) assert.equal((await call(env, "GET", `/v1/profiles/${ada.id}?v=${v}`)).status, 200);
  assert.equal(env.BLOBS.ops.b, reads, "no R2 read for a version the cached copy has");
  // A newer profile (its links carry the new version) is read once, then cached.
  await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 1 } });
  await writeStaleProfiles(env);
  const newer = await call(env, "GET", `/v1/profiles/${ada.id}?v=${version + 1}`);
  assert.equal(newer.data.stats.turns, 4);
  const after = env.BLOBS.ops.b;
  await call(env, "GET", `/v1/profiles/${ada.id}?v=${version + 1}`);
  assert.equal(env.BLOBS.ops.b, after);
  // A version from the future is no way around the cache either.
  for (let index = 0; index < 5; index += 1) await call(env, "GET", `/v1/profiles/${ada.id}?v=${version + 1000 + index}`);
  assert.ok(env.BLOBS.ops.b - after <= 1, `${env.BLOBS.ops.b - after} reads`);
});
