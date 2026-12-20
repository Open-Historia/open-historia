/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */
// Run: node --test src/Editor/warPreviewWorker.test.js
//
// "The engine could not read this map." (the owner's screenshot, 2026-12-12): the War workspace's worker never
// loaded the forces engine's core, which node loads by itself when first used and a worker must fetch first, so
// every overlay failed in the game and passed in node. Here the worker runs as a worker does: node's own way of
// loading the core is hidden, the core is fetched, and the worker is asked for the opening forces of a small map.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("the War workspace's worker loads the engine's core before it answers", async () => {
  // As in a worker: no node to read the module with, only fetch.
  const realProcess = globalThis.process;
  const getBuiltinModule = realProcess.getBuiltinModule;
  realProcess.getBuiltinModule = undefined;
  const fetched = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return new Response(fs.readFileSync(new URL(url)));
  };
  const replies = [];
  const realSelf = globalThis.self;
  globalThis.self = { postMessage: (reply) => replies.push(reply) };
  try {
    await import("./warPreviewWorker.js");
    const square = (id, x, y) => ({ type: "Feature", properties: { id, type: "land" }, geometry: { type: "Polygon", coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]] } });
    const regions = { type: "FeatureCollection", features: [square("a", 0, 0), square("b", 1, 0), square("c", 0, 1), square("d", 1, 1)] };
    const world = { regionOwnershipOverrides: { a: "Aland", b: "Aland", c: "Bland", d: "Bland" } };
    const game = { startDate: "1916-02-21", gameDate: "1916-02-21" };
    self.onmessage({ data: { kind: "seed", id: 1, world, game, regions, cities: { type: "FeatureCollection", features: [] }, context: null, colors: {} } });
    self.onmessage({ data: { kind: "ask", id: 2, layer: "forces", params: null } });
    for (let tries = 0; tries < 400 && !replies.some((reply) => reply.id === 2); tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(fetched.some((url) => url.endsWith("forces_core.wasm")), "the core was fetched, as a worker must");
    const answer = replies.find((reply) => reply.id === 2);
    assert.equal(answer?.kind, "answer", `the forces overlay was worked out (${answer?.error ?? "no answer"})`);
    assert.deepEqual(replies.map((reply) => reply.kind), ["seeded", "answer"], "answered in the order asked");
  } finally {
    realProcess.getBuiltinModule = getBuiltinModule;
    globalThis.fetch = realFetch;
    globalThis.self = realSelf;
  }
});
