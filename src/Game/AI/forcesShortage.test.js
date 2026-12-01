// Run: node --test src/Game/AI/forcesShortage.test.js
//
// A blockade reaches the land war on the forces engine: the sea it shuts is no way for supply (runtime/forces/supply.js
// seaOpen), and a country short for a blockade, weariness or spent war resources fights, marches and mends worse
// (runtime/forces/tilt.js shortEdge), as on the old battlefields (runtime/fronts/handicap.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FAIR_EDGE, SHORTAGE_EDGE } from "../../runtime/forces/tilt.js";
import { SEA_SHUT_COVERED, landShortagesOf, seaOpenOf, shortageEdgeOf } from "./forcesApply.js";

const world = {
  blockades: [
    { country: "Britain", by: ["Germany"], pressure: 0.8, covered: 0.7, days: 120 },
    { country: "Japan", by: ["United States"], pressure: 0.3, covered: 0.2, days: 30 },
  ],
  warWeariness: [{ country: "France", value: 90 }, { country: "Italy", value: 30 }],
  warResources: [{ country: "Italy", value: 0 }],
};

test("a blockade that closes most of a coast shuts that country's sea; a lighter one leaves it open", () => {
  const open = seaOpenOf(world);
  assert.equal(open("Britain"), false);
  assert.equal(open("britain"), false, "by its name as compared");
  assert.equal(open("Japan"), true, `under ${SEA_SHUT_COVERED} of its coast`);
  assert.equal(open("Germany"), true);
});

test("what a country is short of: a blockade that has stood, weariness past its mark, and spent war resources where they count", () => {
  const short = landShortagesOf(world, { wars: [], supply: true });
  assert.equal(short.get("britain"), 0.8, "a blockade at full bite after its days");
  assert.ok(Math.abs(short.get("japan") - 0.3 * (30 / 90)) < 1e-9, "a blockade a month old bites a third");
  assert.ok(short.get("france") > 0, "weary past the mark");
  assert.ok(short.get("italy") > 0, "out of war resources, where the scenario counts them");
  assert.equal(landShortagesOf(world, { wars: [], supply: false }).has("italy"), false, "and not where it does not");
});

test("a shortage is an edge on the country's own troops, and none where it is short of nothing", () => {
  const edgeOf = shortageEdgeOf(landShortagesOf(world, { wars: [] }));
  const britain = edgeOf("Britain");
  assert.ok(Math.abs(britain.power - (1 - SHORTAGE_EDGE.power * 0.8)) < 1e-9);
  assert.ok(Math.abs(britain.mend - (1 - SHORTAGE_EDGE.mend * 0.8)) < 1e-9);
  assert.equal(edgeOf("Germany"), null);
  assert.equal(FAIR_EDGE.power, 1);
});

test("the turn's run is handed both: the shut sea and the shortage's edge", () => {
  // (Where the run's input is made, in the worker or on the page: forcesTurnCore.js runArgsOf.)
  const source = fs.readFileSync(new URL("./forcesTurnCore.js", import.meta.url), "utf8");
  assert.match(source, /seaOpen: setting\.seaOpen,\s*edgeOf: setting\.shortEdgeOf,/);
});
