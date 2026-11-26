// Run: node --test src/runtime/forces/nearby.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { kmBetween, seededDraw } from "./globe.js";
import { fileNearby } from "./nearby.js";

const scatter = (count, { lng, lat, spread }, seed) => {
  const draw = seededDraw(seed);
  return Array.from({ length: count }, (_, at) => ({ at, lng: lng + (draw.next() * 2 - 1) * spread, lat: Math.max(-89, Math.min(89, lat + (draw.next() * 2 - 1) * spread)) }));
};

test("every formation within the distance asked is found, in the run's own order, and not the whole map", () => {
  // Round a middle latitude, across the date line, near a pole, and on a flat sheet of the map's own scale.
  const cases = [
    { lng: 30, lat: 50, spread: 3, measure: undefined },
    { lng: 179.8, lat: -16, spread: 2, measure: undefined },
    { lng: 40, lat: 78, spread: 4, measure: undefined },
    { lng: 500, lat: 0, spread: 60, measure: { flat: true, scale: 2 } },
  ];
  for (const [index, place] of cases.entries()) {
    const troops = scatter(4000, place, `nearby-${index}`);
    const filed = fileNearby(troops, place.measure ?? { factor: 1 });
    for (const asked of scatter(40, place, `asked-${index}`)) {
      for (const km of [12, 40, 90]) {
        const found = filed.near(asked.lng, asked.lat, km);
        const within = troops.filter((troop) => kmBetween(asked.lng, asked.lat, troop.lng, troop.lat, place.measure) <= km);
        const ids = new Set(found.map((troop) => troop.at));
        assert.ok(within.every((troop) => ids.has(troop.at)), `case ${index}: all within ${km} km are found`);
        assert.ok(found.every((troop, at) => at === 0 || found[at - 1].at < troop.at), "in the run's order");
        if (km <= 40) assert.ok(found.length < troops.length / 5, `case ${index}: not the whole map (${found.length} for ${within.length} near)`);
      }
    }
  }
  // A map measured its own way is asked region by region.
  assert.equal(fileNearby([], { metric: { kx: [], m: [] } }), null);
});
