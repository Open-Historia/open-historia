// Run: node --test src/Game/Map/forcesFillShapes.test.js
import test from "node:test";
import assert from "node:assert/strict";
import polygonClipping from "polygon-clipping";
import { samplesOf } from "../../runtime/forces/atlas.js";
import { createGround } from "../../runtime/forces/ground.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import { drawPockets } from "./forcesFillShapes.js";
import { groundAt, groundJobs } from "./forcesGroundJobs.js";
import { drawRegion } from "./forcesGroundTree.js";

const legend = { A: "Aland", B: "Borduria" };
const STEP = 2;
const R = 10;

const areaKm2 = (shape, kx, ky) => {
  let total = 0;
  for (const polygon of shape) {
    polygon.forEach((ring, at) => {
      let twice = 0;
      for (let one = 0, before = ring.length - 1; one < ring.length; before = one, one += 1) twice += ring[before][0] * kx * ring[one][1] * ky - ring[one][0] * kx * ring[before][1] * ky;
      total += (at === 0 ? 1 : -1) * (Math.abs(twice) / 2);
    });
  }
  return total;
};
const boxOf = (shape) => {
  const xs = shape.flatMap((polygon) => polygon[0].map(([x]) => x));
  const ys = shape.flatMap((polygon) => polygon[0].map(([, y]) => y));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
// Whether a place lies inside some polygons, holes and all.
const insideOf = (polygons) => (lng, lat) => {
  let inside = false;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
        const [ax, ay] = ring[before];
        const [bx, by] = ring[at];
        if ((ay > lat) !== (by > lat) && lng < ((bx - ax) * (lat - ay)) / (by - ay) + ax) inside = !inside;
      }
    }
  }
  return inside;
};

// Borduria's region, east of Aland, with a square ring of Aland's strokes inside it, R km to each side of the
// square's edges, and what the ring encloses fallen to Aland, leaf by leaf (ground.js fill).
const ringed = () => {
  const kit = worldOf({ layout: ["AB"], legend, step: STEP });
  const region = kit.region(0, 1);
  const id = kit.id(0, 1);
  const holders = { holder: (index) => (index === region ? "Borduria" : "Aland") };
  const ground = createGround(kit.atlas, holders, {});
  const corner = (east, north) => kit.place(0, 1, east, north);
  const square = [corner(-0.3, -0.3), corner(0.3, -0.3), corner(0.3, 0.3), corner(-0.3, 0.3)];
  for (let at = 0; at < 4; at += 1) ground.claim("Aland", square[at], square[(at + 1) % 4], R, [region]);
  const [cx, cy] = corner(0, 0);
  const places = samplesOf(kit.atlas, region);
  const members = [];
  for (let at = 0; at < places.length / 2; at += 1) {
    const east = (places[at * 2] - cx) / STEP;
    const north = (places[at * 2 + 1] - cy) / STEP;
    if (Math.abs(east) < 0.3 && Math.abs(north) < 0.3 && ground.holderAt(places[at * 2], places[at * 2 + 1], region) === "Borduria") members.push(at);
  }
  const made = ground.fill("Aland", region, members, ["Borduria"]);
  const result = {
    forces: normalizeForces({ tree: ground.write().tree, filled: [{ at: "d1", from: "Borduria", to: "Aland", regions: [id], whole: [] }] }),
    fillsMade: [{ pocket: 0, region: id, cells: made.cells }],
  };
  const landOf = (regionId) => (regionId === id ? "Borduria" : "Aland");
  drawPockets(polygonClipping, { result, atlas: kit.atlas });
  return { kit, region, id, ground, corner, members, result, landOf, record: kit.atlas.regions[region] };
};

test("what a ring closed round is the ground its strokes enclosed, cut exactly: no circle, and no outline drawn round its places", () => {
  // "why is it using circles like that at all" (the owner, 2026-11-15).
  const { ground, region, corner, members, result, record } = ringed();
  assert.ok(members.length > 20, "the ring encloses many of the region's places");
  // The engine: the hole is Aland's to its edges, between its places too, and the region beyond the ring is not.
  const { kx, ky } = record;
  const [cx, cy] = corner(0, 0);
  const innerEast = cx + 0.3 * STEP - R / kx;
  assert.equal(ground.holderAt(cx, cy, region), "Aland");
  assert.equal(ground.holderAt(innerEast - 1 / kx, cy, region), "Aland", "a kilometre inside the ring's edge");
  assert.equal(ground.holderAt(cx + 0.3 * STEP + (R + 2) / kx, cy, region), "Borduria", "two kilometres beyond it");
  assert.equal(ground.holderAt(...corner(0.45, 0.45), region), "Borduria");

  // The shape: the inner square of the ring, its leaves' outline made smooth as the ground is drawn, and nothing else.
  const [pocket] = result.forces.filled;
  const width = 2 * 0.3 * STEP * kx - 2 * R;
  const height = 2 * 0.3 * STEP * ky - 2 * R;
  const [west, south, east, north] = boxOf(pocket.shape);
  assert.ok(Math.abs((east - west) * kx - width) < 0.03 * width, `as wide as the hole: ${(east - west) * kx} km for ${width}`);
  assert.ok(Math.abs((north - south) * ky - height) < 0.03 * height, `as high as the hole: ${(north - south) * ky} km for ${height}`);
  const area = areaKm2(pocket.shape, kx, ky);
  assert.ok(area > 0.96 * width * height && area <= width * height * 1.04, `its area ${Math.round(area)} km2 for ${Math.round(width * height)}`);
  const inside = insideOf(pocket.shape);
  assert.ok(inside(cx, cy));
  assert.ok(!inside(...corner(0.3, 0)), "nothing under the strokes");
  assert.ok(!inside(...corner(0.45, 0.45)), "nothing beyond the ring");
  // Its edge shows no corner of a triangle: no turn of it sharper than a right angle.
  for (const ring of pocket.shape[0]) {
    for (let at = 1; at + 1 < ring.length; at += 1) {
      const ax = ring[at][0] - ring[at - 1][0];
      const ay = ring[at][1] - ring[at - 1][1];
      const bx = ring[at + 1][0] - ring[at][0];
      const by = ring[at + 1][1] - ring[at][1];
      const cos = (ax * bx + ay * by) / (Math.sqrt(ax * ax + ay * ay) * Math.sqrt(bx * bx + by * by) || 1);
      assert.ok(cos > -0.2, `a sharp turn at ${ring[at]}`);
    }
  }
  assert.deepEqual(result.fillsMade, [], "the leaves handed out are let go");
});

test("the map draws what fell as its shape: the taker's colour to the strokes' inner edge", () => {
  const { kit, id, result, landOf, corner } = ringed();
  const jobs = groundJobs({ atlas: kit.atlas, ground: groundAt({ tree: result.forces.tree }), landOf });
  const drawn = drawRegion(polygonClipping, kit.atlas, jobs.find((entry) => entry.id === id).job);
  const aland = drawn.fills.find((fill) => fill.land === "Aland");
  const borduria = drawn.fills.find((fill) => fill.land === "Borduria");
  assert.ok(insideOf(aland.polygons)(...corner(0, 0)), "the hole is Aland's colour");
  assert.ok(insideOf(aland.polygons)(...corner(0.3, 0)), "and the ring");
  assert.ok(insideOf(borduria.polygons)(...corner(0.45, 0.45)), "the rest of the region is Borduria's still");
  assert.ok(!insideOf(borduria.polygons)(...corner(0, 0)));
});

test("a pocket over regions is one shape: its regions joined, no seams and nothing laid twice", () => {
  const kit = worldOf({ layout: ["ABB", "AAA"], legend, step: STEP });
  const ids = [kit.id(0, 1), kit.id(0, 2)];
  const result = { forces: normalizeForces({ filled: [{ at: "d1", from: "Borduria", to: "Aland", regions: ids, whole: ids }] }), fillsMade: [] };
  drawPockets(polygonClipping, { result, atlas: kit.atlas });
  const [pocket] = result.forces.filled;
  const { kx, ky } = kit.atlas.regions[kit.region(0, 1)];
  assert.equal(pocket.shape.length, 1, "one shape");
  assert.equal(pocket.shape[0].length, 1, "with no seam inside it");
  const area = areaKm2(pocket.shape, kx, ky);
  const both = 2 * STEP * STEP * kx * ky;
  assert.ok(Math.abs(area - both) < 0.01 * both, `both regions once: ${Math.round(area)} km2 for ${Math.round(both)}`);
});

test("a pocket's leaves the region's border runs through close in cut by that border, as the ground layer cuts them", () => {
  // (A leaf the border runs through reaches over it: drawn uncut, it stood out over the region next door.)
  const kit = worldOf({ layout: ["AB"], legend, step: STEP });
  const id = kit.id(0, 1);
  const region = kit.region(0, 1);
  const { kx } = kit.atlas.regions[region];
  const ground = createGround(kit.atlas, { holder: (index) => (index === region ? "Borduria" : "Aland") });
  // Ground of Borduria's region from its western border 0.2 of a step in, fallen to Aland.
  const [border] = kit.place(0, 1, -0.5, 0);
  const [east, north] = kit.place(0, 1, -0.3, 0.2);
  const [, south] = kit.place(0, 1, -0.3, -0.2);
  const made = ground.fill("Aland", region, [], ["Borduria"], { starts: [kit.place(0, 1, -0.4, 0)], within: (lng, lat) => lng < east && lat > south && lat < north });
  assert.ok(made && made.cells.length > 0);
  const result = { forces: normalizeForces({ filled: [{ at: "d1", from: "Borduria", to: "Aland", regions: [id], whole: [] }] }), fillsMade: [{ pocket: 0, region: id, cells: made.cells }] };
  drawPockets(polygonClipping, { result, atlas: kit.atlas });
  const [pocket] = result.forces.filled;
  const [left, , right] = boxOf(pocket.shape);
  assert.ok(Math.abs(left - border) * kx < 0.01, `cut at the border: ${((left - border) * kx).toFixed(3)} km from it`);
  assert.ok(Math.abs(right - east) * kx < 1.5, "and as far into the region as it fell, within a leaf");
});
