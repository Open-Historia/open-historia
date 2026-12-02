/*! Open Historia — the ground troops have taken, worked into shapes off the page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// forcesGroundShapes.js cuts each region with ground taken inside it into the
// part each holder has. A region fought over for long has hundreds of bands,
// and cutting them against one another takes a moment the page should not
// stand still for: it is done here. The page sends the regions that have
// changed (forcesGround.js) and is sent their shapes back.

import { regionGroundShapes, roughGroundShapes } from "./forcesGroundShapes.js";
import { treeRegionShapes } from "./forcesTreeShapes.js";

let clipper = null;
const loadClipper = () => {
  if (!clipper) clipper = import("polygon-clipping").then((module) => module.default ?? module);
  return clipper;
};

self.onmessage = async ({ data }) => {
  const { requestId, jobs } = data ?? {};
  if (!requestId) return;
  try {
    const clip = await loadClipper();
    const results = [];
    for (const entry of Array.isArray(jobs) ? jobs : []) {
      try {
        // (Ground kept as a tree is drawn from its leaves: forcesTreeShapes.js.)
        results.push({ id: entry.id, key: entry.key, shapes: entry.job?.tree ? treeRegionShapes(clip, entry.job) : regionGroundShapes(clip, entry.job) });
      } catch (error) {
        // One region that cannot be cut is drawn without the clipper (roughGroundShapes); one that cannot be drawn
        // even so keeps what it was drawn as before: the others are drawn.
        try {
          results.push({ id: entry.id, key: entry.key, shapes: roughGroundShapes(entry.job) });
        } catch {
          results.push({ id: entry.id, key: entry.key, error: error instanceof Error ? error.message : String(error) });
        }
      }
    }
    self.postMessage({ requestId, results });
  } catch (error) {
    self.postMessage({ requestId, error: error instanceof Error ? error.message : String(error) });
  }
};
