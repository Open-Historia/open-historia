// Run: node --test src/runtime/forces/rings.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { TAKE_KM } from "./constants.js";
import { offsetBy } from "./globe.js";
import { war, worldOf } from "./testKit.js";

// "If you surround an area and there are no enemy troops in it it just fills it in" (the owner). A ring all but closed
// is closed: ground of the enemy's whose only way out is narrower than a formation's brush (TAKE_KM) falls to the one
// whose taking closed it (taking.js closeRings, ground.js roomsClosed). A way out a brush wide or wider leaves it open,
// and ground with the enemy's troops in it stands.

const legend = { A: "Aland", B: "Borduria" };
const ERA = 2;

// Aland holds the top row and the left column. Its ground taken today runs east through Borduria 40 km below the top
// row, then north towards the top row, stopping `gapKm` short of it: the ground it leaves between itself, the top row
// and the left column (some 90 km by 35) has that gap as its only way out to the rest of Borduria.
const ring = (gapKm, { inside = false } = {}) => {
  const kit = worldOf({ layout: ["AAAA", "ABBB", "ABBB"], legend, step: 1, wars: [war("Aland", "Borduria")], era: ERA });
  const { measure } = kit.atlas;
  const [westEdge] = kit.place(1, 1, -0.5, 0);
  const [, topEdge] = kit.place(1, 1, 0, 0.5);
  const breadth = 4;
  const lat = offsetBy(westEdge, topEdge, 0, -40, measure)[1];
  const eastLng = offsetBy(westEdge, lat, 95, 0, measure)[0];
  const upTo = offsetBy(eastLng, topEdge, 0, -(gapKm + breadth), measure)[1];
  // (A formation of Aland's conquering beside it, far from the gap, and one of Borduria's, where asked, inside.)
  kit.stand("Aland", 1, 1, { lng: offsetBy(westEdge, lat, 30, 0, measure)[0], lat, mode: "conquer" });
  if (inside) kit.stand("Borduria", 1, 1, { lng: offsetBy(westEdge, lat, 45, 0, measure)[0], lat: offsetBy(westEdge, lat, 0, 18, measure)[1], mode: "defend" });
  const run = kit.begin({ players: ["Aland"] });
  const regions = [kit.region(1, 1), kit.region(1, 2)];
  run.ground.claim("Aland", [offsetBy(westEdge, lat, -10, 0, measure)[0], lat], [eastLng, lat], breadth, regions);
  run.ground.claim("Aland", [eastLng, lat], [eastLng, upTo], breadth, regions);
  run.step();
  // (A place in the middle of the ground left between them.)
  const middle = [offsetBy(westEdge, lat, 45, 0, measure)[0], offsetBy(westEdge, lat, 0, 18, measure)[1]];
  // (Places just inside its walls: under the top row, beside the left column.)
  const walls = [offsetBy(westEdge, topEdge, 3, -2, measure), offsetBy(westEdge, topEdge, 50, -2, measure), offsetBy(westEdge, lat, 2, 12, measure)];
  return { kit, run, middle, walls, gap: [eastLng, offsetBy(eastLng, topEdge, 0, -gapKm / 2, measure)[1]], beyond: offsetBy(eastLng, lat, 15, 10, measure) };
};

test("a ring all but closed, its way out narrower than a brush, falls whole: flooded through the enemy's ground", () => {
  const gapKm = 0.6 * TAKE_KM[ERA];
  const { run, middle, walls, beyond } = ring(gapKm);
  assert.equal(run.ground.holderAt(...middle), "Aland", "the ground shut in is Aland's");
  // (All of it, to the walls round it: no strip of Borduria's left along the top row or the left column.)
  for (const place of walls) assert.equal(run.ground.holderAt(...place), "Aland", `${place}`);
  assert.equal(run.ground.holderAt(...beyond), "Borduria", "and nothing beyond the ring: the way out was the room's, not the country's");
  assert.ok(run.filled.length >= 1, "it is told as a pocket");
  assert.ok(run.log.some((entry) => entry.k === "pocket" && entry.to === "Aland"));
});

test("a way out as broad as a brush or broader leaves the ground open", () => {
  for (const gapKm of [1.2 * TAKE_KM[ERA], 2.5 * TAKE_KM[ERA]]) {
    const { run, middle, gap } = ring(gapKm);
    assert.equal(run.ground.holderAt(...middle), "Borduria", `${gapKm} km: open`);
    assert.equal(run.ground.holderAt(...gap), "Borduria");
    assert.equal(run.filled.length, 0);
  }
});

test("ground shut in with the enemy's troops in it stands", () => {
  const { run, middle } = ring(0.6 * TAKE_KM[ERA], { inside: true });
  assert.equal(run.ground.holderAt(...middle), "Borduria", "held by his formation");
  assert.equal(run.filled.length, 0);
});

test("the same ring closes the same way on every making", () => {
  const once = () => {
    const { run } = ring(0.6 * TAKE_KM[ERA]);
    return JSON.stringify(run.ground.write().tree);
  };
  assert.equal(once(), once());
});
