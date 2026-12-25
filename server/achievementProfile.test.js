/*! Open Historia — the achievements profile tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/achievementProfile.test.js
//
// The invariants: what is read is held to its shape (nothing that could reach
// a prototype, nothing unbounded), and a write merged into what is kept never
// takes anything away: an unlock stays (the earliest is kept), progress and
// numbers keep the higher value, sets keep every member.

import test from "node:test";
import assert from "node:assert/strict";

import { gameShareFolded, mergeAchievementProfiles, normalizeAchievementProfile, profileProgress, profileVariable, withGameShare } from "./achievementProfile.js";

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
  // A variable may be named "constructor" (language/check.js allows it): it is an own key like any other.
  assert.deepEqual(profile.vars, { "global:var-tourist": { scenarios: ["A", "B"], constructor: 1, count: 2 } });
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

// Review 2026-12-03, I1 and M3: what each game adds to a counter kept across
// games is its own share, written whole; the newer share of a game is kept.
test("each game's share is kept apart: two games in two tabs add up, nothing is lost", () => {
  // The profile before shares: 3 wars won.
  const stored = { progress: { "global:war-wins-5": 3 } };
  // Two tabs, two games, each winning one war, each writing what it knows.
  const tabA = withGameShare(stored, "game-a", { progress: { "global:war-wins-5": 1 } }, 10);
  const tabB = withGameShare(stored, "game-b", { progress: { "global:war-wins-5": 1 } }, 11);
  const merged = mergeAchievementProfiles(mergeAchievementProfiles(stored, tabA), tabB);
  assert.equal(profileProgress(merged, "global:war-wins-5"), 5);
  // A game reads the others' count without its own.
  assert.equal(profileProgress(merged, "global:war-wins-5", { except: "game-a" }), 4);
});

test("a game's newer share replaces its older one, even a smaller one (a turn undone)", () => {
  const before = withGameShare({}, "g", { progress: { "global:p": 2 }, vars: { "global:v": { seen: ["A", "B"], n: 3 } } }, 10);
  const undone = withGameShare(before, "g", { progress: { "global:p": 1 }, vars: { "global:v": { seen: ["A"], n: 1 } } }, 20);
  for (const merged of [mergeAchievementProfiles(before, undone), mergeAchievementProfiles(undone, before)]) {
    assert.equal(profileProgress(merged, "global:p"), 1);
    assert.deepEqual(profileVariable(merged, "global:v", "seen"), ["A"]);
    assert.equal(profileVariable(merged, "global:v", "n"), 1);
  }
  // Emptied altogether, it still stands against the older one.
  const emptied = withGameShare(before, "g", { progress: {}, vars: {} }, 30);
  assert.equal(profileProgress(mergeAchievementProfiles(before, emptied), "global:p"), 0);
  assert.equal(profileProgress(mergeAchievementProfiles(emptied, before), "global:p"), 0);
});

test("a write made while the profile could not be read loses nothing kept", () => {
  const stored = { progress: { "global:p": 4 }, shares: { old: { rev: 1, progress: { "global:p": 2 } } } };
  // The page could not read the profile: it knows only its own game's share.
  const blind = withGameShare({}, "new", { progress: { "global:p": 1 } }, 5);
  assert.equal(profileProgress(mergeAchievementProfiles(stored, blind), "global:p"), 7);
});

test("variables kept across games: numbers add each game's change to the old value, sets join, text is the newest", () => {
  const profile = normalizeAchievementProfile({
    vars: { "global:v": { n: 10, seen: ["A"], label: "old" } },
    shares: {
      g1: { rev: 1, vars: { "global:v": { n: 2, seen: ["B"], label: "first" } } },
      g2: { rev: 2, vars: { "global:v": { n: -1, seen: ["A", "C"], label: "second" } } },
    },
  });
  assert.equal(profileVariable(profile, "global:v", "n"), 11);
  assert.deepEqual(profileVariable(profile, "global:v", "seen"), ["A", "B", "C"]);
  assert.equal(profileVariable(profile, "global:v", "label"), "second");
  assert.equal(profileVariable(profile, "global:v", "label", { except: "g2" }), "first");
  // A number no game had before shares starts from its declared value.
  assert.equal(profileVariable(normalizeAchievementProfile({ shares: { g: { rev: 1, vars: { "global:w": { n: 2 } } } } }), "global:w", "n", { initial: 5 }), 7);
  assert.equal(profileVariable(profile, "global:v", "missing"), undefined);
});

test("M4: a variable named after an Object member reads only what was written", () => {
  const profile = normalizeAchievementProfile(JSON.parse('{"vars":{"global:v":{"constructor":3,"__proto__":{"x":1}}}}'));
  assert.equal(profileVariable(profile, "global:v", "toString"), undefined);
  assert.equal(profileVariable(profile, "global:v", "valueOf"), undefined);
  assert.equal(profileVariable(profile, "global:v", "constructor"), 3);
  assert.equal(Object.prototype.hasOwnProperty.call(profile.vars["global:v"], "__proto__"), false);
  assert.equal(profileVariable({}, "global:v", "hasOwnProperty"), undefined);
});

test("shares are read strictly and held to a number of games", () => {
  const raw = { shares: { "__proto__": { rev: 1, progress: { "global:p": 1 } }, "bad key no": { rev: 1, progress: { "bad": 1 } } } };
  for (let index = 0; index < 2100; index += 1) raw.shares[`g${index}`] = { rev: index, progress: { "global:p": 1 } };
  const profile = normalizeAchievementProfile(raw);
  assert.equal(Object.keys(profile.shares).length, 2000);
  // The oldest are folded into the count before shares: every game still counts.
  assert.equal(profileProgress(profile, "global:p"), 2100);
  assert.equal(profile.shares.g0, undefined);
  // An old profile, with no shares, reads as it always did.
  assert.deepEqual(normalizeAchievementProfile({ progress: { "global:p": 2 } }), { version: 1, unlocked: {}, progress: { "global:p": 2 }, vars: {}, scenarios: {} });
});

// Review of 2026-12-07, N7: a game folded into the count before shares still
// holds its share in its own save. The profile remembers which games it
// folded, so such a game opened again can be told its share is already counted.
test("N7: the profile says which games it folded away, until such a game writes a share again", () => {
  const raw = { shares: {} };
  for (let index = 0; index < 2003; index += 1) raw.shares[`g${index}`] = { rev: index, progress: { "global:p": 1 } };
  const profile = normalizeAchievementProfile(raw);
  assert.equal(gameShareFolded(profile, "g0"), true);
  assert.equal(gameShareFolded(profile, "g2"), true);
  assert.equal(gameShareFolded(profile, "g3"), false, "a game that still has its share was not folded");
  assert.equal(gameShareFolded(profile, "never-seen"), false);
  // Read again, and merged with another copy: still remembered, nothing counted twice.
  const again = mergeAchievementProfiles(normalizeAchievementProfile(JSON.parse(JSON.stringify(profile))), {});
  assert.equal(gameShareFolded(again, "g0"), true);
  assert.equal(profileProgress(again, "global:p"), 2003);
  // The folded game plays on and writes its new share: it is a game with a share again.
  const played = withGameShare(again, "g0", { progress: { "global:p": 1 }, vars: {} }, 5000);
  assert.equal(gameShareFolded(played, "g0"), false);
  assert.equal(profileProgress(played, "global:p"), 2004);
  // A profile from before this was kept reads as ever.
  assert.equal(gameShareFolded({ progress: { "global:p": 2 } }, "g0"), false);
});
