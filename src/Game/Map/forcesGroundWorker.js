/*! Open Historia — the ground troops have taken, worked into shapes off the page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The ground of each region with ground taken inside it is drawn from the
// leaves of the ground tree that hold it (forcesGroundTree.js,
// forcesTreeShapes.js), on the map's own tree: made here, once a map, a few
// seconds for the whole world, and never on the page. The page sends the map
// once ("map": what the engine's map was built from, forcesApply.js), then the
// regions that have changed (forcesGround.js), and is sent their shapes back:
// first word that it is at work on the request, then each region's shapes as it is
// drawn, then word that the request is done. The page gives each of those a
// deadline, and a worker that misses one is let go and another made.

import { buildAtlas } from "../../runtime/forces/atlas.js";
import { readyForcesCore } from "../../runtime/forces/core/forcesCoreReady.js";
import { drawRegion } from "./forcesGroundTree.js";

let clipper = null;
const loadClipper = () => {
  if (!clipper) clipper = import("polygon-clipping").then((module) => module.default ?? module);
  return clipper;
};

// The maps sent, by their key: the last few.
const MAPS_KEPT = 2;
const atlases = new Map();

self.onmessage = async ({ data }) => {
  if (data?.kind === "map") {
    try {
      atlases.set(data.key, buildAtlas(data.regions, data.options ?? {}));
    } catch (error) {
      atlases.set(data.key, null);
      console.warn("The map could not be read for drawing the ground:", error);
    }
    while (atlases.size > MAPS_KEPT) atlases.delete(atlases.keys().next().value);
    return;
  }
  const { requestId, jobs, map } = data ?? {};
  if (!requestId) return;
  try {
    const atlas = atlases.get(map);
    if (!atlas) throw new Error("the map was not sent");
    const clip = await loadClipper();
    // (The leaves are found in the engine's core, WebAssembly: loaded once.)
    await readyForcesCore();
    // (Ready, and at work on it.)
    self.postMessage({ requestId, started: true });
    for (const entry of Array.isArray(jobs) ? jobs : []) {
      let result;
      try {
        result = { id: entry.id, key: entry.key, shapes: drawRegion(clip, atlas, entry.job) };
      } catch (error) {
        // (One region that cannot be drawn keeps what it was drawn as before: the others are drawn.)
        result = { id: entry.id, key: entry.key, error: error instanceof Error ? error.message : String(error) };
      }
      self.postMessage({ requestId, results: [result] });
    }
    self.postMessage({ requestId, results: [], done: true });
  } catch (error) {
    self.postMessage({ requestId, error: error instanceof Error ? error.message : String(error) });
  }
};
