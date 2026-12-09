/*! Open Historia — what an achievement is © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An achievement: an id, a title, what it asks of the player, a category, an
// icon from the game's own set, whether it is hidden until unlocked, an
// optional progress bar, and its program (programFormat.js).
//
// Two kinds share this one shape. The game's own (globalAchievements.js), for
// every scenario, and a scenario's own, written by its author in the
// Workshop's Achievements tab and kept in the scenario's world as
// world.achievements:
//
//   { format: "oh-scenario-achievements", version: 1, list: [achievement] }
//
// A scenario's file is read strictly (normalizeScenarioAchievements): an
// achievement whose program breaks the format or its budget is left out, with
// the reason, and never run; the rest are kept. A scenario made before
// achievements has none, and loads as ever.
//
// Pure, and loads in plain Node.

import { validateProgram } from "./programFormat.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export const SCENARIO_ACHIEVEMENTS_FORMAT = "oh-scenario-achievements";
export const SCENARIO_ACHIEVEMENTS_VERSION = 1;
// What one scenario may carry.
export const MAX_SCENARIO_ACHIEVEMENTS = 100;
export const MAX_TITLE = 80;
export const MAX_DESCRIPTION = 240;
export const MAX_PROGRESS_TARGET = 100000;

// The game's own achievements' categories, in the order the screen lists them.
export const ACHIEVEMENT_CATEGORIES = Object.freeze([
  Object.freeze({ id: "first-steps", label: "First steps" }),
  Object.freeze({ id: "war", label: "War and conquest" }),
  Object.freeze({ id: "diplomacy", label: "Diplomacy and treaties" }),
  Object.freeze({ id: "standing", label: "Standing and figures" }),
  Object.freeze({ id: "projects", label: "Projects" }),
  Object.freeze({ id: "espionage", label: "Espionage" }),
  Object.freeze({ id: "groups", label: "Groups" }),
  Object.freeze({ id: "survival", label: "Survival and the underdog" }),
  Object.freeze({ id: "time", label: "Time and longevity" }),
  Object.freeze({ id: "territory", label: "Map and territory" }),
  Object.freeze({ id: "variety", label: "Scenario variety" }),
  Object.freeze({ id: "challenge", label: "Challenge" }),
  Object.freeze({ id: "secret", label: "Secret" }),
]);
const CATEGORY_IDS = new Set(ACHIEVEMENT_CATEGORIES.map((category) => category.id));

// The icon set (GameUI/achievements/achievementIcons.jsx draws each).
export const ACHIEVEMENT_ICONS = Object.freeze([
  "trophy", "star", "crown", "laurel", "medal", "sword", "swords", "shield", "flag", "castle",
  "map", "globe", "compass", "scroll", "quill", "book", "handshake", "dove", "chain", "broken-chain",
  "coin", "chart", "scales", "gear", "flask", "factory", "eye", "mask", "key", "people",
  "fist", "tower", "anchor", "plane", "tank", "clock", "hourglass", "calendar", "mountain", "fire",
  "skull", "heart", "bolt", "seedling", "ship", "satellite", "dice", "phoenix", "spy", "ballot",
]);
const ICON_SET = new Set(ACHIEVEMENT_ICONS);
export const DEFAULT_ICON = "trophy";

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const isAchievementId = (value) => typeof value === "string" && ID.test(value);

// One achievement, read strictly. `source`: "global" (a category from the
// list above is required) or "scenario" (its category is "scenario").
// → { ok, def, problems: [{ path, code, detail? }] }
export const normalizeAchievement = (raw, { source = "scenario" } = {}) => {
  const problems = [];
  if (!isRecord(raw)) return { ok: false, def: null, problems: [{ path: [], code: "not-an-achievement" }] };
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!isAchievementId(id)) problems.push({ path: ["id"], code: "bad-id", detail: id.slice(0, 48) });
  const title = clean(raw.title);
  if (!title || title.length > MAX_TITLE) problems.push({ path: ["title"], code: "bad-title" });
  const description = clean(raw.description);
  if (description.length > MAX_DESCRIPTION) problems.push({ path: ["description"], code: "bad-description" });
  const category = source === "global" ? clean(raw.category) : "scenario";
  if (source === "global" && !CATEGORY_IDS.has(category)) problems.push({ path: ["category"], code: "bad-category", detail: category });
  const icon = ICON_SET.has(raw.icon) ? raw.icon : DEFAULT_ICON;
  let progress = null;
  if (raw.progress !== undefined && raw.progress !== null) {
    const target = Number(raw.progress?.target);
    const scope = raw.progress?.scope === "profile" ? "profile" : "game";
    if (!Number.isInteger(target) || target < 1 || target > MAX_PROGRESS_TARGET) problems.push({ path: ["progress", "target"], code: "bad-target" });
    else progress = { target, scope };
  }
  // The checker never throws; should anything in a file still make it, the
  // achievement is refused, not the scenario's list nor the game's start.
  let checked;
  try {
    checked = validateProgram(raw.program);
  } catch {
    checked = { ok: false, program: null, problems: [{ path: [], code: "not-a-program" }] };
  }
  for (const entry of checked.problems) problems.push({ ...entry, path: ["program", ...entry.path] });
  const ok = problems.length === 0;
  return {
    ok,
    // A tier: it opens once the achievement it names (one of the same list) is unlocked.
    def: ok ? { id, title, description, category, icon, hidden: raw.hidden === true, progress, program: checked.program, ...(isAchievementId(raw.after) && raw.after !== id ? { after: raw.after } : {}) } : null,
    problems,
  };
};

// A scenario's achievements as its world keeps them (world.achievements).
// Never throws. → { list: [def], rejected: [{ index, id, title, problems }] }
// An achievement's id is its own: a second with the same id is rejected. A
// tier (`after`) must name an achievement kept in the same list, and no tier
// may lead back to itself (a after b, b after a would keep both closed
// forever): such a tier is rejected, and so is one after a rejected one.
export const normalizeScenarioAchievements = (raw) => {
  const list = [];
  const rejected = [];
  if (raw === undefined || raw === null) return { list, rejected };
  const source = isRecord(raw) ? raw : {};
  if (isRecord(raw) && raw.format !== undefined && raw.format !== SCENARIO_ACHIEVEMENTS_FORMAT) {
    return { list, rejected: [{ index: -1, id: "", title: "", problems: [{ path: ["format"], code: "wrong-format" }] }] };
  }
  const version = source.version === undefined ? SCENARIO_ACHIEVEMENTS_VERSION : Number(source.version);
  if (!Number.isInteger(version) || version > SCENARIO_ACHIEVEMENTS_VERSION || version < 1) {
    return { list, rejected: [{ index: -1, id: "", title: "", problems: [{ path: ["version"], code: version > SCENARIO_ACHIEVEMENTS_VERSION ? "newer-version" : "bad-version" }] }] };
  }
  const rows = Array.isArray(source.list) ? source.list : [];
  const seen = new Set();
  const indexOf = new Map();
  rows.forEach((row, index) => {
    if (index >= MAX_SCENARIO_ACHIEVEMENTS) {
      rejected.push({ index, id: clean(row?.id), title: clean(row?.title), problems: [{ path: [], code: "too-many-achievements" }] });
      return;
    }
    const checked = normalizeAchievement(row, { source: "scenario" });
    if (checked.ok && seen.has(checked.def.id)) {
      rejected.push({ index, id: checked.def.id, title: checked.def.title, problems: [{ path: ["id"], code: "duplicate-id" }] });
      return;
    }
    if (!checked.ok) {
      rejected.push({ index, id: clean(row?.id), title: clean(row?.title), problems: checked.problems });
      return;
    }
    seen.add(checked.def.id);
    list.push(checked.def);
    indexOf.set(checked.def, index);
  });
  // The tiers, until nothing more is taken out: one after an achievement not kept, or in a ring.
  for (let changed = true; changed;) {
    changed = false;
    const kept = new Map(list.map((def) => [def.id, def]));
    for (const def of [...list]) {
      if (!def.after) continue;
      let code = kept.has(def.after) ? "" : "tier-unknown";
      for (let at = kept.get(def.after), steps = 0; !code && at?.after && steps <= list.length; at = kept.get(at.after), steps += 1) {
        if (at.after === def.id) code = "tier-ring";
      }
      if (!code) continue;
      list.splice(list.indexOf(def), 1);
      rejected.push({ index: indexOf.get(def), id: def.id, title: def.title, problems: [{ path: ["after"], code, detail: def.after }] });
      changed = true;
    }
  }
  rejected.sort((a, b) => a.index - b.index);
  return { list, rejected };
};

// The record a scenario saves: its achievements as written, with the format
// and version, or null for none (so a scenario without achievements gains no key).
export const scenarioAchievementsRecord = (list) => {
  const rows = (Array.isArray(list) ? list : []).filter(isRecord).slice(0, MAX_SCENARIO_ACHIEVEMENTS);
  return rows.length ? { format: SCENARIO_ACHIEVEMENTS_FORMAT, version: SCENARIO_ACHIEVEMENTS_VERSION, list: rows } : null;
};

// The keys an achievement is known by on this device: "global:<id>" for the
// game's own, "scenario:<scenario>:<id>" for a scenario's.
export const globalKey = (id) => `global:${id}`;
export const scenarioKey = (scenario, id) => `scenario:${scenario}:${id}`;
