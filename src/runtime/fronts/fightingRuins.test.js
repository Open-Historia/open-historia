// Run: node --test src/runtime/fronts/fightingRuins.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { encodeMask } from "./codec.js";
import { HOLDER_SIDE_A, HOLDER_SIDE_B } from "./constants.js";
import { createReplayRecorder } from "./replay.js";
import { LINE_HIT, TAKEN_HIT, battlefieldDamage, fightingDamage } from "./fightingRuins.js";
import { withTurnRuins } from "../ruins.js";

const COLS = 10;
const ROWS = 4;
// About 7 km cells near Kharkiv.
const frame = { lng0: 36, lat0: 49.5, cell: 0.1, cols: COLS, rows: ROWS, km: 7 };
const holdersAt = (line) => Uint8Array.from({ length: COLS * ROWS }, (_, cell) => (cell % COLS < line ? HOLDER_SIDE_A : HOLDER_SIDE_B));
const ground = (line) => ({ holders: holdersAt(line), painters: new Uint8Array(COLS * ROWS), homes: holdersAt(5) });

// Side A pushes the line from column 5 to 7 over the run.
const battlefield = (to = 7, name = "Kharkiv front") => {
  const recorder = createReplayRecorder({ sides: [["A"], ["B"]], cols: COLS, rows: ROWS });
  recorder.record(0, [[], []], ground(5));
  recorder.record(1, [[], []], ground(to));
  return { name, frame, field: { mask: encodeMask(holdersAt(to)) }, replay: recorder.finish({ date: "2030-01-01", days: 1 }) };
};

test("ground taken is hit hard, a line held lightly, in blocks of cells, and nothing else", () => {
  // Columns 5 and 6 taken, the line ending between 6 and 7: blocks of columns 4-5 and 6-7, two rows of blocks.
  const pushed = battlefieldDamage(battlefield());
  assert.equal(pushed.length, 4);
  assert.ok(pushed.every((block) => block.hit === TAKEN_HIT));
  // A line that did not move: one column of blocks (columns 4-5), a light hit.
  const held = battlefieldDamage(battlefield(5));
  assert.equal(held.length, 2);
  assert.ok(held.every((block) => block.hit === LINE_HIT));
  // Centred on the line: between columns 4 and 5, so 36.5 east.
  assert.ok(Math.abs(held[0].lng - 36.5) < 0.001);
  assert.ok(pushed.every((block) => block.lng > 36 && block.lng < 37 && block.radiusM > 18000 && block.radiusM < 23000));
  assert.ok(pushed[0].id.startsWith("fight-kharkiv-front-"));
});

test("a battlefield that did not fight, or cannot be read, leaves nothing", () => {
  assert.deepEqual(battlefieldDamage({ ...battlefield(), replay: null }), []);
  assert.deepEqual(fightingDamage([null, { frame: "x" }]), []);
});

test("only a battlefield fought on wears down: not one standing in peace or frozen by a ceasefire", () => {
  assert.deepEqual(battlefieldDamage({ ...battlefield(5), status: "standing" }), []);
  assert.deepEqual(battlefieldDamage({ ...battlefield(), status: "frozen" }), []);
  // Closed this turn: the ground it took counts, the line it no longer holds does not.
  assert.equal(battlefieldDamage({ ...battlefield(), status: "closed" }).length, 4);
  assert.deepEqual(battlefieldDamage({ ...battlefield(5), status: "closed" }), []);
  assert.equal(battlefieldDamage({ ...battlefield(5), status: "active" }).length, 2);
});

test("cells far wider than a town spread the same fighting thinner", () => {
  const wide = { ...battlefield(), frame: { ...frame, cell: 1, km: 70 } };
  assert.ok(battlefieldDamage(wide)[0].hit < TAKEN_HIT / 5);
});

test("a cell fought over turn after turn wears down, and a turn applied again is not counted twice", () => {
  const fighting = fightingDamage([battlefield(5)]);
  const id = fighting[0].id;
  const one = withTurnRuins([], [], { round: 1, gameDate: "2030-01-01", fighting });
  const two = withTurnRuins(one, [], { round: 2, gameDate: "2030-01-01", fighting });
  const again = withTurnRuins(two, [], { round: 2, gameDate: "2030-01-01", fighting });
  const share = (ruins) => ruins.find((ruin) => ruin.id === id).share;
  assert.equal(share(one), LINE_HIT);
  assert.ok(share(two) > share(one));
  assert.equal(share(again), share(two));
  assert.equal(one.find((ruin) => ruin.id === id).weapon, "fighting");
  // Quiet again: rebuilt over the years like a strike's.
  assert.deepEqual(withTurnRuins(two, [], { round: 3, gameDate: "2040-01-01" }), []);
});

test("past the most kept, the worst hit cells stay", async () => {
  const { FIGHTING_RUINS_KEPT_MOST } = await import("../ruins.js");
  const fighting = Array.from({ length: FIGHTING_RUINS_KEPT_MOST + 50 }, (_, i) => ({ id: `fight-x-${i}`, lng: 36 + i * 0.001, lat: 50, radiusM: 3000, hit: i < 50 ? 0.35 : 0.1 }));
  const kept = withTurnRuins([], [], { round: 1, gameDate: "2030-01-01", fighting: [...fighting].reverse() });
  assert.equal(kept.length, FIGHTING_RUINS_KEPT_MOST);
  assert.equal(kept.filter((ruin) => ruin.share === 0.35).length, 50);
});

test("two battlefields whose names begin alike keep their own cells", () => {
  const a = battlefieldDamage(battlefield(7, "Republic of the Union of Myanmar front"))[0].id;
  const b = battlefieldDamage(battlefield(7, "Republic of the Union of Myanmar front, Myeik"))[0].id;
  assert.notEqual(a.split("-").slice(0, -1).join("-"), b.split("-").slice(0, -1).join("-"));
});

test("the map draws fighting's ruins soft, fading from the middle, and a nuclear strike's not", async () => {
  const { ruinPlaces } = await import("../../Game/Map/ruinPlaces.js");
  const ruins = withTurnRuins([], [{ id: "s", owner: "A", weapon: "silo missile", count: 1, to: { name: "city: X", lng: 36.2, lat: 49.9 } }], { round: 1, gameDate: "2030-01-01", fighting: fightingDamage([battlefield()]) });
  const places = ruinPlaces(ruins, "2030-01-01");
  assert.equal(places.find((place) => place.lng === 36.2).soft, undefined);
  assert.ok(places.filter((place) => place.soft).length > 0);
});
