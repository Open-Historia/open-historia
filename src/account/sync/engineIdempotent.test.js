/*! Open Historia — a commit sent again never makes a second copy; a first sync goes up in bounded steps: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/engineIdempotent.test.js
// review-2026-12-07/accounts.md I4 (a commit the server applied whose answer
// was lost), the device's half of I2 and M4 (commits small enough for one
// request, a first sync that survives the day's limit), M5 (a run that only
// receives) and their part of M7.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createSyncEngine } from "./engine.js";
import { cloudSyncRemote } from "./remote.js";
import { makeDevice, requester, setup } from "./syncHarness.js";

const names = (device) => [...device.games.values()].map((entry) => entry.name).sort();
const turns = (device) => [...device.games.values()].map((entry) => `${entry.name}:${entry.world.turn}`).sort();

// A device whose connection can drop AFTER the server handled a commit: the
// commit is applied, and its answer never arrives.
const lossyDevice = async (name = "Desktop", overrides = {}) => {
  const world = await setup(overrides);
  const device = makeDevice(name);
  const net = { dropCommitAnswer: 0, commits: [] };
  const base = requester(world.env, world.account.token, world.log);
  const request = async (path, options) => {
    const answer = await base(path, options);
    if (path === "/v1/sync/commit") {
      net.commits.push(world.log.at(-1).body.items);
      if (net.dropCommitAnswer > 0) {
        net.dropCommitAnswer -= 1;
        throw new TypeError("the network dropped the answer");
      }
    }
    return answer;
  };
  const engine = (limits) => createSyncEngine({ sources: device.sources, remote: cloudSyncRemote(request), keys: world.keys, device: name, storage: device.storage, stateKey: "state", limits });
  return { ...world, device, net, engine };
};
const rowsOf = (env) => env.DB.sqlite.prepare("SELECT item_id, deleted FROM sync_items").all();

test("I4: a NEW game whose commit was applied but never answered is not made twice", async () => {
  const { env, engineFor, device, net, engine } = await lossyDevice();
  device.save("g1", "Rome", { turn: 1 });
  net.dropCommitAnswer = 1;
  await assert.rejects(engine().run(), /dropped the answer/);
  await engine().run();
  await engine().run();
  assert.deepEqual(names(device), ["Rome"]);
  assert.equal(rowsOf(env).length, 2, "one row for the game, one for the settings");
  const other = makeDevice("Phone");
  await engineFor(other).run();
  assert.deepEqual(names(other), ["Rome"]);
});

test("I4: an EDITED game whose commit was applied but never answered does not come back as a copy of itself", async () => {
  const { engineFor, device, net, engine } = await lossyDevice();
  device.save("g1", "Rome", { turn: 1 });
  await engine().run();
  device.save("g1", "Rome", { turn: 2 });
  net.dropCommitAnswer = 1;
  await assert.rejects(engine().run(), /dropped the answer/);
  const outcome = await engine().run();
  assert.deepEqual(turns(device), ["Rome:2"]);
  assert.ok(!outcome.notes.some((note) => note.conflict), "its own change is not a conflict");
  // Changed again afterwards: it goes up as an ordinary edit.
  device.save("g1", "Rome", { turn: 3 });
  await engine().run();
  const other = makeDevice("Phone");
  await engineFor(other).run();
  assert.deepEqual(turns(other), ["Rome:3"]);
});

test("I4: a deletion whose commit was applied but never answered stays a deletion", async () => {
  const { env, engineFor, device, net, engine } = await lossyDevice();
  device.save("g1", "Rome", { turn: 1 });
  device.save("g2", "Carthage", { turn: 1 });
  await engine().run();
  device.games.delete("g1");
  net.dropCommitAnswer = 1;
  await assert.rejects(engine().run(), /dropped the answer/);
  await engine().run();
  assert.deepEqual(names(device), ["Carthage"]);
  assert.equal(rowsOf(env).filter((row) => row.deleted).length, 1);
  const other = makeDevice("Phone");
  await engineFor(other).run();
  assert.deepEqual(names(other), ["Carthage"]);
});

test("I4: the same holds when the device also lost its note of what it sent, and when nothing reached the server at all", async () => {
  const { env, world, device, net, engine, log } = await lossyDevice();
  void world;
  device.save("g1", "Rome", { turn: 1 });
  net.dropCommitAnswer = 1;
  await assert.rejects(engine().run(), /dropped the answer/);
  // The note of what was sent is gone (storage was full when it was written);
  // the item's key, chosen once, is still there.
  const state = JSON.parse(device.storage.getItem("state"));
  assert.ok(Object.keys(state.keys ?? {}).length > 0, "a new item's key is kept until it is committed");
  device.storage.setItem("state", JSON.stringify({ ...state, sent: {} }));
  await engine().run();
  await engine().run();
  assert.deepEqual(names(device), ["Rome"]);
  assert.equal(rowsOf(env).length, 2);
  assert.deepEqual(JSON.parse(device.storage.getItem("state")).keys, {}, "and forgotten once it is");
  // A commit that never reached the server (round one's case) is simply sent again.
  device.save("g2", "Carthage", { turn: 1 });
  log.onCommit = () => {
    log.onCommit = null;
    throw new Error("the connection dropped");
  };
  await assert.rejects(engine().run(), /connection dropped/);
  await engine().run();
  assert.deepEqual(names(device), ["Carthage", "Rome"]);
  assert.equal(rowsOf(env).length, 3);
});

test("I4: an item deleted on the server so long ago that its row is gone is pushed again as a new one, not left stuck", async () => {
  const { env, engineFor, device, engine } = await lossyDevice();
  device.save("g1", "Rome", { turn: 1 });
  await engine().run();
  // Deleted elsewhere, and the cron has since removed the row.
  env.DB.sqlite.prepare("DELETE FROM sync_items WHERE item_id IN (SELECT item_id FROM sync_items ORDER BY rev ASC LIMIT 1)").run();
  device.save("g1", "Rome", { turn: 2 });
  await engine().run();
  await engine().run();
  const other = makeDevice("Phone");
  await engineFor(other).run();
  assert.deepEqual(turns(other), ["Rome:2"]);
});

test("I2/M4: a first sync of a large library goes up in several commits, each small enough for one request", async () => {
  const world = await lossyDevice();
  const { device, net, engine, engineFor } = world;
  // Text that does not repeat, so each game is a few dozen chunks.
  for (let index = 0; index < 12; index += 1) device.save(`g${index}`, `Game ${index}`, { turn: index, notes: randomBytes(150_000).toString("hex") });
  const outcome = await engine({ commitItems: 4, packBytes: 400_000 }).run();
  assert.equal(outcome.pushed, 13);
  assert.ok(net.commits.length >= 3, `${net.commits.length} commits`);
  for (const items of net.commits) {
    assert.ok(items.length <= 4, `a commit of ${items.length} items`);
    assert.ok(JSON.stringify({ items }).length <= 512 * 1024);
  }
  // And in several packs, each a bounded request.
  const packs = world.log.filter((entry) => entry.pack > 0);
  assert.ok(packs.length >= 6, `${packs.length} packs`);
  for (const entry of packs) assert.ok(entry.pack <= 700_000, `a pack of ${entry.pack} bytes`);
  const other = makeDevice("Phone");
  await engineFor(other).run();
  assert.equal(other.games.size, 12);
});

test("I2: a first sync stopped by the day's limit keeps what it committed, and goes on from there", async () => {
  const { env, device, engine, log } = await lossyDevice("Desktop", { OH_SYNC_PUTS_PER_DAY: "8" });
  for (let index = 0; index < 8; index += 1) device.save(`g${index}`, `Game ${index}`, { turn: index, notes: randomBytes(150_000).toString("hex") });
  const limits = { commitItems: 1, packBytes: 100_000 };
  await assert.rejects(engine(limits).run(), (error) => error.code === "sync-daily-limit" && error.extra.retryAt > Date.now() / 1000);
  const committed = rowsOf(env).length;
  assert.ok(committed >= 2, `${committed} items were committed before the limit`);
  const stored = new Set([...env.BLOBS.objects.keys()].map((key) => key.split("/").pop()));
  // The next day: what is already there is not uploaded again, the packs
  // that went up before their commit among it.
  log.length = 0;
  let days = 0;
  for (let done = false; !done; days += 1) {
    assert.ok(days < 8, "the library goes up within a week of such days");
    env.DB.sqlite.prepare("UPDATE sync_users SET put_day = '2000-01-01'").run();
    env.DB.sqlite.prepare("DELETE FROM cloud_spend").run();
    done = await engine(limits).run().then(() => true, (error) => {
      assert.equal(error.code, "sync-daily-limit");
      return false;
    });
  }
  assert.equal(rowsOf(env).length, 9, "the rest went up: eight games and the settings");
  for (const entry of log.filter((sent) => sent.path.startsWith("/v1/sync/pack/"))) {
    assert.ok(!stored.has(entry.path.split("/").pop()), "a pack already stored is not sent again");
  }
  const resent = log.filter((entry) => entry.path === "/v1/sync/commit").flatMap((entry) => entry.body.items).filter((item) => item.baseRev > 0);
  assert.equal(resent.length, 0, "nothing committed the day before is committed again");
});

test("M5: a run that only receives uploads nothing, and says what this device has of its own", async () => {
  const { env, engineFor, device, engine, log } = await lossyDevice("Shared computer");
  const mine = makeDevice("Desktop");
  mine.save("r", "Rome", { turn: 4 });
  await engineFor(mine).run();
  const rows = rowsOf(env).length;
  device.save("s", "Sibling's game", { turn: 9 });
  log.length = 0;
  const outcome = await engine().run({ push: false });
  assert.deepEqual(names(device), ["Rome", "Sibling's game"], "what the account holds arrives");
  assert.equal(rowsOf(env).length, rows, "nothing of this device's went up");
  assert.ok(!log.some((entry) => entry.path.startsWith("/v1/sync/pack/") || entry.path === "/v1/sync/commit"));
  assert.equal(outcome.pushed, 0);
  assert.equal(outcome.own.game, 1, "one game here is not in the account");
  // Once allowed, it goes.
  await engine().run();
  assert.equal(rowsOf(env).length, rows + 1);
  // A device with nothing of its own has nothing to ask about.
  const fresh = makeDevice("New phone");
  const first = await engineFor(fresh).run({ push: false });
  assert.equal(first.own.game ?? 0, 0);
});

test("I4: an edit that comes back without its note is told by its content: the same game is not a conflict", async () => {
  const { device, net, engine } = await lossyDevice();
  device.save("g1", "Rome", { turn: 1 });
  await engine().run();
  device.save("g1", "Rome", { turn: 2 });
  net.dropCommitAnswer = 1;
  await assert.rejects(engine().run(), /dropped the answer/);
  const state = JSON.parse(device.storage.getItem("state"));
  device.storage.setItem("state", JSON.stringify({ ...state, sent: {} }));
  const outcome = await engine().run();
  assert.deepEqual(turns(device), ["Rome:2"]);
  assert.ok(!outcome.notes.some((note) => note.conflict));
});
