import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isOwnScenario } from "./ownScenarios.js";

const made = "2026-12-01T10:00:00.000Z";
const later = "2026-12-02T10:00:00.000Z";
const origin = { postId: 7, bundleUrl: "https://example.test/a.zip" };

test("a scenario made here is the player's own; a hub download is once it is edited", () => {
  assert.equal(isOwnScenario({ id: "mine", createdAt: made, updatedAt: made }), true);
  assert.equal(isOwnScenario({ id: "theirs", createdAt: made, updatedAt: later, hubOrigin: origin }), false);
  assert.equal(isOwnScenario({ id: "theirs", createdAt: made, updatedAt: later, hubOrigin: { ...origin, editedAt: later } }), true);
  assert.equal(isOwnScenario({ id: "posted", createdAt: made, updatedAt: made, hubOrigin: origin, hubPublished: { key: "k" } }), true);
});

test("the game's own scenarios are not the player's until edited", () => {
  for (const id of ["default", "modern-day-classic"]) {
    assert.equal(isOwnScenario({ id, createdAt: made, updatedAt: made }), false);
    assert.equal(isOwnScenario({ id, createdAt: made, updatedAt: "2026-12-01T10:00:00.004Z" }), false);
    assert.equal(isOwnScenario({ id, createdAt: made, updatedAt: later }), true);
  }
  assert.equal(isOwnScenario(null), false);
});

test("Publish to Hub lists the player's own scenarios only", () => {
  const hub = fs.readFileSync(new URL("../Game/GameUI/communityHub.jsx", import.meta.url), "utf8");
  assert.match(hub, /scenarios\.filter\(isOwnScenario\)/);
  assert.match(hub, /ownScenarios\.map\(\(scenario\) => \(/);
});
