/*! Open Historia — sync by a button: packs, devices that drifted apart, a sync cut short, and what is not synced yet: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/enginePacks.test.js
//
// Sync runs when the player presses the button, so two things changed under
// the engine. A sync's chunks go up as ONE object (a pack) with its commit,
// where each chunk used to be an object; and devices go longer between syncs,
// so a device that is behind must never push over newer work.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { runScheduled } from "../../../cloud/src/index.js";
import { makeDevice, setup } from "./syncHarness.js";

const bigWorld = (seed = 1) => ({
  polities: Array.from({ length: 6000 }, (_, index) => ({ name: `Polity ${index}`, treasury: (index * 7919 + seed) % 100_000, note: `Founded in year ${1000 + index}` })),
});
const paths = (log) => log.map((entry) => entry.path.split("?")[0]);
const packKeys = (env) => [...env.BLOBS.objects.keys()].filter((key) => key.includes("/p/"));
const storedBytes = (env) => packKeys(env).reduce((sum, key) => sum + env.BLOBS.objects.get(key).bytes.length, 0);
const turns = (device) => [...device.games.values()].map((entry) => `${entry.name}:${entry.world.turn}`).sort();

// Two looks of the cron a day apart, with everything uploaded long ago.
const collect = async (env) => {
  env.BLOBS.ageAll("u/", 3 * 86_400);
  const at = Date.now() + 7 * 3600_000;
  await env.DB.prepare("UPDATE sync_users SET gc_at = 0").run();
  await runScheduled(env, { at });
  await env.DB.prepare("UPDATE sync_users SET gc_at = 0").run();
  await runScheduled(env, { at: at + 86_400_000 + 60_000 });
};

test("the packed format: a sync is one object and two requests, and comes back whole on another device", async () => {
  const { env, engineFor, log } = await setup();
  const a = makeDevice("Desktop");
  a.save("habsburg", "Habsburg Ascendant", bigWorld());
  a.save("ottoman", "Sublime Porte", { turn: 3, polities: [] });
  a.settings.value = { ui: { theme: "parchment" } };
  const classA = env.BLOBS.ops.a;
  const first = await engineFor(a).run();
  assert.equal(first.pushed, 3);
  assert.deepEqual(paths(log), ["/v1/sync/index", "/v1/sync/commit"]);
  assert.equal(packKeys(env).length, 1, "three items, dozens of chunks, one object");
  assert.equal(env.BLOBS.ops.a - classA, 1, "one write to storage");
  // Every row says where its chunks are.
  const rows = (await env.DB.prepare("SELECT chunks, packs, places FROM sync_items").all()).results;
  for (const row of rows) {
    const { at, counts } = JSON.parse(row.places);
    assert.equal(JSON.parse(row.packs).length, 1);
    assert.equal(at.length, JSON.parse(row.chunks).length);
    assert.ok(counts[0] >= JSON.parse(row.chunks).length);
  }
  log.length = 0;
  const b = makeDevice("Phone");
  const second = await engineFor(b).run();
  assert.equal(second.applied, 3);
  assert.deepEqual(b.games.get("habsburg-ascendant").world, bigWorld());
  assert.deepEqual(b.games.get("sublime-porte").world, { turn: 3, polities: [] });
  assert.deepEqual(b.settings.value, { ui: { theme: "parchment" } });
  assert.deepEqual(paths(log), ["/v1/sync/index", "/v1/sync/packs/get"], "received in two requests");
  // An edit goes up as one small pack, and comes down as that pack alone.
  log.length = 0;
  const changed = bigWorld();
  changed.polities[4321].treasury = 1;
  a.save("habsburg", "Habsburg Ascendant", changed);
  await engineFor(a).run();
  assert.equal(packKeys(env).length, 2);
  const whole = env.BLOBS.objects.get(packKeys(env).sort((x, y) => env.BLOBS.objects.get(y).bytes.length - env.BLOBS.objects.get(x).bytes.length)[0]).bytes.length;
  // (Where a save is cut depends on the account's random key: usually a tenth of the whole, now and then a quarter.)
  assert.ok(log.at(-1).pack < whole / 2, `the edit's pack is ${log.at(-1).pack} of ${whole} bytes`);
  log.length = 0;
  await engineFor(b).run();
  assert.deepEqual(b.games.get("habsburg-ascendant").world, changed);
  assert.equal(log.find((entry) => entry.path === "/v1/sync/packs/get").body.ids.length, 1);
});

test("packs stay worth their space: however often a game changes, the account holds about what its items take", async () => {
  const { env, engineFor } = await setup();
  const a = makeDevice("Desktop");
  let world = bigWorld();
  a.save("habsburg", "Habsburg Ascendant", world);
  a.save("ottoman", "Sublime Porte", { turn: 1, notes: randomBytes(20_000).toString("hex") });
  await engineFor(a).run();
  // Twenty syncs, each after a session that changed a different tenth of the
  // world, with the cron collecting in between.
  for (let round = 1; round <= 20; round += 1) {
    world = structuredClone(world);
    for (let index = 0; index < 600; index += 1) world.polities[(round * 577 + index) % 6000].treasury = round * 1000 + index;
    a.save("habsburg", "Habsburg Ascendant", world);
    await engineFor(a).run();
    if (round % 4 === 0) await collect(env);
  }
  await collect(env);
  const held = storedBytes(env);
  // What the same library takes in an account that never held anything else.
  const fresh = await setup();
  const b = makeDevice("Desktop");
  b.save("habsburg", "Habsburg Ascendant", world);
  b.save("ottoman", "Sublime Porte", a.games.get("ottoman").world);
  await fresh.engineFor(b).run();
  const needed = storedBytes(fresh.env);
  assert.ok(held <= needed * 2.5, `the account holds ${held} bytes for a library of ${needed}`);
  // And the count the quota is held against is what R2 holds.
  assert.equal(await env.DB.prepare("SELECT used_bytes FROM sync_users").first("used_bytes"), held);
  // Nothing was lost on the way.
  const c = makeDevice("Laptop");
  await engineFor(c).run();
  assert.deepEqual(c.games.get("habsburg-ascendant").world, world);
  assert.deepEqual(c.games.get("sublime-porte").world, a.games.get("ottoman").world);
});

test("a sync cut short goes on where it stopped: what went up is not sent again", async () => {
  const a = makeDevice("Desktop");
  a.save("rome", "Rome", { turn: 1, notes: randomBytes(150_000).toString("hex") });
  // The connection drops as the commit is sent: the packs before it are up.
  const world = await setupWith(a, { packBytes: 100_000 });
  await assert.rejects(world.run(), /connection dropped/);
  const sentFirst = world.log.filter((entry) => entry.path.startsWith("/v1/sync/pack/")).map((entry) => entry.path.split("/").pop());
  assert.ok(sentFirst.length >= 2, `${sentFirst.length} packs went up before the commit`);
  world.log.onCommit = null;
  world.log.length = 0;
  const outcome = await world.run();
  assert.equal(outcome.pushed, 2);
  assert.equal(world.log.filter((entry) => entry.path.startsWith("/v1/sync/pack/")).length, 0, "no pack is uploaded again");
  const commit = world.log.find((entry) => entry.path === "/v1/sync/commit");
  const game = commit.body.items.find((item) => item.packs.length > 1);
  for (const id of sentFirst) assert.ok(game.packs.includes(id), "the commit points at the packs that were already up");
  assert.ok(commit.pack < 150_000, `only the rest went up with the commit (${commit.pack} bytes)`);
  const b = makeDevice("Phone");
  await world.engineFor(b).run();
  assert.deepEqual(b.games.get("rome").world, a.games.get("rome").world);
});

// One device's engine with small packs, on an account of its own.
const setupWith = async (device, limits) => {
  const world = await setup();
  const { createSyncEngine } = await import("./engine.js");
  const { cloudSyncRemote } = await import("./remote.js");
  const { requester } = await import("./syncHarness.js");
  world.log.onCommit = () => {
    throw new TypeError("the connection dropped");
  };
  const run = () => createSyncEngine({
    sources: device.sources,
    remote: cloudSyncRemote(requester(world.env, world.account.token, world.log)),
    keys: world.keys,
    device: device.name,
    storage: device.storage,
    stateKey: "state",
    limits,
  }).run();
  return { ...world, run };
};

test("a device that is behind, with nothing of its own changed, only receives", async () => {
  const { engineFor, log } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  a.save("rome", "Rome", { turn: 1 });
  await engineFor(a).run();
  await engineFor(b).run();
  // Days of play on the desktop; the phone was never opened.
  for (let turn = 2; turn <= 6; turn += 1) {
    a.save("rome", "Rome", { turn });
    await engineFor(a).run();
  }
  log.length = 0;
  const outcome = await engineFor(b).run();
  assert.equal(outcome.applied, 1);
  assert.equal(outcome.pushed, 0);
  assert.ok(!paths(log).includes("/v1/sync/commit"), "nothing was sent");
  assert.deepEqual(turns(b), ["Rome:6"]);
  assert.deepEqual(turns(a), ["Rome:6"]);
});

test("a device that is behind never pushes over newer work: with the game open it waits, and then both copies are kept", async () => {
  const { env, engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  a.save("rome", "Rome", { turn: 1 });
  await engineFor(a).run();
  await engineFor(b).run();
  // The desktop played on and synced. The phone, which never saw that,
  // played its own turns and has the game loaded behind the menu.
  a.save("rome", "Rome", { turn: 9, by: "desktop" });
  await engineFor(a).run();
  b.save("rome", "Rome", { turn: 5, by: "phone" });
  b.openGame = "rome";
  const held = await engineFor(b).run();
  assert.equal(held.pushed, 0, "the phone's older line of play is not pushed over the desktop's");
  assert.equal(held.waiting, 1);
  assert.ok(held.notes.some((note) => note.heldBack && note.kind === "game" && note.name === "Rome"));
  assert.deepEqual(b.games.get("rome").world, { turn: 5, by: "phone" }, "and nothing was written under the loaded game");
  // The account still holds the desktop's game, whole.
  const c = makeDevice("Laptop");
  await engineFor(c).run();
  assert.deepEqual(turns(c), ["Rome:9"]);
  const rows = await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_items WHERE deleted = 0").first("n");
  assert.equal(rows, 2, "the game and the settings: no second game yet");
  // Pressed again with the game still open: the same, as often as it is pressed.
  const again = await engineFor(b).run();
  assert.equal(again.pushed, 0);
  assert.equal(again.waiting, 1);
  // The phone leaves the game: now both lines of play are kept, on every device.
  b.openGame = "";
  const settled = await engineFor(b).run();
  assert.equal(settled.waiting, 0);
  const copied = settled.notes.find((note) => note.conflict);
  assert.equal(copied.copy, "Rome (from Desktop)");
  assert.deepEqual(turns(b), ["Rome (from Desktop):9", "Rome:5"]);
  await engineFor(a).run();
  assert.deepEqual(turns(a), ["Rome (from Desktop):9", "Rome:5"]);
});

test("a deletion on a device that is behind does not take a game another device went on playing", async () => {
  const { engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  a.save("rome", "Rome", { turn: 1 });
  await engineFor(a).run();
  await engineFor(b).run();
  a.save("rome", "Rome", { turn: 9 });
  await engineFor(a).run();
  // Deleted on the phone, which had not seen the desktop's turns.
  b.games.delete("rome");
  await engineFor(b).run();
  await engineFor(a).run();
  assert.deepEqual(turns(a), ["Rome:9"], "the change wins over a deletion made without seeing it");
  assert.deepEqual(turns(b), ["Rome:9"]);
});

test("what is not synced yet is told from the device alone, without a request", async () => {
  const { engineFor, log } = await setup();
  const a = makeDevice("Desktop");
  a.save("rome", "Rome", { turn: 1 });
  a.save("carthage", "Carthage", { turn: 1 });
  const before = await engineFor(a).localChanges();
  assert.deepEqual(before, { total: 3, kinds: { game: 2, settings: 1 }, first: true });
  assert.equal(log.length, 0, "nothing was asked of the server");
  await engineFor(a).run();
  log.length = 0;
  assert.deepEqual(await engineFor(a).localChanges(), { total: 0, kinds: {}, first: false });
  a.save("rome", "Rome", { turn: 2 });
  a.games.delete("carthage");
  a.settings.value = { ui: { theme: "light" } };
  assert.deepEqual(await engineFor(a).localChanges(), { total: 3, kinds: { game: 2, settings: 1 }, first: false });
  assert.equal(log.length, 0);
  await engineFor(a).run();
  assert.equal((await engineFor(a).localChanges()).total, 0);
});
