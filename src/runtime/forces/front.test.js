// Run: node --test src/runtime/forces/front.test.js
//
// "the old line behaved like a front" (the study of the old engine against the new, 2026-11-30): it gave ground before
// it was shut in, slid to the fighting, came up behind a front that had gone on, and one driven off went straight back.
import test from "node:test";
import assert from "node:assert/strict";
import { CONTACT_KM } from "./constants.js";
import { fallBackPlace } from "./front.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const ERA = 2;
const steps = (run, days) => {
  for (let day = 0; day < days; day += 1) run.step();
};
const at = (run, formation) => run.troops.find((troop) => troop.id === formation.id);

test("a formation holding its ground whose way back is being pinched gives ground before it is shut in; one that is not stands", () => {
  // Borduria to the east. Behind the line, ground to the north and to the south of the way back is Aland's land that
  // Borduria has taken: the way back narrows.
  const build = (pinched) => {
    const kit = worldOf({
      layout: ["AAAAB", "AAAAB", "AAAAB"],
      legend,
      wars: atWar,
      step: 0.5,
      era: ERA,
      control: pinched ? { "A0-1": "Borduria", "A0-2": "Borduria", "A2-1": "Borduria", "A2-2": "Borduria" } : {},
    });
    const free = kit.stand("Aland", 1, 3, { mode: "defend" });
    const lined = kit.stand("Aland", 1, 3, { mode: "defend", north: 0.3 });
    kit.stand("Borduria", 1, 4, { mode: "defend", east: 0.3 });
    const order = kit.order({ owner: "Aland", by: "staff", kind: "dig", units: [lined.id], to: kit.place(1, 3, 0, 0.3), shape: "border" });
    return { kit, free, lined, order };
  };
  const ids = (kit) => [kit.id(0, 1), kit.id(0, 2), kit.id(2, 1), kit.id(2, 2)];
  {
    const { kit, free, lined, order } = build(true);
    assert.deepEqual(ids(kit), ["A0-1", "A0-2", "A2-1", "A2-2"], "the regions taken are those either side of the way back");
    const run = kit.begin();
    const from = [at(run, free).lng, at(run, lined).lng];
    steps(run, 2);
    assert.ok(at(run, free).lng < from[0] - 0.05, `one under no order gave ground (${from[0].toFixed(2)} -> ${at(run, free).lng.toFixed(2)})`);
    assert.ok(at(run, lined).lng < from[1] - 0.05, "and one of its staff's line");
    const kept = run.orders.find((entry) => entry.id === order.id);
    assert.ok(kept.slots?.[lined.id] && kept.slots[lined.id][0] < from[1], "whose place in its order went back with it");
    for (const formation of [free, lined]) {
      const troop = at(run, formation);
      assert.equal(run.ground.holderAt(troop.lng, troop.lat), "Aland", "onto its own side's ground");
    }
  }
  {
    const { kit, free, lined } = build(false);
    const run = kit.begin();
    const from = [at(run, free).lng, at(run, free).lat, at(run, lined).lng];
    steps(run, 4);
    assert.ok(Math.abs(at(run, free).lng - from[0]) < 1e-9 && Math.abs(at(run, free).lat - from[1]) < 1e-9, "with its way back open it stands");
    assert.ok(Math.abs(at(run, lined).lng - from[2]) < 0.02, "and so does the line");
  }
});

test("a formation holding the line slides along its own ground toward its own side's fighting nearby, and never toward the enemy", () => {
  // A line north and south, Borduria to the east. Borduria attacks the south end of it.
  const kit = worldOf({ layout: ["AAAAB", "AAAAB", "AAAAB"], legend, wars: atWar, step: 0.3, era: ERA });
  const north = kit.stand("Aland", 0, 3, { mode: "defend", east: -0.3 });
  const south = kit.stand("Aland", 2, 3, { mode: "defend" });
  kit.stand("Borduria", 2, 4, { mode: "attack" });
  kit.stand("Borduria", 0, 4, { mode: "defend", east: 0.4 });
  const run = kit.begin();
  const from = [at(run, north).lng, at(run, north).lat];
  steps(run, 5);
  assert.ok(at(run, south).fought || run.battles.length > 0, "the south end was attacked");
  const now = at(run, north);
  assert.ok(now.lat < from[1] - 0.01, `the north end slid south toward the fighting (${from[1].toFixed(3)} -> ${now.lat.toFixed(3)})`);
  assert.ok(now.lng <= from[0] + 0.02, "not east toward the enemy");
  assert.equal(run.ground.holderAt(now.lng, now.lat), "Aland", "and along its own ground");
});

test("a formation left far behind a front that has gone on comes up behind it, and no nearer the enemy than its depth", () => {
  const kit = worldOf({ layout: ["AAAAB"], legend, wars: atWar, step: 0.5, era: ERA });
  const left = kit.stand("Aland", 0, 0, { mode: "defend" });
  kit.stand("Borduria", 0, 4, { mode: "defend" });
  const run = kit.begin();
  const border = kit.place(0, 3, 0.5)[0];
  const from = at(run, left).lng;
  steps(run, 8);
  const now = at(run, left);
  assert.ok(now.lng > from + 0.2, `it came up (${from.toFixed(2)} -> ${now.lng.toFixed(2)})`);
  const km = (border - now.lng) * 111.32 * Math.cos((now.lat * Math.PI) / 180);
  assert.ok(km >= 2 * CONTACT_KM[ERA] - 3, `and stands back from the enemy's ground (${km.toFixed(1)} km)`);
});

test("a formation broken goes straight back from the enemy, not to the middle of a region off to one side", () => {
  const kit = worldOf({ layout: ["AAAB", "AAAB", "AAAB"], legend, wars: atWar, step: 0.5, era: ERA });
  const broken = kit.stand("Aland", 1, 2, { east: 0.35 });
  kit.stand("Borduria", 1, 3);
  const run = kit.begin();
  const troop = at(run, broken);
  troop.refuge = run.atlas.regions[kit.region(0, 2)].at;
  const place = fallBackPlace(run, troop);
  assert.ok(place[0] < troop.lng - 0.05, "west, away from the enemy");
  assert.ok(Math.abs(place[1] - troop.lat) < 0.05, "straight back, not up to the region beside it");
  assert.equal(run.ground.holderAt(place[0], place[1]), "Aland");
});
