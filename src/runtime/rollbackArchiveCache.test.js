/*! Open Historia — the page never holds the restore-point archive © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: npm ci && node --test src/runtime/rollbackArchiveCache.test.js
//
// Needs a full install: assets.js -> maplibre-gl.
//
// The restore points are up to twelve whole worlds. The page used to keep every
// one of them parsed and, each turn, write the whole list out as one text and
// send it: on a long game hundreds of MB a turn, and players' devices ran out of
// memory (2026-12-27). It now asks the index, reads one restore point at a time,
// and sends only the one a turn adds.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { JSON_URLS, changeRollbackSnapshots, loadRollbackSnapshot, loadRollbackSnapshotIndex, loadTurnRestorePoint, setRuntimeAssetEndpoints } from "./assets.js";

const stored = new Map();
const asked = [];
let answer = 200;
globalThis.fetch = async (url, { method = "GET", body } = {}) => {
  const key = String(url);
  asked.push({ method, url: key, body });
  if (method === "POST") return new Response(JSON.stringify({ entries: [{ id: "snap-new" }] }), { status: answer });
  if (key.includes("/api/runtime/snapshots/") && !stored.has(key)) return new Response("{}", { status: 404 });
  return new Response(stored.get(key) ?? "{}", { status: 200, headers: { "Content-Type": "application/json" } });
};
const urls = () => asked.map((entry) => entry.url);

const point = { id: "snap-9", fromDate: "1915-01-01", toDate: "1915-02-01", state: { world: { note: "before" } } };

test("a turn's restore point is found in the index and read alone", async () => {
  setRuntimeAssetEndpoints({ token: "game-d" });
  const one = "/api/runtime/snapshots/snap-9?v=game-d";
  stored.set(String(JSON_URLS.snapshotsIndex), JSON.stringify({ entries: [{ id: "snap-9", fromDate: "1915-01-01", toDate: "1915-02-01" }] }));
  stored.set(one, JSON.stringify(point));
  asked.length = 0;
  assert.deepEqual(await loadTurnRestorePoint({ fromDate: "1915-01-01", toDate: "1915-02-01" }), point);
  assert.deepEqual(urls(), [String(JSON_URLS.snapshotsIndex), one]);
  assert.equal(await loadTurnRestorePoint({ fromDate: "1915-02-01", toDate: "1915-03-01" }), null, "no restore point spans that turn");
  assert.equal(await loadRollbackSnapshot("snap-gone"), null, "a 404 is none");
});

test("one still in use is not read again, and another game's is never taken for it", async () => {
  setRuntimeAssetEndpoints({ token: "game-d" });
  const held = await loadRollbackSnapshot("snap-9");
  asked.length = 0;
  assert.equal(await loadRollbackSnapshot("snap-9"), held);
  assert.deepEqual(asked, []);
  setRuntimeAssetEndpoints({ token: "game-e" });
  assert.equal(await loadRollbackSnapshot("snap-9"), null);
  assert.deepEqual(urls(), ["/api/runtime/snapshots/snap-9?v=game-e"]);
});

test("a change sends the one restore point and the ids to drop, and nothing else", async () => {
  asked.length = 0;
  const entries = await changeRollbackSnapshots({ text: JSON.stringify(point), drop: ["snap-1"], expectedGameId: "campaign a" });
  assert.deepEqual(entries, [{ id: "snap-new" }], "the index as it now stands");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].method, "POST");
  assert.equal(asked[0].url, "/api/runtime/snapshots?expectedGameId=campaign%20a");
  assert.deepEqual(JSON.parse(asked[0].body), { drop: ["snap-1"], snapshot: point });

  asked.length = 0;
  await changeRollbackSnapshots({ drop: ["snap-9"] });
  assert.deepEqual(JSON.parse(asked[0].body), { drop: ["snap-9"] }, "an undo sends no restore point");
});

test("a refused change is an error, so the turn can say its restore point was not saved", async () => {
  answer = 409;
  await assert.rejects(changeRollbackSnapshots({ drop: ["snap-9"] }), /HTTP 409/);
  answer = 200;
});

test("an index that cannot be read is none", async () => {
  setRuntimeAssetEndpoints({ token: "game-f" });
  stored.set(String(JSON_URLS.snapshotsIndex), "[]");
  assert.deepEqual(await loadRollbackSnapshotIndex(), []);
});

test("nothing on the page can ask for the whole archive", () => {
  assert.equal(JSON_URLS.snapshots, undefined);
  for (const file of ["../Game/AI/gameplay.js", "../Game/GameUI/cheats.jsx", "../Game/GameUI/stats.jsx", "../Game/GameUI/time.jsx", "./gameState.js", "./assets.js"]) {
    const source = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /JSON_URLS\.snapshots\b|runtime\/json\/snapshots\b/, file);
  }
});

test("a restore point is written from the state as it is, with no copy of it", () => {
  const gameplay = fs.readFileSync(new URL("../Game/AI/gameplay.js", import.meta.url), "utf8");
  const from = gameplay.indexOf("const captureRollbackSnapshot = async");
  const capture = gameplay.slice(from, gameplay.indexOf("\n};", from));
  assert.doesNotMatch(capture, /cloneValue/);
  assert.ok(capture.indexOf("JSON.stringify({") < capture.indexOf("await "), "written down before anything can change it");
});
