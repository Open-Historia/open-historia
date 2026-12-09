// Run: node --test src/Game/Map/forcesTreeShapes.test.js
import test from "node:test";
import assert from "node:assert/strict";
import clip from "polygon-clipping";
import { createGround } from "../../runtime/forces/ground.js";
import { holdersOf } from "../../runtime/forces/parties.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { groundAt, groundJobs } from "./forcesGroundJobs.js";
import { drawRegion, regionLeaves } from "./forcesGroundTree.js";
import { plainRegionShapes, smoothOutline, treeRegionShapes } from "./forcesTreeShapes.js";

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
// A region's ground drawn as the map draws it: the world's leaves read (groundAt), told (groundJobs), drawn on the
// map's own tree (drawRegion).
const drawn = (kit, ground, id) => {
  const jobs = groundJobs({ atlas: kit.atlas, ground: groundAt({ tree: ground.write().tree }), landOf: (region) => kit.map.owners.get(region) ?? "" });
  const job = jobs.find((entry) => entry.id === id);
  return { job: job.job, shapes: drawRegion(clip, kit.atlas, job.job) };
};

test("a region's ground drawn from the tree: its parts fill it exactly, meet without gaps, and its own border is the map's", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const holders = holdersOf(kit.atlas, kit.input());
  const ground = createGround(kit.atlas, holders);
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  // Aland drives into Borduria's region from its western border, and a band of it further in.
  ground.claim("Aland", [lng - 1.2, lat - 0.2], [lng + 0.1, lat + 0.3], 15, [region]);
  ground.claim("Aland", [lng + 0.3, lat - 0.6], [lng + 0.7, lat - 0.6], 6, [region]);
  ground.tick();
  const { job, shapes } = drawn(kit, ground, kit.id(0, 1));
  const byLand = new Map(shapes.fills.map((fill) => [fill.land, fill.polygons]));
  assert.deepEqual([...byLand.keys()].sort(), ["Aland", "Borduria"]);
  const whole = areaOf(job.polygons);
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
});

test("a region's ground across a neighbour's border leaf is its own: nothing of the neighbour's holder shows inside it", () => {
  // Aland paints Borduria's region up to its border with Aland's own: the leaves the border runs through hold each
  // region's ground apart, so Borduria's region, all Aland's near the border, shows no sliver of Borduria there.
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const ground = createGround(kit.atlas, holdersOf(kit.atlas, kit.input()));
  const region = kit.region(0, 1);
  ground.claim("Aland", kit.place(0, 1, -0.45, -0.3), kit.place(0, 1, -0.45, 0.3), 20, [region]);
  const west = kit.atlas.regions[region].shapes[0].west;
  for (let lat = kit.place(0, 1, 0, -0.25)[1]; lat < kit.place(0, 1, 0, 0.25)[1]; lat += 0.01) {
    for (const off of [0.0001, 0.001, 0.003]) assert.equal(ground.holderAt(west + off, lat, region), "Aland", `${off} east of the border at ${lat.toFixed(2)}`);
  }
});

test("a region across the 180th meridian is drawn whole, in its own turn of the world", () => {
  const square = (w, e, s, n) => ({ type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
  const regions = [{ id: "A", name: "A", geometry: square(178.5, 179.5, 10, 11) }, { id: "B", name: "B", geometry: square(179.5, 180.5, 10, 11) }];
  const kit = worldOf({ map: { regions, owners: new Map([["A", "Aland"], ["B", "Borduria"]]) }, wars: [war("Aland", "Borduria")] });
  const ground = createGround(kit.atlas, holdersOf(kit.atlas, kit.input()));
  const region = kit.atlas.indexOf.get("B");
  ground.claim("Aland", [179.6, 10.5], [-179.8, 10.5], 8, [region]);
  const { job, shapes } = drawn(kit, ground, "B");
  const byLand = new Map(shapes.fills.map((fill) => [fill.land, fill.polygons]));
  const whole = areaOf(job.polygons);
  assert.ok(Math.abs(areaOf(byLand.get("Aland")) + areaOf(byLand.get("Borduria")) - whole) / whole < 1e-6, "its parts are all of it");
  // Aland's ground reaches past 180 in the region's own turn, as one piece.
  const xs = byLand.get("Aland").flat(2).map(([x]) => x);
  assert.ok(Math.min(...xs) < 180 && Math.max(...xs) > 180, `${Math.min(...xs)} to ${Math.max(...xs)}`);
  assert.equal(byLand.get("Aland").length, 1, "one piece, not two halves a world apart");
});

test("a region with nothing painted in it is drawn at once, without the tree, as the tree would draw it: whole, its holder's", () => {
  // The regions the troops of a run are about to enter are drawn on the page when the run comes in, not left to wait
  // for the worker (forcesGround.js): what it would have drawn of them.
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const landOf = (region) => kit.map.owners.get(region) ?? "";
  const [entry] = groundJobs({ atlas: kit.atlas, ground: new Map(), landOf, also: new Set([kit.id(0, 1)]) });
  const plain = plainRegionShapes(entry.job);
  const fromTree = treeRegionShapes(clip, { ...entry.job, cells: regionLeaves(kit.atlas, entry.job.region, entry.job.painted, entry.job.base) });
  assert.deepEqual(plain.fills.map((fill) => [fill.land, fill.group]), fromTree.fills.map((fill) => [fill.land, fill.group]));
  assert.deepEqual(plain.fills.map((fill) => [fill.land, fill.group]), [["Borduria", ""]]);
  assert.ok(Math.abs(areaOf(plain.fills[0].polygons) - areaOf(fromTree.fills[0].polygons)) < 1e-9, "the same ground");
  assert.deepEqual([plain.borders, fromTree.borders], [[], []], "no border inside it");
  assert.equal(drawRegion(clip, kit.atlas, entry.job).fills[0].polygons, entry.job.polygons, "the worker draws it the same way");
  // A group's area: the land's colour, the group's tint, as the tree draws it.
  const group = plainRegionShapes({ ...entry.job, group: "The Rising", groups: ["The Rising"], base: "The Rising" });
  assert.deepEqual(group.fills.map((fill) => [fill.land, fill.group]), [["Borduria", "The Rising"]]);
  // Anything painted in it, and it is the tree's to draw.
  const ground = createGround(kit.atlas, holdersOf(kit.atlas, kit.input()));
  ground.claim("Aland", kit.place(0, 1, -0.45, 0), kit.place(0, 1, 0, 0), 10, [kit.region(0, 1)]);
  const painted = groundJobs({ atlas: kit.atlas, ground: groundAt({ tree: ground.write().tree }), landOf }).find((job) => job.id === kit.id(0, 1));
  assert.equal(plainRegionShapes(painted.job), null);
});

test("a holder's ground the clipper fails on is drawn all the same, not left out of its region", () => {
  // polygon-clipping can throw ("Unable to complete output ring") where edges nearly meet. The part it threw on was
  // left out and the region still counted as drawn: the bare map showed where it lay, the same at every drawing.
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const ground = createGround(kit.atlas, holdersOf(kit.atlas, kit.input()));
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  ground.claim("Aland", [lng - 1.2, lat - 0.2], [lng + 0.1, lat + 0.3], 15, [region]);
  ground.claim("Aland", [lng + 0.3, lat - 0.6], [lng + 0.7, lat - 0.6], 6, [region]);
  ground.tick();
  const { job } = drawn(kit, ground, kit.id(0, 1));
  const told = { ...job, cells: regionLeaves(kit.atlas, job.region, job.painted, job.base) };
  const good = treeRegionShapes(clip, told);
  const areas = (shapes) => Object.fromEntries(shapes.fills.map((fill) => [fill.land, areaOf(fill.polygons)]));
  const ring = () => {
    throw new Error("Unable to complete output ring");
  };
  // The clipper failing on the first try of each, as it does on near-degenerate input; or failing on every xor.
  const once = (which) => {
    let failedOnce = false;
    return { ...clip, [which]: (...args) => (failedOnce ? clip[which](...args) : ((failedOnce = true), ring())) };
  };
  for (const [what, clipper] of [["the cut by the outline failing once", once("intersection")], ["the xor failing once", once("xor")], ["every xor failing", { ...clip, xor: ring }]]) {
    const shapes = treeRegionShapes(clipper, told);
    const want = areas(good);
    const got = areas(shapes);
    assert.deepEqual(Object.keys(got).sort(), ["Aland", "Borduria"], `with ${what}, every holder is drawn`);
    for (const land of Object.keys(want)) assert.ok(Math.abs(got[land] - want[land]) / want[land] < 1e-3, `${land} with ${what}: ${got[land]} against ${want[land]}`);
  }
  // A part that cannot be cut at all is not drawn as though it were: the region's drawing fails, and the region keeps
  // what it was drawn as before (forcesGround.js), never shown with a holder's ground missing from it.
  assert.throws(() => treeRegionShapes({ ...clip, intersection: ring }, told), /could not be cut/);
});
