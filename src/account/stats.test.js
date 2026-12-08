/*! Open Historia — turns and tokens reach the leaderboard once each: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/stats.test.js
// review-2026-12-03/accounts-cloud.md M2: a batch whose answer was lost is
// sent again under the same id, and the server counts it once.
import assert from "node:assert/strict";
import { test } from "node:test";

const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  clear: () => memory.clear(),
};

const { handleRequest } = await import("../../cloud/src/index.js");
const { cloudFetch, fakeCtx, fakeEnv } = await import("../../cloud/test/fakeCloud.js");
const session = await import("./session.js");
const stats = await import("./stats.js");

// A signed-in device on the real Worker, a clock the test moves, and a list
// of the reports it sent.
const signedInDevice = async ({ email, name }) => {
  memory.clear();
  memory.set(session.CLOUD_URL_KEY, "https://api.example.test");
  const env = fakeEnv();
  const worker = cloudFetch(handleRequest, env, fakeCtx());
  const net = { sent: [], lose: 0, bodies: [] };
  session.__setAccountTestHooks({
    fetch: async (input, init) => {
      const path = String(input).split("/v1/")[1] || "";
      const report = path === "stats" || path === "profile/achievements";
      if (report) {
        net.sent.push(path);
        net.bodies.push(JSON.parse(init.body));
      }
      const response = await worker(input, init);
      if (report && net.lose > 0) {
        net.lose -= 1;
        throw new TypeError("the answer was lost");
      }
      return response;
    },
    lock: (lockName, task) => task(),
  });
  session.__resetAccountForTests();
  await session.signUp({ email, password: "a password", displayName: name });
  const account = session.getAccountState().account.id;
  const state = { clock: Date.now(), achievements: { unlocked: [], progress: [], globalTotal: 40 } };
  stats.__setStatsTestHooks({ now: () => state.clock, achievements: async () => state.achievements });
  const onServer = () => ({ ...env.DB.sqlite.prepare("SELECT turns, output_tokens FROM stats WHERE account_id = ?").get(account) });
  // The server's clock is the real one: a day passes there too.
  const dayPasses = () => {
    state.clock += 24 * 3600_000 + 60_000;
    env.DB.sqlite.prepare("UPDATE stats SET reported_at = reported_at - 86460 WHERE account_id = ?").run(account);
  };
  return { env, net, account, state, onServer, dayPasses };
};
const HOUR = 3600_000;

test("the leaderboard is updated once in 24 hours: turns, the Sync button's time, restarts and midnight in between send nothing, and lose nothing", async () => {
  const { net, state, onServer, dayPasses } = await signedInDevice({ email: "mo@example.test", name: "Moana" });
  // The device's first report (nothing was ever sent).
  stats.countTurn();
  stats.countOutputTokens(500);
  await stats.sendStats();
  assert.deepEqual(net.sent, ["stats"]);
  assert.deepEqual(onServer(), { turns: 1, output_tokens: 500 }, "what was counted by then");
  assert.equal(stats.reportTimes().lastAt, state.clock);
  // A long day of play: sixty turns, the game put away and started again, and
  // midnight UTC in between. Nothing is sent.
  for (let index = 0; index < 60; index += 1) {
    state.clock += 20 * 60_000;
    stats.countTurn();
    stats.countOutputTokens(900);
    if (index % 5 === 0) await stats.sendStats();
  }
  assert.deepEqual(net.sent, ["stats"], "one request in twenty hours of play");
  assert.deepEqual(stats.pendingCounts(), { turns: 60, outputTokens: 54_000 }, "kept on the device meanwhile");
  assert.equal(stats.sendDue(), false);
  // Twenty-four hours after the first: the next trigger takes everything that waited, as one report.
  dayPasses();
  await stats.sendStats();
  assert.deepEqual(net.sent, ["stats", "stats"]);
  assert.deepEqual(onServer(), { turns: 61, output_tokens: 54_500 });
  assert.deepEqual(stats.pendingCounts(), { turns: 0, outputTokens: 0 });
  // With nothing counted and nothing changed, a due day sends nothing.
  dayPasses();
  await stats.sendStats();
  assert.equal(net.sent.length, 2);
  stats.__setStatsTestHooks();
});

test("the achievements ride in the same daily report, only when they changed; none are sent by themselves inside the day", async () => {
  const { net, state, env, account, dayPasses } = await signedInDevice({ email: "ka@example.test", name: "Kai" });
  stats.countTurn();
  await stats.sendStats();
  assert.equal(net.bodies[0].achievements, undefined, "a new account's empty list is not sent");
  // Unlocked an hour later: it waits for tomorrow's report.
  state.clock += HOUR;
  state.achievements = { unlocked: [{ key: "global:first-skip", title: "Time Marches On", description: "Complete your first time skip.", icon: "hourglass", at: "2026-12-07T10:00:00.000Z" }], progress: [], globalTotal: 40 };
  await stats.sendStats();
  assert.deepEqual(net.sent, ["stats"]);
  dayPasses();
  await stats.sendStats();
  assert.deepEqual(net.sent, ["stats", "stats"], "one request, with no counts to send, for the achievement");
  assert.equal(net.bodies[1].achievements.unlocked[0].title, "Time Marches On");
  assert.match(env.DB.sqlite.prepare("SELECT achievements FROM profiles WHERE account_id = ?").get(account).achievements, /Time Marches On/);
  // Unchanged the day after: not sent again.
  dayPasses();
  stats.countTurn();
  await stats.sendStats();
  assert.equal(net.bodies[2].achievements, undefined);
  assert.ok(!net.sent.includes("profile/achievements"), "never a request of their own");
  stats.__setStatsTestHooks();
});

test("M2: a report whose answer was lost is sent again as the same batch, and counted once", async () => {
  const { net, state, onServer, dayPasses } = await signedInDevice({ email: "lu@example.test", name: "Luca" });
  for (let index = 0; index < 4; index += 1) stats.countTurn();
  net.lose = 1;
  await stats.sendStats();
  // Counted on the server, but this device never heard. It does not hammer:
  // the next try waits an hour.
  stats.countTurn();
  state.clock += 10 * 60_000;
  await stats.sendStats();
  assert.equal(net.sent.length, 1);
  state.clock += HOUR;
  await stats.sendStats();
  assert.equal(net.sent.length, 2);
  assert.equal(net.bodies[1].batch, net.bodies[0].batch, "the same batch");
  assert.deepEqual(onServer(), { turns: 4, output_tokens: 0 }, "counted once");
  // The fifth turn goes with the next day's report.
  assert.deepEqual(stats.pendingCounts(), { turns: 1, outputTokens: 0 });
  dayPasses();
  await stats.sendStats();
  assert.deepEqual(onServer(), { turns: 5, output_tokens: 0 });
  stats.__setStatsTestHooks();
});

test("another device of the account reported today: this one is told when, waits for that, and keeps its counts", async () => {
  const { net, state, env, account, onServer } = await signedInDevice({ email: "no@example.test", name: "Noor" });
  // The account's other device reported twenty hours ago (the server knows; this device does not).
  const reported = Math.floor(Date.now() / 1000) - 20 * 3600;
  env.DB.sqlite.prepare("INSERT INTO stats (account_id, turns, updated_at, reported_at) VALUES (?, 7, ?, ?)").run(account, reported, reported);
  for (let index = 0; index < 3; index += 1) stats.countTurn();
  await stats.sendStats();
  assert.equal(net.sent.length, 1, "it tried once");
  assert.deepEqual(onServer(), { turns: 7, output_tokens: 0 }, "and was refused");
  assert.ok(Math.abs(stats.reportTimes().nextAt - (reported + 86_400) * 1000) < 5000, "told when the next is taken");
  // Two hours on (past the hour a failed try waits): still not sent, the cloud said when.
  state.clock += 2 * HOUR;
  stats.countTurn();
  await stats.sendStats();
  assert.equal(net.sent.length, 1);
  assert.deepEqual(stats.pendingCounts(), { turns: 4, outputTokens: 0 });
  // Past that time, everything goes.
  state.clock = (reported + 86_400) * 1000 + 60_000;
  env.DB.sqlite.prepare("UPDATE stats SET reported_at = reported_at - 14460 WHERE account_id = ?").run(account);
  await stats.sendStats();
  assert.deepEqual(onServer(), { turns: 11, output_tokens: 0 });
  stats.__setStatsTestHooks();
});

test("achievements are reported when they changed, and a new account's empty list is not", () => {
  const none = { unlocked: [], progress: [], globalTotal: 40 };
  const one = { unlocked: [{ key: "global:first-skip", title: "Time Marches On", at: "2026-12-07T10:00:00.000Z" }], progress: [], globalTotal: 40 };
  assert.equal(stats.worthPublishing(none, "a1:10:x", ""), false, "nothing unlocked, nothing ever sent: no request");
  assert.equal(stats.worthPublishing(one, "a1:90:y", ""), true, "the first unlock is sent");
  assert.equal(stats.worthPublishing(one, "a1:90:y", "a1:90:y"), false, "the same again is not");
  assert.equal(stats.worthPublishing({ ...one, progress: [{ key: "global:skips", value: 3, target: 10 }] }, "a1:140:z", "a1:90:y"), true);
  assert.equal(stats.worthPublishing(none, "a2:10:x", "a1:90:y"), false, "another account on this device: what was sent was not its own");
});

test("M4: a profile with more achievements than one report may carry sends its newest", async () => {
  const { fitPublicAchievements, PUBLIC_ACHIEVEMENTS_BYTES } = await import("./stats.js");
  const row = (index) => ({ key: `scenario:great-war:a${index}`, title: `Achievement ${index}`, description: "x".repeat(200), icon: "crown", at: `2026-12-01T10:00:${String(index % 60).padStart(2, "0")}.000Z`, scenario: "The Great War" });
  const small = { unlocked: [row(1), row(2)], progress: [], globalTotal: 40 };
  assert.equal(fitPublicAchievements(small), small, "one that fits is sent as it is");
  const large = { unlocked: Array.from({ length: 2000 }, (_, index) => row(index)), progress: [], globalTotal: 40 };
  const fitted = fitPublicAchievements(large);
  assert.ok(new TextEncoder().encode(JSON.stringify(fitted)).length <= PUBLIC_ACHIEVEMENTS_BYTES);
  assert.ok(fitted.unlocked.length > 200, `${fitted.unlocked.length} kept`);
  assert.deepEqual(fitted.unlocked[0], large.unlocked[0], "the newest come first and stay");
  assert.equal(fitted.globalTotal, 40);
});
