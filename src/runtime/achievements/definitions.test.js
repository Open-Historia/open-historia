/*! Open Historia — achievement definitions tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/achievements/definitions.test.js
//
// The invariants: an achievement is read strictly, field by field; a
// scenario's achievements are read one by one, so one bad program costs only
// itself, with its reasons; a scenario made before achievements loads with
// none; a file from a newer game is refused safely, never half-read; and what
// a scenario saves reads back as the same achievements.

import test from "node:test";
import assert from "node:assert/strict";

import {
  ACHIEVEMENT_CATEGORIES,
  ACHIEVEMENT_ICONS,
  DEFAULT_ICON,
  MAX_DESCRIPTION,
  MAX_PROGRESS_TARGET,
  MAX_SCENARIO_ACHIEVEMENTS,
  MAX_TITLE,
  SCENARIO_ACHIEVEMENTS_FORMAT,
  SCENARIO_ACHIEVEMENTS_VERSION,
  globalKey,
  isAchievementId,
  normalizeAchievement,
  normalizeScenarioAchievements,
  scenarioAchievementsRecord,
  scenarioKey,
} from "./definitions.js";
import { addProgress, is, on, program, unlock } from "./build.js";
import { validateProgram } from "./programFormat.js";
import { checkProgram } from "../language/check.js";

const good = (overrides = {}) => ({
  id: "first-victory",
  title: "Victory",
  description: "Win a war.",
  category: "war",
  icon: "swords",
  hidden: false,
  program: program(on("war_ended", is("result", "won"), unlock())),
  ...overrides,
});
const codes = (result) => result.problems.map((entry) => entry.code);

test("a game achievement needs a known category", () => {
  const result = normalizeAchievement(good(), { source: "global" });
  assert.equal(result.ok, true);
  assert.equal(result.def.category, "war");
  assert.equal(result.def.program.format, "oh-achievement-program");
  assert.ok(codes(normalizeAchievement(good({ category: "" }), { source: "global" })).includes("bad-category"));
  assert.ok(codes(normalizeAchievement(good({ category: "cheating" }), { source: "global" })).includes("bad-category"));
  // Every listed category is one.
  for (const { id } of ACHIEVEMENT_CATEGORIES) assert.equal(normalizeAchievement(good({ category: id }), { source: "global" }).ok, true);
});

test("a scenario's achievement is always of the scenario's category", () => {
  const result = normalizeAchievement(good({ category: "war" }));
  assert.equal(result.ok, true);
  assert.equal(result.def.category, "scenario");
});

test("ids, titles and descriptions are held to their form", () => {
  for (const id of ["a", "win-10-wars", "x9"]) assert.equal(isAchievementId(id), true, id);
  for (const id of ["", "Win", "-lead", "a b", "a_b", "x".repeat(49), "über", 7, null]) {
    assert.equal(isAchievementId(id), false, String(id));
    assert.ok(codes(normalizeAchievement(good({ id }))).includes("bad-id"), String(id));
  }
  assert.ok(codes(normalizeAchievement(good({ title: "   " }))).includes("bad-title"));
  assert.ok(codes(normalizeAchievement(good({ title: "x".repeat(MAX_TITLE + 1) }))).includes("bad-title"));
  assert.ok(codes(normalizeAchievement(good({ description: "x".repeat(MAX_DESCRIPTION + 1) }))).includes("bad-description"));
  // Spacing is tidied, an empty description is allowed.
  const tidy = normalizeAchievement(good({ title: "  Grand   Victory ", description: "" }));
  assert.equal(tidy.def.title, "Grand Victory");
  assert.equal(tidy.def.description, "");
});

test("an icon outside the set falls back to the trophy; hidden is only true when said", () => {
  assert.equal(normalizeAchievement(good({ icon: "unicorn" })).def.icon, DEFAULT_ICON);
  assert.equal(normalizeAchievement(good({ icon: undefined })).def.icon, DEFAULT_ICON);
  for (const icon of ACHIEVEMENT_ICONS) assert.equal(normalizeAchievement(good({ icon })).def.icon, icon);
  assert.equal(normalizeAchievement(good({ hidden: "yes" })).def.hidden, false);
  assert.equal(normalizeAchievement(good({ hidden: true })).def.hidden, true);
});

test("a progress bar's target is a whole number within bounds, its scope game or profile", () => {
  const withProgress = (progress) => normalizeAchievement(good({ progress, program: program(on("war_ended", addProgress(1))) }));
  assert.deepEqual(withProgress({ target: 10 }).def.progress, { target: 10, scope: "game" });
  assert.deepEqual(withProgress({ target: 10, scope: "profile" }).def.progress, { target: 10, scope: "profile" });
  assert.deepEqual(withProgress({ target: 3, scope: "galaxy" }).def.progress, { target: 3, scope: "game" });
  assert.equal(withProgress(null).def.progress, null);
  for (const target of [0, -1, 1.5, MAX_PROGRESS_TARGET + 1, "ten", undefined]) {
    assert.ok(codes(withProgress({ target })).includes("bad-target"), String(target));
  }
  assert.equal(withProgress({ target: MAX_PROGRESS_TARGET }).ok, true);
});

test("a bad program is refused with the program's own reasons, under 'program'", () => {
  const result = normalizeAchievement(good({ program: { scripts: [{ when: { trigger: "nope" }, do: [] }] } }));
  assert.equal(result.ok, false);
  assert.equal(result.def, null);
  const problem = result.problems.find((entry) => entry.code === "unknown-trigger");
  assert.deepEqual(problem.path.slice(0, 2), ["program", "scripts"]);
  assert.ok(codes(normalizeAchievement(good({ program: undefined }))).includes("not-a-program"));
  assert.ok(codes(normalizeAchievement(null)).includes("not-an-achievement"));
});

test("a scenario made before achievements loads with none", () => {
  for (const raw of [undefined, null]) assert.deepEqual(normalizeScenarioAchievements(raw), { list: [], rejected: [] });
  // An empty record, or one with no list, is none as well.
  assert.deepEqual(normalizeScenarioAchievements({ format: SCENARIO_ACHIEVEMENTS_FORMAT, version: 1, list: [] }), { list: [], rejected: [] });
  assert.deepEqual(normalizeScenarioAchievements({}), { list: [], rejected: [] });
});

test("a record from a newer game, or another format, is refused safely and whole", () => {
  const newer = normalizeScenarioAchievements({ format: SCENARIO_ACHIEVEMENTS_FORMAT, version: SCENARIO_ACHIEVEMENTS_VERSION + 1, list: [good()] });
  assert.deepEqual(newer.list, []);
  assert.equal(newer.rejected.length, 1);
  assert.equal(newer.rejected[0].problems[0].code, "newer-version");
  const other = normalizeScenarioAchievements({ format: "someone-elses", list: [good()] });
  assert.deepEqual(other.list, []);
  assert.equal(other.rejected[0].problems[0].code, "wrong-format");
  const broken = normalizeScenarioAchievements({ version: "two", list: [good()] });
  assert.deepEqual(broken.list, []);
  assert.equal(broken.rejected[0].problems[0].code, "bad-version");
});

test("one bad achievement costs only itself, with its reasons", () => {
  const result = normalizeScenarioAchievements({
    format: SCENARIO_ACHIEVEMENTS_FORMAT,
    version: 1,
    list: [
      good({ id: "first" }),
      good({ id: "second", program: { scripts: [{ when: { trigger: "turn" }, do: [{ op: "launchMissiles" }] }] } }),
      "not an achievement",
      good({ id: "third", title: "Third" }),
    ],
  });
  assert.deepEqual(result.list.map((entry) => entry.id), ["first", "third"]);
  assert.equal(result.rejected.length, 2);
  assert.equal(result.rejected[0].index, 1);
  assert.equal(result.rejected[0].id, "second");
  assert.equal(result.rejected[0].title, "Victory");
  assert.ok(result.rejected[0].problems.some((entry) => entry.code === "unknown-statement"));
  assert.equal(result.rejected[1].index, 2);
  assert.ok(result.rejected[1].problems.some((entry) => entry.code === "not-an-achievement"));
});

test("an id is used once; past the limit the rest are refused", () => {
  const duplicate = normalizeScenarioAchievements({ list: [good({ id: "same" }), good({ id: "same", title: "Again" })] });
  assert.deepEqual(duplicate.list.map((entry) => entry.title), ["Victory"]);
  assert.equal(duplicate.rejected[0].problems[0].code, "duplicate-id");
  const many = normalizeScenarioAchievements({ list: Array.from({ length: MAX_SCENARIO_ACHIEVEMENTS + 3 }, (_, index) => good({ id: `a${index}` })) });
  assert.equal(many.list.length, MAX_SCENARIO_ACHIEVEMENTS);
  assert.equal(many.rejected.length, 3);
  assert.ok(many.rejected.every((entry) => entry.problems[0].code === "too-many-achievements"));
});

test("what a scenario saves reads back as the same achievements", () => {
  const rows = [
    good({ id: "one" }),
    good({ id: "two", title: "Two", hidden: true, icon: "crown", progress: { target: 5, scope: "profile" }, program: program(on("war_ended", is("result", "won"), addProgress(1))) }),
  ];
  const record = scenarioAchievementsRecord(rows);
  assert.equal(record.format, SCENARIO_ACHIEVEMENTS_FORMAT);
  assert.equal(record.version, SCENARIO_ACHIEVEMENTS_VERSION);
  const read = normalizeScenarioAchievements(JSON.parse(JSON.stringify(record)));
  assert.deepEqual(read.rejected, []);
  assert.deepEqual(read.list, rows.map((row) => normalizeAchievement(row).def));
  // Read twice, the same.
  assert.deepEqual(normalizeScenarioAchievements(scenarioAchievementsRecord(read.list)).list, read.list);
  // None is no record at all, so a scenario without achievements gains no key.
  assert.equal(scenarioAchievementsRecord([]), null);
  assert.equal(scenarioAchievementsRecord(undefined), null);
});

test("an achievement's key says whose it is", () => {
  assert.equal(globalKey("first-victory"), "global:first-victory");
  assert.equal(scenarioKey("modern-day", "hold-the-line"), "scenario:modern-day:hold-the-line");
});

// Review 2026-12-03, I6: the checker is the boundary for files from the hub,
// and it never throws: a program nested far past the depth limit is refused.
test("I6: a program nested 20,000 deep is refused, never thrown", () => {
  let node = { op: "unlock" };
  for (let depth = 0; depth < 20000; depth += 1) node = { op: "if", cond: { op: "bool", value: true }, then: [node], else: [] };
  const deepWait = (() => {
    let inner = { op: "waitFor", trigger: "turn" };
    for (let depth = 0; depth < 20000; depth += 1) inner = { op: "repeat", times: { op: "num", value: 1 }, do: [inner] };
    return inner;
  })();
  for (const statement of [node, deepWait]) {
    const raw = { id: "deep", title: "Deep", program: { scripts: [{ when: { trigger: "turn" }, do: [statement] }] } };
    // The checker itself, for every kind.
    assert.equal(validateProgram(raw.program).ok, false);
    for (const kind of ["event", "mod"]) assert.equal(checkProgram(raw.program, { kind }).ok, false);
    let checked = null;
    assert.doesNotThrow(() => { checked = normalizeAchievement(raw); });
    assert.equal(checked.ok, false);
    let scenario = null;
    assert.doesNotThrow(() => { scenario = normalizeScenarioAchievements({ list: [raw] }); });
    assert.equal(scenario.list.length, 0);
    assert.equal(scenario.rejected.length, 1);
  }
});

// Review of 2026-12-08: "a after b" and "b after a" were both accepted, and both stayed closed forever.
test("a tier names an achievement of its own list, and no tier leads back to itself", () => {
  const tier = (id, after) => ({ ...good({ id, title: id }), category: undefined, ...(after ? { after } : {}) });
  const read = normalizeScenarioAchievements(scenarioAchievementsRecord([
    tier("first"),
    tier("second", "first"),
    tier("ring-a", "ring-b"),
    tier("ring-b", "ring-a"),
    tier("after-ring", "ring-a"),
    tier("after-nothing", "no-such-one"),
    tier("third", "second"),
  ]));
  assert.deepEqual(read.list.map((def) => def.id), ["first", "second", "third"]);
  assert.deepEqual(read.rejected.map((entry) => [entry.index, entry.id, entry.problems[0].code]), [
    [2, "ring-a", "tier-ring"],
    [3, "ring-b", "tier-ring"],
    [4, "after-ring", "tier-unknown"],
    [5, "after-nothing", "tier-unknown"],
  ]);
  // Every problem has words for the editor.
  return import("../language/problems.js").then(({ PROBLEM_TEXT }) => {
    for (const code of ["tier-ring", "tier-unknown"]) assert.ok(PROBLEM_TEXT[code], code);
  });
});
