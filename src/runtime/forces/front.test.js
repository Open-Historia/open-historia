// Run: node --test src/runtime/forces/front.test.js
//
// "the old line behaved like a front" (the study of the old engine against the new, 2026-11-30): it gave ground before
// it was shut in, slid to the fighting, came up behind a front that had gone on, and one driven off went straight back.
import test from "node:test";
import assert from "node:assert/strict";
import { CONTACT_KM, FULL_FIDELITY, STALL_DAYS } from "./constants.js";
import { fallBackPlace, watchStalls } from "./front.js";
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

test("formations taking ground keep their rank: those with open ground ahead wait for one held in a fight beside them", () => {
  // Three abreast going east into Borduria by one order to take; a strong formation of Borduria's in front of the
  // southern one holds it.
  const kit = worldOf({ layout: ["ABBBBBBB", "ABBBBBBB", "ABBBBBBB"], legend, wars: atWar, step: 0.5, era: ERA });
  const lanes = [0, 1, 2].map((row) => kit.stand("Aland", row, 0, { east: 0.3, mode: "conquer" }));
  kit.stand("Borduria", 2, 1, { east: -0.2, mode: "defend", strength: 100 });
  kit.order({ owner: "Aland", by: "staff", kind: "take", units: lanes.map((troop) => troop.id), regions: [0, 1, 2].flatMap((row) => [1, 2, 3, 4, 5, 6].map((col) => kit.id(row, col))) });
  const run = kit.begin();
  steps(run, 5);
  const [north, middle, south] = lanes.map((formation) => at(run, formation));
  assert.ok(south.fought || south.pinned, "the southern one is held in a fight");
  // (Left to run on, the northern one was some 65 km past it by now.)
  const ahead = (Math.max(north.lng, middle.lng) - south.lng) * 111.32 * Math.cos((51.5 * Math.PI) / 180);
  assert.ok(ahead < 40, `the others have not run on past it (${ahead.toFixed(0)} km ahead)`);
});

test("formations of one order to take ground each face straight out from their own stretch of the front, not along one arrow", () => {
  // Borduria's corner: one of Aland's above it, one to the west of it.
  const kit = worldOf({ layout: ["AAA", "ABB", "ABB"], legend, wars: atWar, step: 0.5, era: ERA });
  const above = kit.stand("Aland", 0, 1, { mode: "conquer" });
  const beside = kit.stand("Aland", 1, 0, { mode: "conquer" });
  kit.order({ owner: "Aland", by: "staff", kind: "take", units: [above.id, beside.id], regions: [kit.id(1, 1)] });
  const run = kit.begin();
  run.step();
  const [north, west] = [above, beside].map((formation) => at(run, formation).outward.way);
  assert.ok(north[1] < -0.5, `the one above faces south (${north.map((value) => value.toFixed(2))})`);
  assert.ok(west[0] > 0.5, `the one to the west faces east (${west.map((value) => value.toFixed(2))})`);
});

test("an order to take ground its staff gave whose formations gain nothing for days is given up, and the staff looks again", () => {
  // A fortified line nobody passes in the way: nothing is gained, and nothing will be.
  const kit = worldOf({ layout: ["AB", "AB"], legend, wars: atWar, step: 0.5, era: ERA });
  const stuck = [0, 1].map((row) => kit.stand("Aland", row, 0, { mode: "conquer", east: 0.4 }));
  kit.stand("Borduria", 0, 1, { mode: "defend", east: -0.35, strength: 100 });
  kit.stand("Borduria", 1, 1, { mode: "defend", east: -0.35, strength: 100 });
  const order = kit.order({ owner: "Aland", by: "staff", kind: "attack", units: stuck.map((troop) => troop.id), regions: [kit.id(0, 1), kit.id(1, 1)] });
  const run = kit.begin();
  run.staffs.set("aland", { owner: "Aland", looked: 0, lookedDate: "d0", foes: "borduria", struck: "", mobilised: 0, mobilisedDate: "d0", stance: "" });
  // (Kept STALL_DAYS: a slow push is given time before it is given up.)
  steps(run, STALL_DAYS + 3);
  const given = run.orders.find((entry) => entry.id === order.id);
  assert.equal(given.state, "stopped");
  assert.match(given.reason, /gained no ground/);
  assert.ok(stuck.every((formation) => at(run, formation).orderId === ""), "its formations free again");
  assert.equal(run.staffs.get("aland").looked, -Infinity, "and its staff looks the next morning");
  // A player's own is his: it stands.
  const his = worldOf({ layout: ["AB", "AB"], legend, wars: atWar, step: 0.5, era: ERA });
  const mine = his.stand("Aland", 0, 0, { mode: "conquer", east: 0.4 });
  his.stand("Borduria", 0, 1, { mode: "defend", east: -0.35 });
  const kept = his.order({ owner: "Aland", kind: "attack", units: [mine.id], regions: [his.id(0, 1)] });
  const played = his.begin({ players: ["Aland"] });
  steps(played, STALL_DAYS + 3);
  assert.notEqual(played.orders.find((entry) => entry.id === kept.id).reason, `its formations gained no ground in ${STALL_DAYS} days`);
});

test("an order whose formations stand while their side takes its ground a little at a time is kept; with nothing taken it is given up", () => {
  // (A slow push: the line given back a few hundred metres a day, the formations themselves hardly moving. Gauged on
  // a run's bare bones: front.js watchStalls reads only these.)
  const kept = (gainPerDay) => {
    let share = 0;
    const troops = ["f1", "f2"].map((id, at) => ({ id, gone: false, orderId: "o1", lng: 20 + at * 0.1, lat: 50 }));
    const order = { id: "o1", owner: "Aland", by: "staff", kind: "take", state: "under-way", troops, regions: ["r0"], issued: "d0" };
    const run = {
      fidelity: FULL_FIDELITY, era: 2, day: 0, orders: [order], staffs: new Map(),
      atlas: { indexOf: new Map([["r0", 0]]), regions: [{ id: "r0", areaKm2: 20000 }] },
      relations: { together: (one, other) => one === other },
      ground: { has: () => true, shareOf: (region, mine) => (mine("Aland") ? share : 1 - share) },
      holders: { holder: () => "Borduria" },
      dayOfDate: () => 0, dateOf: (day) => `d${day}`, wake() {}, say() {},
    };
    for (let day = 0; day <= STALL_DAYS + 2; day += 1) {
      run.day = day;
      share += gainPerDay;
      watchStalls(run);
    }
    return order.state;
  };
  // (Two formations a front of 2 x 10 km each: 4 km forward along it is 160 km2. A hundredth of the region a day is 200.)
  assert.equal(kept(0.01), "under-way", "taking ground: kept");
  assert.equal(kept(0), "stopped", "nothing taken: given up");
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
