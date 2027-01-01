// Run: node --test src/runtime/forces/supply.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { CORRIDOR_COST } from "./constants.js";
import { carriedKm, consume, underGuns } from "./supply.js";
import { wearPockets } from "./pockets.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const of = (run, formation) => run.troops.find((troop) => troop.id === formation.id);

// Aland's land a row of squares a quarter of a degree high (some 28 km) running east from its capital, between rows of
// Borduria's (`rows` of Aland's in all, the corridor in the middle of them); an Aland formation at its far end, and
// Borduria's formations along the rows beside it where `enemy` (else none of Borduria's anywhere near). Before the
// railway: what reaches the formation at the far end.
const corridor = ({ rows = 1, enemy = true } = {}) => {
  const aland = "AAAAAAA";
  const layout = ["BBBBBBB", ...Array.from({ length: rows }, () => aland), "BBBBBBB"];
  const kit = worldOf({ layout, legend, step: 0.25, north: 10, era: 1, wars: atWar });
  const middle = 1 + Math.floor(rows / 2);
  const cities = [{ name: "Alba", lng: kit.place(middle, 0)[0], lat: kit.place(middle, 0)[1], population: 500000, capital: true }];
  const spear = kit.stand("Aland", middle, 6);
  if (enemy) for (const row of [0, rows + 1]) for (let col = 1; col < 7; col += 1) kit.stand("Borduria", row, col);
  // (The test map's edge is a coast: no ships, so that what reaches the end comes down the corridor.)
  const run = kit.begin({ cities, seaOpen: () => false });
  run.step();
  return { run, spear: of(run, spear), kit };
};

test("supply corridors: a thrust fed down a narrow corridor between the enemy's armies is fed the worse for it, cut or not", () => {
  const narrow = corridor();
  const empty = corridor({ enemy: false });
  const broad = corridor({ rows: 5 });
  assert.equal(empty.spear.feed, 1, "with nobody of the enemy's about, his ground beside the road shoots at nobody");
  assert.equal(broad.spear.feed, 1, "a broad advance's road runs well behind its own line");
  assert.ok(narrow.spear.feed < 0.75, `down a corridor 28 km wide between his armies, ${narrow.spear.feed.toFixed(2)} of it reaches the end`);
});

test("supply corridors: a kilometre carried within reach of the enemy's ground counts four, by the share of its ends that are", () => {
  const { run, kit } = corridor();
  const [lng, lat] = kit.place(1, 3);
  assert.equal(underGuns(run, "Aland", lng, lat), true, "the middle of the corridor");
  const behind = corridor({ rows: 5 });
  const [x, y] = behind.kit.place(3, 3);
  assert.equal(underGuns(behind.run, "Aland", x, y), false, "the middle of a broad front");
  assert.equal(carriedKm(run, "Aland", [lng, lat], [lng, lat], 10), 10 * CORRIDOR_COST);
  assert.equal(carriedKm(behind.run, "Aland", [x, y], [x, y], 10), 10);
  assert.equal(carriedKm(run, "Aland", [lng, lat], [x, y + 50], 10), 10 * (1 + (CORRIDOR_COST - 1) / 2), "one end of two");
});

const shortColumn = ({ blocked = false, foreign = false, surrounded = false, foe = false } = {}) => {
  const lead = { id: "p", owner: "A", key: "a", lng: 0, lat: 0, region: 0, feed: 0, stock: 0, dry: 9,
    cornered: surrounded ? "pocket" : "", pocket: surrounded ? 10 : 0, strength: 100, quality: 1.5 };
  const back = { ...lead, id: "q", lng: .07, key: foreign ? "b" : "a", owner: foreign ? "B" : "A", feed: 1, stock: 6, dry: 0 };
  const run = {
    era: 3, troops: [lead, back],
    atlas: { regionAt: lng => blocked && lng > .015 && lng < .055 ? -1 : 0 },
    ground: { holderAt: () => foe ? "B" : "A" },
    relations: { feeds: (a, b) => a === b, hostile: (a, b) => a !== b },
    lose: (t, loss) => { t.strength -= loss; },
    finish: (t, fate) => { t.gone = true; t.fate = fate; },
    captorOf: () => "B",
  };
  return { run, lead, back };
};

test("a modern column can lend real supplies locally, never through an enemy or the sea", () => {
  const { run, lead, back } = shortColumn();
  consume(run);
  assert.ok(lead.stock > 0);
  assert.equal(lead.dry, 0);
  assert.equal(lead.strength, 100);
  assert.equal(lead.stock + back.stock, 7, "the donor pays the full ration including today's use");
  assert.ok(back.stock >= 3);
  for (const options of [{ blocked: true }, { foreign: true }, { foe: true }, { surrounded: true }]) {
    const { run, lead } = shortColumn(options);
    consume(run);
    assert.equal(lead.stock, 0);
  }
});

test("a modern shortage costs strength but does not surrender a column on open friendly ground", () => {
  const { run, lead } = shortColumn({ foreign: true });
  consume(run);
  assert.ok(!lead.gone);
  assert.ok(lead.strength < 100 && lead.strength > 98.5);
  assert.equal(lead.supplyLoss, 100 - lead.strength);
  const trap = shortColumn({ surrounded: true });
  consume(trap.run);
  assert.ok(!trap.lead.gone);
  assert.equal(trap.lead.supplyLoss, 100 - trap.lead.strength);
  wearPockets(trap.run);
  assert.equal(trap.lead.fate, "surrendered");
});
