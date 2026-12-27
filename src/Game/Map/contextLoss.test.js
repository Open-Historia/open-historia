/*! Open Historia — the map's ground after a lost graphics context: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/contextLoss.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { dropGroundWithContext } from "./contextLoss.js";
import { shippedFile } from "./shippedMapLibre.js";

// A map as MapLibre keeps one: the terrain's tiles hold textures, and giving one up puts it in the pool of whatever
// painter is the map's at that moment.
const mapLike = () => {
  const told = new Map();
  const map = {
    painter: { pool: [] },
    on: (kind, tell) => told.set(kind, tell),
    off: (kind, tell) => { if (told.get(kind) === tell) told.delete(kind); },
    told,
  };
  const tiles = [{ textures: ["ground a"] }, { textures: ["ground b", "ground c"] }];
  map.terrain = { tileManager: { releaseAllRTT() { for (const tile of tiles) map.painter.pool.push(...tile.textures.splice(0)); } } };
  return map;
};

test("the ground's textures go with the context they were made in, and none reach the next", () => {
  const map = mapLike();
  dropGroundWithContext(map);
  const lost = map.painter;
  map.told.get("webglcontextlost")();
  assert.deepEqual(lost.pool, ["ground a", "ground b", "ground c"]);
  // The context is back: another painter, and the old terrain gives up what it has left as the new one is made.
  map.painter = { pool: [] };
  map.terrain.tileManager.releaseAllRTT();
  assert.deepEqual(map.painter.pool, []);
});

test("a map with no terrain is left alone, and listening stops when the map goes", () => {
  const map = mapLike();
  map.terrain = null;
  const stop = dropGroundWithContext(map);
  map.told.get("webglcontextlost")();
  stop();
  assert.equal(map.told.size, 0);
});

test("MapLibre still works the way this counts on", () => {
  const map = shippedFile("ui/map.ts");
  const lost = map.slice(map.indexOf("_contextLost = ("), map.indexOf("_contextRestored = ("));
  assert.match(lost, /this\.painter\.destroy\(\)/);
  assert.equal(/releaseAllRTT|terrain/.test(lost), false, "MapLibre gives the ground up itself now: contextLoss.js can go");
  assert.equal(lost.match(/this\.fire\(new MapContextEvent\('webglcontextlost'/g).length, 2, "told on both ways out");
  assert.match(shippedFile("tile/terrain_tile_manager.ts"), /releaseAllRTT\(\): void \{[^}]*tile\.releaseRTT\(this\.tileManager\.map\.painter\)/);
});

test("every map the game mounts listens", () => {
  const world = fs.readFileSync(new URL("./World.jsx", import.meta.url), "utf8");
  assert.match(world, /dropGroundWithContext\(mapInstance\)/);
});
