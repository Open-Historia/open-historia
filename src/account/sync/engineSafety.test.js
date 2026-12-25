/*! Open Historia — sync never loses or repeats anything when part of it fails: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/engineSafety.test.js
// review-2026-12-03/accounts-cloud.md I1 (the device's half) and M6, and
// accounts-client.md I1, I3 and M1: a revived item after the cron collected
// its chunks, a run that fails partway, a row that cannot be read, a store
// that cannot be listed, and the game being played.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runScheduled } from "../../../cloud/src/index.js";
import { makeDevice, setup } from "./syncHarness.js";

const names = (device) => [...device.games.values()].map((entry) => entry.name).sort();

test("cloud I1: a game revived after the cron collected its chunks reaches every other device whole", async () => {
  const { env, engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  a.save("g1", "Rome", { turn: 1, notes: "x".repeat(5000) });
  await engineFor(a).run();
  await engineFor(b).run();
  // Deleted on the phone; the desktop was away.
  b.games.delete("rome");
  await engineFor(b).run();
  // The chunks were uploaded days ago; two looks of the cron a day apart collect them.
  env.BLOBS.ageAll("u/", 3 * 86_400);
  const now = Date.now();
  const packs = () => [...env.BLOBS.objects.keys()].filter((key) => key.includes("/p/")).length;
  const before = packs();
  await runScheduled(env, { at: now });
  await runScheduled(env, { at: now + 86_400_000 + 60_000 });
  const live = await env.DB.prepare("SELECT COUNT(DISTINCT j.value) AS n FROM sync_items i, json_each(i.packs) j WHERE i.deleted = 0").first("n");
  assert.equal(live, 1, "the settings were moved to a pack of their own when the game they shared one with went");
  assert.equal(packs(), live, "only the live settings' pack is left");
  assert.ok(before > live);
  // The desktop changed the game meanwhile: it comes back, every chunk with it.
  a.save("g1", "Rome", { turn: 2, notes: "x".repeat(5000) });
  await engineFor(a).run();
  const c = makeDevice("Laptop");
  await engineFor(c).run();
  assert.deepEqual(names(c), ["Rome"]);
  assert.equal(c.games.get("rome").world.turn, 2);
  await engineFor(b).run();
  assert.equal(b.games.get("rome")?.world.turn, 2);
});

test("cloud I1: a commit told chunks are missing uploads them and commits again", async () => {
  const { env, engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  const world = { turn: 7, notes: "y".repeat(6000) };
  a.save("g1", "Rome", world);
  await engineFor(a).run();
  await engineFor(b).run();
  b.games.delete("rome");
  await engineFor(b).run();
  env.BLOBS.ageAll("u/", 3 * 86_400);
  const now = Date.now();
  await runScheduled(env, { at: now });
  await runScheduled(env, { at: now + 86_400_000 + 60_000 });
  // The desktop still has Rome loaded (its deletion waits), so it still
  // believes the account holds Rome's chunks; a copy of it reuses them.
  a.openGame = "g1";
  a.save("g2", "Rome copy", world);
  const outcome = await engineFor(a).run();
  assert.equal(outcome.waiting, 1);
  const c = makeDevice("Laptop");
  await engineFor(c).run();
  assert.deepEqual(c.games.get("rome-copy")?.world, world);
});

test("client I1: a run that fails partway never creates the same games twice", async () => {
  const { engineFor, log } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  a.save("one", "First", { n: 1 });
  a.save("two", "Second", { n: 2 });
  a.settings.value = { ui: { theme: "parchment" } };
  await engineFor(a).run();
  // B's settings cannot be written once (a local failure), and its first
  // commit is cut off by the network after both games were made here.
  const settings = b.sources.find((source) => source.kind === "settings");
  const replace = settings.replace;
  settings.replace = async () => {
    settings.replace = replace;
    throw new Error("the settings could not be written");
  };
  b.save("three", "Third", { n: 3 });
  const engine = engineFor(b);
  let cut = false;
  log.onCommit = () => {
    if (cut) return;
    cut = true;
    throw new Error("the connection dropped");
  };
  await assert.rejects(engine.run(), /connection dropped/);
  assert.deepEqual(names(b), ["First", "Second", "Third"]);
  await engineFor(b).run();
  assert.deepEqual(names(b), ["First", "Second", "Third"], "the games are not made again");
  assert.deepEqual(b.settings.value, { ui: { theme: "parchment" } }, "the setting that failed to write is tried again");
  // And nothing was pushed twice as new items.
  const c = makeDevice("Laptop");
  await engineFor(c).run();
  assert.deepEqual(names(c), ["First", "Second", "Third"]);
});

test("cloud M6: a row this device cannot read is set aside; everything else syncs, and later rows still come", async () => {
  const { env, account, engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  a.save("one", "First", { n: 1 });
  a.save("two", "Second", { n: 2 });
  await engineFor(a).run();
  // One row's sealed description is damaged on the server.
  const row = await env.DB.prepare("SELECT item_id FROM sync_items WHERE account_id = ? ORDER BY rev LIMIT 1").bind(account.id).first();
  await env.DB.prepare("UPDATE sync_items SET meta = 'AAAA' WHERE item_id = ?").bind(row.item_id).run();
  const outcome = await engineFor(b).run();
  assert.equal(b.games.size, 1);
  assert.ok(outcome.notes.some((note) => note.unreadable === 1), JSON.stringify(outcome.notes));
  // A later change still arrives: the run moved past the bad row.
  a.save("three", "Third", { n: 3 });
  await engineFor(a).run();
  await engineFor(b).run();
  assert.equal(b.games.size, 2);
});

test("cloud I4: a kind whose store cannot be listed is left out of the run, never read as empty", async () => {
  const { engineFor } = await setup();
  const a = makeDevice("Desktop");
  for (const name of ["One", "Two"]) a.save(name.toLowerCase(), name, { name });
  await engineFor(a).run();
  const game = a.sources.find((source) => source.kind === "game");
  const list = game.list;
  game.list = async () => {
    throw new Error("the library could not be read");
  };
  const outcome = await engineFor(a).run();
  assert.ok(outcome.notes.some((note) => note.unavailable === "game"));
  game.list = list;
  const c = makeDevice("Laptop");
  await engineFor(c).run();
  assert.deepEqual(names(c), ["One", "Two"], "nothing was deleted");
});

test("client M1/I3: the game being played is not read; the game loaded behind the menu is pushed but not written under", async () => {
  const { engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  a.save("rome", "Rome", { turn: 1 });
  a.playing = "rome";
  const first = await engineFor(a).run();
  assert.equal(first.pushed, 1, "only the settings: the game in play, never synced yet, is not read");
  // Back on the menu over the game: it can be read, so it goes up.
  a.playing = "";
  a.openGame = "rome";
  await engineFor(a).run();
  await engineFor(b).run();
  assert.equal(b.games.get("rome")?.world.turn, 1);
  b.save("rome", "Rome", { turn: 5 });
  await engineFor(b).run();
  const waiting = await engineFor(a).run();
  assert.equal(waiting.waiting, 1, "the loaded game is not written under");
  assert.equal(a.games.get("rome").world.turn, 1);
  a.openGame = "";
  await engineFor(a).run();
  assert.equal(a.games.get("rome").world.turn, 5);
});
