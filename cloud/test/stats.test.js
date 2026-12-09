/*! Open Historia — stats, the leaderboard, public profiles and import credit: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/stats.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { runScheduled } from "../src/index.js";
import { REPORT_EVERY_SECONDS, __clearPublicMemory, countImports, writeStaleProfiles } from "../src/stats.js";
import { fakeEnv } from "./fakeCloud.js";
import { call, makeAccount } from "./helpers.js";

const report = (env, account, body) => call(env, "POST", "/v1/stats", { token: account.token, body });
// A day passes for an account: its last report is 24 hours and a minute old.
const dayPasses = (env, account) => env.DB.sqlite.prepare("UPDATE stats SET reported_at = reported_at - ? WHERE account_id = ?").run(REPORT_EVERY_SECONDS + 60, account.id);
const statsOf = (env, account) => ({ ...env.DB.sqlite.prepare("SELECT turns, output_tokens FROM stats WHERE account_id = ?").get(account.id) });

test("the leaderboard takes one report in 24 hours from an account: a second is refused after one read, before anything is written", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const first = await report(env, ada, { turns: 30, outputTokens: 600, batch: "b-0001" });
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.kept, { turns: 30, outputTokens: 600 });
  const dayFromNow = Math.floor(Date.now() / 1000) + REPORT_EVERY_SECONDS;
  assert.ok(Math.abs(first.data.nextAt - dayFromNow) <= 5, "and says when the next one is taken");
  // An hour later, with more turns: not taken, and it cost one read.
  const writes = env.DB.writes;
  const queries = env.DB.queries;
  const second = await report(env, ada, { turns: 5, outputTokens: 50, batch: "b-0002" });
  assert.equal(second.status, 429);
  assert.equal(second.data.error, "report-daily");
  assert.ok(Math.abs(second.data.retryAt - dayFromNow) <= 5, "with when to send it instead");
  assert.equal(env.DB.writes, writes, "nothing was written");
  assert.equal(env.DB.queries - queries, 2, "the session's check and the one read of the account's row");
  // However often a changed game tries, by either door.
  for (let index = 0; index < 20; index += 1) assert.equal((await report(env, ada, { turns: 600, batch: `x-${index}` })).status, 429);
  assert.equal((await call(env, "POST", "/v1/profile/achievements", { token: ada.token, body: { unlocked: [{ key: "global:first", title: "First steps", at: "2026-12-07T10:00:00Z" }], progress: [], globalTotal: 1 } })).status, 429);
  assert.equal(env.DB.writes, writes);
  assert.deepEqual(statsOf(env, ada), { turns: 30, output_tokens: 600 });
  // 24 hours on, the next report is taken, and adds.
  dayPasses(env, ada);
  assert.deepEqual((await report(env, ada, { turns: 5, outputTokens: 50, batch: "b-0002" })).data.kept, { turns: 5, outputTokens: 50 });
  assert.deepEqual(statsOf(env, ada), { turns: 35, output_tokens: 650 });
});

test("a report is one statement for the numbers and one for the profile, and is held to the day's bounds", async () => {
  const env = fakeEnv({ OH_MAX_TURNS_PER_DAY: "50", OH_MAX_TOKENS_PER_DAY: "1000" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const writes = env.DB.writes;
  const r2 = env.BLOBS.ops.a;
  const first = await report(env, ada, { turns: 80, outputTokens: 5000 });
  assert.deepEqual(first.data.kept, { turns: 50, outputTokens: 1000 }, "a report is a day's worth at most");
  assert.equal(env.DB.writes - writes, 2, "the account's numbers, and its profile marked for the cron");
  assert.equal(env.BLOBS.ops.a, r2, "a player's request writes no file");
  // Nothing to report is not a report: nothing is written, and the day is not spent.
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  const before = env.DB.writes;
  assert.deepEqual((await report(env, bo, { turns: -4, outputTokens: "lots" })).data.kept, { turns: 0, outputTokens: 0 });
  assert.equal(env.DB.writes, before);
  assert.deepEqual((await report(env, bo, { turns: 2 })).data.kept, { turns: 2, outputTokens: 0 });
});

test("reports sent together are one report: the others are refused", async () => {
  const env = fakeEnv({ OH_MAX_TURNS_PER_DAY: "600" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  env.DB.latencyMs = 5;
  const answers = await Promise.all(Array.from({ length: 10 }, (_, index) => report(env, ada, { turns: 600, batch: `race-${index}` })));
  env.DB.latencyMs = 0;
  assert.equal(answers.filter((answer) => answer.status === 200).length, 1, answers.map((answer) => answer.status).join());
  assert.ok(answers.filter((answer) => answer.status !== 200).every((answer) => answer.data.error === "report-daily"));
  assert.deepEqual(statsOf(env, ada), { turns: 600, output_tokens: 0 });
});

test("a batch sent again (its answer was lost) is answered as taken, counted once, and writes nothing", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const body = { turns: 3, outputTokens: 100, batch: "b-0001" };
  assert.equal((await report(env, ada, body)).data.kept.turns, 3);
  const writes = env.DB.writes;
  const again = await report(env, ada, body);
  assert.equal(again.status, 200);
  assert.deepEqual(again.data.kept, { turns: 0, outputTokens: 0 });
  assert.equal(again.data.already, true);
  assert.equal(env.DB.writes, writes);
  // The same a day later, when a report would otherwise be taken.
  dayPasses(env, ada);
  assert.equal((await report(env, ada, body)).data.already, true);
  assert.equal((await report(env, ada, { turns: 2, batch: "b-0002" })).data.kept.turns, 2);
  assert.deepEqual(statsOf(env, ada), { turns: 5, output_tokens: 100 });
});

test("the leaderboard is made by the cron, lists only listed, visible accounts, says when each row was last updated, and is read without D1", async () => {
  __clearPublicMemory();
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  const cy = await makeAccount(env, { email: "cy@example.test", name: "Cyd", fill: 17 });
  await report(env, ada, { turns: 10, outputTokens: 500 });
  await report(env, bo, { turns: 20, outputTokens: 100 });
  await report(env, cy, { turns: 99, outputTokens: 999 });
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
  const now = Math.floor(Date.now() / 1000);
  assert.ok(board.data.boards.turns.every((row) => Math.abs(row.at - now) <= 5), "and says when its player last reported");
});

test("a public profile shows stats and every unlocked achievement, sent with the day's report; hidden and unlisted ones are not public", async () => {
  __clearPublicMemory();
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const sent = await report(env, ada, {
    turns: 3,
    outputTokens: 30,
    achievements: {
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
  // The file is the cron's to write: there is none until it has.
  assert.equal((await call(env, "GET", `/v1/profiles/${ada.id}`)).status, 404);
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
  // A later report without achievements keeps the ones it has.
  dayPasses(env, ada);
  await report(env, ada, { turns: 1 });
  await writeStaleProfiles(env);
  __clearPublicMemory();
  const later = await call(env, "GET", `/v1/profiles/${ada.id}?v=3`);
  assert.equal(later.data.stats.turns, 4);
  assert.equal(later.data.achievements.unlocked.length, 2);
  await call(env, "PATCH", "/v1/account", { token: ada.token, body: { listed: false } });
  __clearPublicMemory();
  assert.equal((await call(env, "GET", `/v1/profiles/${ada.id}?v=9`)).status, 404);
});

test("a profile's file is written by the cron, at most once for a day's report", async () => {
  __clearPublicMemory();
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await report(env, ada, { turns: 3 });
  for (let index = 0; index < 5; index += 1) await report(env, ada, { turns: 3, batch: `again-${index}` });
  const r2 = env.BLOBS.ops.a;
  await runScheduled(env);
  await runScheduled(env, { at: Date.now() + 300_000, light: true });
  await runScheduled(env, { at: Date.now() + 3_600_000 });
  const profiles = [...env.BLOBS.objects.keys()].filter((key) => key.startsWith("public/profiles/"));
  assert.equal(profiles.length, 1);
  // One profile and the leaderboard twice: nothing else was written.
  assert.equal(env.BLOBS.ops.a - r2, 3);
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
  // The cron's count is not a report: the account's own report is still taken that day.
  assert.equal((await report(env, ada, { turns: 4 })).data.kept.turns, 4);
});

test("M12: a profile is cached under its id; ?v= reads R2 again only past the cached copy's version", async () => {
  __clearPublicMemory();
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await report(env, ada, { turns: 3 });
  await writeStaleProfiles(env);
  const first = await call(env, "GET", `/v1/profiles/${ada.id}?v=1`);
  assert.equal(first.status, 200);
  const version = first.data.version;
  const reads = env.BLOBS.ops.b;
  for (const v of [0, 1, version, 12345678 % (version + 1)]) assert.equal((await call(env, "GET", `/v1/profiles/${ada.id}?v=${v}`)).status, 200);
  assert.equal(env.BLOBS.ops.b, reads, "no R2 read for a version the cached copy has");
  // A newer profile (its links carry the new version) is read once, then cached.
  dayPasses(env, ada);
  await report(env, ada, { turns: 1 });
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
