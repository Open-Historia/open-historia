// Run: node --test src/Game/Map/forcesTreeShapes.test.js
import test from "node:test";
import assert from "node:assert/strict";
import clip from "polygon-clipping";
import { holdersOf } from "../../runtime/forces/parties.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import { createTreeGround } from "../../runtime/forces/tree/treeGround.js";
import { treeJobs } from "../../runtime/forces/tree/treeDraw.js";
import { treeGroundJobs } from "./forcesGroundJobs.js";
import { treeRegionShapes } from "./forcesTreeShapes.js";

const legend = { A: "Aland", B: "Borduria" };
// The area of some polygons (a MultiPolygon's coordinates), in square degrees.
const areaOf = (polygons) => {
  let total = 0;
  for (const polygon of polygons) {
    polygon.forEach((ring, at) => {
      let twice = 0;
      for (let index = 0, before = ring.length - 1; index < ring.length; before = index, index += 1) twice += ring[before][0] * ring[index][1] - ring[index][0] * ring[before][1];
      total += (at === 0 ? 1 : -1) * Math.abs(twice / 2);
    });
  }
  return total;
};

test("a region's ground drawn from the tree: its parts fill it exactly, meet without gaps, and its own border is the map's", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const holders = holdersOf(kit.atlas, kit.input());
  const ground = createTreeGround(kit.atlas, holders);
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  // Aland drives into Borduria's region from its western border, and a ring of it closes round a patch further in.
  ground.claim("Aland", [lng - 1.2, lat - 0.2], [lng + 0.1, lat + 0.3], 15, [region]);
  ground.claim("Aland", [lng + 0.3, lat - 0.6], [lng + 0.7, lat - 0.6], 6, [region]);
  ground.tick();
  const context = { atlas: kit.atlas, t: ground.tree(), map: ground.map, names: ground.names(), holderOf: (index) => holders.holder(index), landOf: (id) => kit.input().controllerOf(id), groupOf: () => "" };
  const jobs = treeJobs(context);
  assert.deepEqual(jobs.map((job) => job.id), [kit.id(0, 1)]);
  const shapes = treeRegionShapes(clip, jobs[0].job);
  const byLand = new Map(shapes.fills.map((fill) => [fill.land, fill.polygons]));
  assert.deepEqual([...byLand.keys()].sort(), ["Aland", "Borduria"]);
  const whole = areaOf(jobs[0].job.polygons);
  const aland = areaOf(byLand.get("Aland"));
  const borduria = areaOf(byLand.get("Borduria"));
  // Together they are the region, and they do not lie over one another.
  assert.ok(Math.abs(aland + borduria - whole) / whole < 1e-6, `${aland} + ${borduria} against ${whole}`);
  assert.ok(areaOf(clip.intersection(byLand.get("Aland"), byLand.get("Borduria"))) < whole * 1e-6, "no overlap");
  // Aland's part is its share of the region as the ground measures it, within what smoothing moves.
  const share = ground.shareOf(region, (name) => name === "Aland");
  assert.ok(Math.abs(aland / whole - share) < 0.01, `${aland / whole} against ${share}`);
  // Where Aland's ground runs to the region's western border, the edge drawn is that border, exactly.
  const west = kit.atlas.regions[region].shapes[0].west;
  const onBorder = byLand.get("Aland").flat(2).filter(([x]) => Math.abs(x - west) < 1e-9);
  assert.ok(onBorder.length >= 2, "the drawn ground has corners on the region's own border");
  // The line where the country changes runs inside the region, and nobody sees a triangle: no stretch of it turns a
  // right angle (the leaves' corners are cut away).
  assert.ok(shapes.borders.length > 0);
  for (const line of shapes.borders) {
    for (let at = 1; at + 1 < line.length; at += 1) {
      const ax = line[at][0] - line[at - 1][0];
      const ay = line[at][1] - line[at - 1][1];
      const bx = line[at + 1][0] - line[at][0];
      const by = line[at + 1][1] - line[at][1];
      const cos = (ax * bx + ay * by) / (Math.sqrt(ax * ax + ay * ay) * Math.sqrt(bx * bx + by * by) || 1);
      assert.ok(cos > -0.2, `a sharp turn in a border at ${line[at]}`);
    }
  }
  // As the map reads a world's saved tree: the same work.
  const kept = ground.write();
  const fromWorld = treeGroundJobs({ atlas: kit.atlas, tree: kept.tree, clock: kept.clock, landOf: (id) => kit.input().controllerOf(id) });
  assert.deepEqual(fromWorld.map((job) => job.key), jobs.map((job) => job.key));
});
