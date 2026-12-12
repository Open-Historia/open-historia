import test from "node:test";
import assert from "node:assert/strict";
import { CIRCLE_EDGE, RUINS_KEPT_MOST, damageOf, downIn, normalizeRuins, shareDownOn, withTurnRuins } from "./ruins.js";
import { ruinPlaces } from "../Game/Map/ruinPlaces.js";
import { planStrike } from "../Game/Map/strikeScene.js";

const strike = (id, weapon, count, down = 0, to = { name: "city: Kyiv", lng: 30.52, lat: 50.45 }) => ({ id, owner: "A", weapon, count, down, to });

test("a strike's damage grows with the hits that got through, and nothing when none did", () => {
  assert.equal(damageOf(strike("a", "missile strike", 4, 4)), null);
  const one = damageOf(strike("b", "silo missile", 1));
  const four = damageOf(strike("c", "silo missile", 4));
  assert.equal(one.share, 0.95);
  assert.equal(four.radiusM, one.radiusM * 2);
  assert.ok(damageOf(strike("d", "missile strike", 2)).radiusM < one.radiusM);
  assert.equal(damageOf({ ...strike("e", "bombing run", 10), spreadKm: 3 }).radiusM, 3000);
});

// How much of a place's area comes down, in square metres over pi.
const brought = (damage) => damage.share * downIn(damage.edge) * damage.radiusM ** 2;

test("a strike's ruin is a circle with a sharp rim, bringing down as many as its strength", () => {
  const missiles = (count) => damageOf(strike("m", "missile strike", count));
  // Missiles' strength: of a kilometre a missile, fading from the middle, 80% (one) to 95% at the centre.
  assert.ok(Math.abs(brought(missiles(1)) - 0.8036 * downIn(1) * 1000 ** 2) < 1);
  assert.ok(Math.abs(brought(missiles(4)) - 0.9212 * downIn(1) * 2000 ** 2) < 1);
  assert.deepEqual([missiles(1).share, missiles(1).edge], [0.95, CIRCLE_EDGE]);
  assert.ok(missiles(1).radiusM > 500 && missiles(1).radiusM < 700);
  assert.ok(missiles(9).radiusM > missiles(4).radiusM);
  // A nuclear strike's: 64% of its centre, fading from halfway out; far more ground than missiles'.
  const nuclear = damageOf(strike("n", "silo missile", 1));
  assert.ok(Math.abs(brought(nuclear) - 0.64 * downIn(0.5) * 6000 ** 2) < 1);
  assert.ok(brought(nuclear) > brought(missiles(25)));
  // A bombing run's bombs scatter: it still fades from the middle.
  assert.equal(damageOf(strike("b", "bombing run", 4)).soft, true);
});

test("the share of a place brought down is the fork's fade summed over its area", () => {
  const smoothstep = (low, high, x) => { const t = Math.min(1, Math.max(0, (x - low) / (high - low))); return t * t * (3 - 2 * t); };
  for (const edge of [1, 0.5, CIRCLE_EDGE]) {
    let sum = 0;
    const steps = 4000;
    for (let i = 0; i < steps; i += 1) { const d = (i + 0.5) / steps; sum += (1 - smoothstep(1 - edge, 1, d)) * 2 * d / steps; }
    assert.ok(Math.abs(sum - downIn(edge)) < 0.001, `edge ${edge}: ${sum} and ${downIn(edge)}`);
  }
});

test("a turn adds its strikes' ruins, keeps older ones until rebuilt, and replaces its own when applied again", () => {
  const first = withTurnRuins([], [strike("n1", "silo missile", 1), strike("x", "missile strike", 2, 2)], { round: 3, gameDate: "2030-01-01" });
  assert.deepEqual(first.map((ruin) => ruin.id), ["n1"]);
  assert.equal(first[0].date, "2030-01-01");
  const again = withTurnRuins(first, [strike("n2", "bombing run", 4)], { round: 3, gameDate: "2030-01-01" });
  assert.deepEqual(again.map((ruin) => ruin.id), ["n2"]);
  const later = withTurnRuins(first, [strike("m", "missile strike", 1)], { round: 4, gameDate: "2031-01-01" });
  assert.deepEqual(later.map((ruin) => ruin.id), ["n1", "m"]);
  assert.deepEqual(withTurnRuins(first, [], { round: 9, gameDate: "2051-01-01" }), []);
});

test("a place is rebuilt over the years, a nuclear one more slowly", () => {
  const nuclear = { weapon: "silo missile", share: 1, date: "2000-01-01" };
  const bombed = { weapon: "bombing run", share: 1, date: "2000-01-01" };
  assert.equal(shareDownOn(nuclear, "2000-01-01"), 1);
  assert.ok(Math.abs(shareDownOn(nuclear, "2010-01-01") - 0.5) < 0.01);
  assert.equal(shareDownOn(bombed, "2010-01-01"), 0);
  assert.equal(shareDownOn({ ...bombed, date: "" }, "2010-01-01"), 1);
});

test("ruins are kept tidy and few", () => {
  const many = Array.from({ length: RUINS_KEPT_MOST + 5 }, (_, i) => ({ id: `r${i}`, name: "city: X", radiusM: 100, share: 0.5 }));
  assert.equal(normalizeRuins(many).length, RUINS_KEPT_MOST);
  assert.deepEqual(normalizeRuins([{ id: "a", radiusM: 100, share: 1 }, { id: "b", name: "X", radiusM: 0, share: 1 }]), []);
  assert.equal(normalizeRuins([{ id: "c", name: "X", lng: null, lat: null, radiusM: 100, share: 1 }])[0].lng, null);
});

test("the map takes ruins where they are, looks up those kept by name, and leaves out the rebuilt", () => {
  const ruins = [
    { id: "a", weapon: "silo missile", date: "2000-01-01", name: "city: Kyiv", lng: 30.52, lat: 50.45, radiusM: 3500, share: 0.95 },
    { id: "b", weapon: "bombing run", date: "2000-01-01", name: "city: Lviv", lng: null, lat: null, radiusM: 700, share: 0.2 },
    { id: "c", weapon: "bombing run", date: "1980-01-01", name: "city: Odesa", lng: 30.7, lat: 46.5, radiusM: 700, share: 0.2 },
  ];
  const places = ruinPlaces(ruins, "2000-01-01", (name) => (name === "city: Lviv" ? [24.03, 49.84] : null));
  assert.deepEqual(places, [
    { lng: 30.52, lat: 50.45, radius: 3500, share: 0.95 },
    { lng: 24.03, lat: 49.84, radius: 700, share: 0.2 },
  ]);
});

test("a strike's ruin is sized when drawn, from its hits, or its strike's for one kept before ruins kept them", () => {
  const [kept] = withTurnRuins([], [strike("w", "missile strike", 50, 15)], { round: 1, gameDate: "2026-03-01" });
  assert.deepEqual([kept.hits, kept.count], [35, 50]);
  // A crater where each missile seen and not shot down came down on the map: 10 of the 14 seen.
  const drawn = ruinPlaces([kept], "2026-03-01");
  const plan = planStrike(strike("w", "missile strike", 50, 15), { from: [30, 55], to: [30.52, 50.45] });
  assert.deepEqual(drawn.map((place) => [place.lng, place.lat]), plan.units.filter((unit) => unit.down === null).map((unit) => unit.lands));
  assert.equal(drawn.length, 10);
  assert.ok(drawn.every((place) => place.radius > 1000 && place.radius < 1400 && place.share >= 0.7 && place.edge === CIRCLE_EDGE));
  assert.equal(new Set(drawn.map((place) => `${place.lng.toFixed(4)} ${place.lat.toFixed(4)}`)).size, 10);
  // A bombing run's bombs stay one place, fading out.
  const [bombed] = ruinPlaces(withTurnRuins([], [strike("b", "bombing run", 12)], { round: 1, gameDate: "2026-03-01" }), "2026-03-01");
  assert.deepEqual([bombed.lng, bombed.lat, bombed.soft], [30.52, 50.45, true]);
  // One missile is still seen: over half a kilometre, not a block.
  const old = { id: "m", round: 3, date: "2026-02-03", weapon: "missile strike", name: "city: Moscow", lng: 37.6, lat: 55.78, radiusM: 300, share: 0.15 };
  const [moscow] = ruinPlaces([old], "2026-02-03", null, (id) => (id === "m" ? 1 : 0));
  assert.ok(moscow.radius > 500 && moscow.radius < 700);
  assert.ok(moscow.share > 0.4);
  // With nothing to go by, as it was kept.
  assert.equal(ruinPlaces([old], "2026-02-03")[0].radius, 300);
  // A nuclear one keeps its solid middle.
  assert.equal(ruinPlaces(withTurnRuins([], [strike("n", "silo missile", 1)], { round: 1, gameDate: "2026-03-01" }), "2026-03-01")[0].soft, undefined);
});
