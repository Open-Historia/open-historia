/*! Open Historia — sync between two devices through the real cloud Worker: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/engine.test.js
//
// Two devices (two in-memory libraries, each with its own sync state) and one
// account on the cloud Worker's own handler (D1 as SQLite, R2 in memory):
// what one device saves arrives on the other; a skip re-uploads only the
// chunks it changed; a conflict keeps both copies; a deletion travels; the
// open game is never written under; the quota stops an upload with its
// numbers; and nothing readable ever reaches the server.

import assert from "node:assert/strict";
import { randomBytes as nodeRandomBytes } from "node:crypto";
import { test } from "node:test";
import { QuotaError } from "./engine.js";
import { makeDevice, setup } from "./syncHarness.js";

// A world big enough to be cut into many chunks.
const bigWorld = (seed = 1) => ({
  polities: Array.from({ length: 20000 }, (_, index) => ({ name: `Polity ${index}`, treasury: (index * 7919 + seed) % 100_000, note: `Founded in year ${1000 + index}` })),
});

test("what one device saves arrives on the other, settings included", async () => {
  const { engineFor } = await setup();
  const a = makeDevice("Desktop app on Windows");
  const b = makeDevice("Android app");
  a.save("habsburg", "Habsburg Ascendant", bigWorld());
  a.save("ottoman", "Sublime Porte", { polities: [] });
  a.settings.value = { ui: { theme: "parchment" } };
  const first = await engineFor(a).run();
  assert.equal(first.pushed, 3);
  const second = await engineFor(b).run();
  assert.equal(second.applied, 3);
  assert.deepEqual([...b.games.values()].map((entry) => entry.name).sort(), ["Habsburg Ascendant", "Sublime Porte"]);
  assert.deepEqual(b.games.get("habsburg-ascendant").world, bigWorld());
  assert.deepEqual(b.settings.value, { ui: { theme: "parchment" } });
  // Nothing more to do on either side.
  assert.equal((await engineFor(a).run()).pushed, 0);
  assert.equal((await engineFor(b).run()).pushed, 0);
});

test("a change re-uploads only the chunks it touched", async () => {
  const { engineFor, log } = await setup();
  const a = makeDevice("Desktop");
  const world = bigWorld();
  a.save("habsburg", "Habsburg Ascendant", world);
  await engineFor(a).run();
  const firstUpload = log.filter((entry) => entry.path === "/v1/sync/chunks").reduce((sum, entry) => sum + entry.bytes, 0);
  log.length = 0;
  const changed = structuredClone(world);
  changed.polities[1234].treasury = 999_999;
  a.save("habsburg", "Habsburg Ascendant", changed);
  await engineFor(a).run();
  const secondUpload = log.filter((entry) => entry.path === "/v1/sync/chunks").reduce((sum, entry) => sum + entry.bytes, 0);
  assert.ok(firstUpload > 0);
  assert.ok(secondUpload > 0 && secondUpload < firstUpload / 5, `a one-number change uploaded ${secondUpload} of ${firstUpload} bytes`);
  // Each sync is a handful of requests, whatever it carries.
  assert.ok(log.length <= 4, `${log.length} requests`);
});

test("both devices changed the same game: both copies are kept", async () => {
  const { engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  a.save("habsburg", "Habsburg Ascendant", { year: 1900 });
  await engineFor(a).run();
  await engineFor(b).run();
  a.save("habsburg", "Habsburg Ascendant", { year: 1914 });
  b.save("habsburg-ascendant", "Habsburg Ascendant", { year: 1866 });
  await engineFor(a).run();
  const onB = await engineFor(b).run();
  assert.ok(onB.notes.some((note) => note.conflict));
  const bNames = [...b.games.values()].map((entry) => `${entry.name}=${entry.world.year}`).sort();
  assert.deepEqual(bNames, ["Habsburg Ascendant (from Desktop)=1914", "Habsburg Ascendant=1866"]);
  await engineFor(a).run();
  const aNames = [...a.games.values()].map((entry) => `${entry.name}=${entry.world.year}`).sort();
  assert.deepEqual(aNames, bNames, "and the other device ends with the same two");
});

test("a deletion travels; a store that suddenly lists nothing deletes nothing", async () => {
  const { engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  for (const name of ["One", "Two", "Three", "Four"]) a.save(name.toLowerCase(), name, { name });
  await engineFor(a).run();
  await engineFor(b).run();
  a.games.delete("two");
  await engineFor(a).run();
  await engineFor(b).run();
  assert.deepEqual([...b.games.values()].map((entry) => entry.name).sort(), ["Four", "One", "Three"]);
  // A read that comes back empty is not three deletions.
  const saved = new Map(a.games);
  a.games.clear();
  const held = await engineFor(a).run();
  assert.ok(held.notes.some((note) => note.deletionsHeld === 3));
  for (const [id, entry] of saved) a.games.set(id, entry);
  await engineFor(b).run();
  assert.equal(b.games.size, 3);
});

test("the game being played is not written under; it is applied once it is closed", async () => {
  const { engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  a.save("rome", "Rome", { turn: 1 });
  await engineFor(a).run();
  await engineFor(b).run();
  a.save("rome", "Rome", { turn: 2 });
  await engineFor(a).run();
  b.openGame = "rome";
  const waiting = await engineFor(b).run();
  assert.equal(waiting.waiting, 1);
  assert.equal(b.games.get("rome").world.turn, 1);
  b.openGame = "";
  await engineFor(b).run();
  assert.equal(b.games.get("rome").world.turn, 2);
});

test("settings changed on both: the first to reach the server wins, the other is kept as a backup", async () => {
  const { engineFor } = await setup();
  const a = makeDevice("Desktop");
  const b = makeDevice("Phone");
  await engineFor(a).run();
  await engineFor(b).run();
  a.settings.value = { ui: { theme: "a" } };
  b.settings.value = { ui: { theme: "b" } };
  await engineFor(a).run();
  const outcome = await engineFor(b).run();
  assert.deepEqual(b.settings.value, { ui: { theme: "a" } });
  assert.ok(outcome.notes.some((note) => note.replaced));
  const backups = JSON.parse(b.storage.getItem("oh:sync:replaced:v1"));
  assert.deepEqual(backups[0].value, { ui: { theme: "b" } });
});

test("the quota stops an upload and says how much is used", async () => {
  const { engineFor } = await setup({ OH_SYNC_QUOTA_MB: "1" });
  const a = makeDevice("Desktop");
  a.save("huge", "Huge", { blob: Buffer.from(nodeRandomBytes(1_600_000)).toString("base64") });
  await assert.rejects(engineFor(a).run(), (error) => error instanceof QuotaError && error.quota === 1024 * 1024 && error.used >= 0);
});

test("the server holds nothing readable: no names, no content, only sealed bytes", async () => {
  const { env, engineFor } = await setup();
  const a = makeDevice("Desktop");
  a.save("habsburg", "Habsburg Ascendant", { secretPlan: "Annex Bavaria by Christmas", polities: bigWorld().polities.slice(0, 50) });
  a.settings.value = { ui: { theme: "parchment" }, apiKey: "sk-live-1234567890" };
  await engineFor(a).run();
  const needles = ["Habsburg", "Bavaria", "parchment", "sk-live", "Polity 7", "Desktop"];
  for (const [key, object] of env.BLOBS.objects) {
    if (!key.startsWith("u/")) continue;
    const text = Buffer.from(object.bytes).toString("latin1");
    for (const needle of needles) assert.ok(!text.includes(needle), `${needle} in ${key}`);
  }
  const rows = (await env.DB.prepare("SELECT * FROM sync_items").all()).results;
  for (const row of rows) for (const needle of needles.slice(0, 5)) assert.ok(!JSON.stringify(row).includes(needle));
});
