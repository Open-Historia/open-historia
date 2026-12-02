/*! Open Historia — the achievements profile tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/achievementProfile.test.js
//
// The invariants: what is read is held to its shape (nothing that could reach
// a prototype, nothing unbounded), and a write merged into what is kept never
// takes anything away: an unlock stays (the earliest is kept), progress and
// numbers keep the higher value, sets keep every member.

import test from "node:test";
import assert from "node:assert/strict";

import { mergeAchievementProfiles, normalizeAchievementProfile } from "./achievementProfile.js";

test("an empty or broken profile reads as an empty one", () => {
  for (const raw of [undefined, null, 4, "x", [], {}]) {
    assert.deepEqual(normalizeAchievementProfile(raw), { version: 1, unlocked: {}, progress: {}, vars: {}, scenarios: {} });
  }
});

test("only well-formed keys and values are kept", () => {
  const profile = normalizeAchievementProfile({
    unlocked: {
      "global:war-victory": { at: "2026-12-01T10:00:00.000Z", game: "g1", scenario: "Modern Day", date: "2026-03-01" },
      "global:no-date": { game: "g1" },
      "__proto__": { at: "x" },
      "bad key": { at: "2026-12-01" },
    },
    progress: { "global:war-wins-5": 3, "global:negative": -1, "global:nan": "x" },
    vars: { "global:var-tourist": { scenarios: ["A", "B", "A"], constructor: 1, count: 2 } },
    scenarios: { "modern-day": { name: "Modern Day", updatedAt: "2026-12-01", list: [{ id: "a1", title: "First", description: "", icon: "star" }, { id: "", title: "no id" }] } },
  });
  assert.deepEqual(Object.keys(profile.unlocked), ["global:war-victory"]);
  assert.deepEqual(profile.progress, { "global:war-wins-5": 3 });
  assert.deepEqual(profile.vars, { "global:var-tourist": { scenarios: ["A", "B"], count: 2 } });
  assert.equal(profile.scenarios["modern-day"].list.length, 1);
  assert.equal(Object.getPrototypeOf(profile.unlocked), Object.prototype);
});

test("a merge never takes an unlock away, and keeps the earliest", () => {
  const stored = { unlocked: { "global:a": { at: "2026-11-01T00:00:00.000Z", game: "old" }, "global:b": { at: "2026-11-05T00:00:00.000Z" } } };
  const incoming = { unlocked: { "global:a": { at: "2026-12-01T00:00:00.000Z", game: "new" }, "global:c": { at: "2026-12-01T00:00:00.000Z" } } };
  const merged = mergeAchievementProfiles(stored, incoming);
  assert.deepEqual(Object.keys(merged.unlocked).sort(), ["global:a", "global:b", "global:c"]);
  assert.equal(merged.unlocked["global:a"].game, "old");
  // A write that knows nothing of b (another tab) does not erase it.
  assert.ok(mergeAchievementProfiles(merged, {}).unlocked["global:b"]);
});

test("progress and numbers keep the higher value; sets keep every member", () => {
  const merged = mergeAchievementProfiles(
    { progress: { "global:p": 7 }, vars: { "global:v": { n: 5, s: ["A"], t: "old" } } },
    { progress: { "global:p": 3 }, vars: { "global:v": { n: 2, s: ["B"], t: "new" } } },
  );
  assert.equal(merged.progress["global:p"], 7);
  assert.deepEqual(merged.vars["global:v"], { n: 5, s: ["A", "B"], t: "new" });
});

test("a scenario's copy takes the newer one", () => {
  const older = { scenarios: { s: { name: "Old", updatedAt: "2026-11-01", list: [] } } };
  const newer = { scenarios: { s: { name: "New", updatedAt: "2026-12-01", list: [{ id: "x", title: "X" }] } } };
  assert.equal(mergeAchievementProfiles(older, newer).scenarios.s.name, "New");
  assert.equal(mergeAchievementProfiles(newer, older).scenarios.s.name, "New");
});
