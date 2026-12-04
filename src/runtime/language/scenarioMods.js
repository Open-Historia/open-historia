/*! Open Historia — a scenario's own mods © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Two kinds of mod, and both use the same language" (the owner, 2026-12-03):
//
//   scenario mods   part of a scenario, made in the Workshop's Mods tab, kept in
//                   its world beside its achievements and shipped with it (its
//                   bundles, exports and the hub carry its world), and loaded
//                   into every game started from it;
//   general mods    installed on the device and taken by a new game
//                   (runtime/mods/modStore.js).
//
// Both are mods (language/mods.js) and run through the one runtime
// (language/programRuntime.js): the scenario's first, then the general ones
// in their order. The achievements ruling is the same: a scenario mod that
// changes the world means a game of that scenario earns only its scenario's
// achievements.
//
//   world.scenarioMods   { format: "oh-scenario-mods", version: 1, list: [mod] }
//
// Read strictly (normalizeScenarioMods): a mod that breaks the format is left
// out, with its reasons, and the rest are kept. A scenario made before mods has
// none, and loads as ever.
//
// Pure, and loads in plain Node.

import { modWorldChanges, modSaveRecord, normalizeMod } from "./mods.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

export const SCENARIO_MODS_FIELD = "scenarioMods";
export const SCENARIO_MODS_FORMAT = "oh-scenario-mods";
export const SCENARIO_MODS_VERSION = 1;
export const MAX_SCENARIO_MODS = 12;
// A scenario mod's id in a game: apart from any general mod's (their figures,
// state and buttons are kept by id).
export const SCENARIO_MOD_PREFIX = "scenario--";

// → { list: [mod], rejected: [{ index, name, problems }] }
export const normalizeScenarioMods = (raw) => {
  const list = [];
  const rejected = [];
  if (raw === undefined || raw === null) return { list, rejected };
  if (!isRecord(raw) || (raw.format !== undefined && raw.format !== SCENARIO_MODS_FORMAT)) {
    return { list, rejected: [{ index: -1, name: "", problems: [{ path: ["format"], code: "wrong-format" }] }] };
  }
  const version = raw.version === undefined ? SCENARIO_MODS_VERSION : Number(raw.version);
  if (!Number.isInteger(version) || version < 1 || version > SCENARIO_MODS_VERSION) {
    return { list, rejected: [{ index: -1, name: "", problems: [{ path: ["version"], code: version > SCENARIO_MODS_VERSION ? "newer-version" : "bad-version" }] }] };
  }
  const seen = new Set();
  (Array.isArray(raw.list) ? raw.list : []).forEach((entry, index) => {
    if (index >= MAX_SCENARIO_MODS) {
      rejected.push({ index, name: clean(entry?.name), problems: [{ path: [], code: "too-many-mods" }] });
      return;
    }
    const checked = normalizeMod(entry);
    if (checked.ok && seen.has(checked.mod.id)) {
      rejected.push({ index, name: checked.mod.name, problems: [{ path: ["id"], code: "duplicate-mod" }] });
      return;
    }
    if (!checked.ok) {
      rejected.push({ index, name: clean(entry?.name), problems: checked.problems });
      return;
    }
    seen.add(checked.mod.id);
    list.push(checked.mod);
  });
  return { list, rejected };
};

// The record a scenario saves: its mods as written, with the format and its
// version, or null for none (so a scenario without mods gains no key).
export const scenarioModsRecord = (list) => {
  const rows = (Array.isArray(list) ? list : []).filter(isRecord).slice(0, MAX_SCENARIO_MODS);
  return rows.length ? { format: SCENARIO_MODS_FORMAT, version: SCENARIO_MODS_VERSION, list: rows } : null;
};

// A scenario's mods as a game runs them: each under an id of its own.
export const scenarioModsForGame = (raw) => normalizeScenarioMods(raw).list
  .map((mod) => ({ ...mod, id: `${SCENARIO_MOD_PREFIX}${mod.id}`.slice(0, 48).replace(/-+$/, ""), fromScenario: true }));

// What a game records of its scenario's mods (game.json `scenarioMods`).
export const scenarioModRecords = (raw) => normalizeScenarioMods(raw).list.map(modSaveRecord);

// Whether any of a scenario's mods changes the world (its games then earn only its own achievements).
export const scenarioModsChangeWorld = (raw) => normalizeScenarioMods(raw).list.filter((mod) => modWorldChanges(mod).blocksGlobal);
