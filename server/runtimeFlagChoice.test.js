/*! Open Historia — recoverable campaign appearance choices. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyFlagChoice, currentFlagAndColor, flagChoiceJournal } from "./runtimeFlagChoice.js";
import { actorStamp } from "./runtimeActorTransition.js";

const game = { country: "Portugal", gameDate: "2016-01-03", round: 2 };
const world = { ownerSchema: 4, customRegions: true, regionOwnershipOverrides: { A: "Portugal", B: "Spain" } };
const after = { flag: "https://flagcdn.com/pt.svg", color: [198,20,29] };
const payload = (id, flags, colors) => ({
  expectedGameId: id, expectedFlagActor: actorStamp(game), flagMutation: {
    country: "Spain", before: currentFlagAndColor(flags, colors, "Spain"), after,
  },
});

test("flag adoption checks the actor, active country, picture and previous palette", () => {
  const request = payload("one", {}, {});
  const attempt = (patch, state = world, seat = game) =>
    applyFlagChoice({ ...request, ...patch }, "one", seat, state, { Portugal: after.flag }, { Portugal: [2,3,4] });
  const result = attempt({});
  assert.deepEqual(result.colors, { Portugal: [2,3,4], Spain: after.color });
  assert.equal(result.flags.Portugal, after.flag);
  assert.throws(() => attempt({ expectedGameId: "other" }));
  assert.throws(() => attempt({}, world, { ...game, round: 3 }));
  assert.throws(() => attempt({}, world, { ...game, humanCountries: ["Portugal","Spain"] }));
  assert.throws(() => attempt({}, { ...world, polityOverrides: { Spain: { status: "dissolved" } } }));
  for (const patch of [
    { country: "Unknown" }, { country: "__proto__" }, { before: after },
    { after: { ...after, color: [0,-1,50] } }, { after: { ...after, flag: "https://example.org/a.png" } },
  ]) assert.throws(() => attempt({ flagMutation: { ...request.flagMutation, ...patch } }));
  assert.throws(() => flagChoiceJournal({ ...result, game }));
});

test("an interrupted desktop confirmation recovers the flag and colour as one without touching the world", async t => {
  const dir = mkdtempSync(join(tmpdir(), "oh-flag-"));
  process.env.OH_DATA_DIR = dir;
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = await import("./libraryStore.js");
  const id = store.createGame({ name: "Appearance", setActive: true }).game.id;
  const read = key => store.readRuntimeJsonAsset(key).data;
  store.writeRuntimeTurnState({ game, world, actions: [], chat: [], colors: { Spain: [2,3,4] }, events: [] });
  const original = read("world");
  const request = payload(id, read("flags"), read("colors"));
  assert.throws(() => store.writeRuntimeTurnState(request, { failAfterAssetIndex: 0 }), /Injected/);
  assert.deepEqual(currentFlagAndColor(read("flags"), read("colors"), "Spain"), after);
  assert.throws(() => store.writeRuntimeTurnState(request));
  assert.deepEqual(read("world"), original);
  assert.deepEqual(read("actions"), []);
});
