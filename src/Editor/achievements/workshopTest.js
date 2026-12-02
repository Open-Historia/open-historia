/*! Open Historia — trying an achievement out in the Workshop © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Achievements tab's Test: an author fires a trigger by hand (with the
// details it would carry) at one achievement, against the scenario's own
// world as it stands in the editor, and sees what the program did: unlocked
// or not, its progress and variables, and what it waits for now. Time can be
// moved on, to see a wait for days or a time limit run out.
//
// It runs the game's own engine (runtime/achievements/engine.js) on a world
// that is never written: a test changes nothing in the scenario, and nothing
// on this device (its profile is a scratch one in memory).
//
// Pure, and loads in plain Node.

import { createAchievementEngine } from "../../runtime/achievements/engine.js";
import { buildFacts } from "../../runtime/achievements/worldFacts.js";
import { createReader } from "../../runtime/achievements/reads.js";
import { addGameDays, isGameDate } from "../../runtime/gameDates.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// A scratch profile: what one test has unlocked, its progress and variables.
const scratchProfile = () => {
  const done = new Set();
  const progress = new Map();
  const vars = new Map();
  return {
    isUnlocked: (key) => done.has(key),
    unlock: (key) => done.add(key),
    getProgress: (key) => progress.get(key) ?? 0,
    setProgress: (key, value) => progress.set(key, value),
    getVar: (key, name) => vars.get(`${key}|${name}`),
    setVar: (key, name, value) => vars.set(`${key}|${name}`, value),
    unlockedCount: () => done.size,
    varsOf: (key) => Object.fromEntries([...vars.entries()].filter(([entry]) => entry.startsWith(`${key}|`)).map(([entry, value]) => [entry.slice(key.length + 1), value])),
  };
};

// The regions to count the map by: the scenario's catalog, or, where it could
// not be read, the regions its world gives an owner (by their keys).
export const testCatalog = (catalog, world) => {
  if (Array.isArray(catalog) && catalog.length) return catalog;
  const overrides = isRecord(world?.regionOwnershipOverrides) ? world.regionOwnershipOverrides : {};
  return Object.keys(overrides).map((id) => ({ id, name: id, country: "" }));
};

// A field's value as typed in the Test form, read as the trigger gives it.
export const readTypedField = (type, raw) => {
  if (type === "number") return Number.isFinite(Number(raw)) ? Number(raw) : 0;
  if (type === "bool") return raw === true || raw === "true";
  if (type === "list") return String(raw ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  return String(raw ?? "");
};

// One test of one achievement (`def` from definitions.js normalizeAchievement).
//   world, country, gameDate   the scenario as the editor holds it
//   catalog                    its regions ({ id, name, country })
export const createWorkshopTest = ({ def, world = {}, country = "", gameDate = "", catalog = [], scenarioName = "" }) => {
  const key = `scenario:workshop:${def.id}`;
  const profile = scratchProfile();
  const engine = createAchievementEngine({ entries: [{ key, def }], profile });
  const regions = testCatalog(catalog, world);
  const startDate = isGameDate(gameDate) ? gameDate : "2000-01-01";
  let date = startDate;
  let round = 1;
  const log = [];

  const context = () => {
    const game = { country, gameDate: date, startDate, round };
    const facts = buildFacts({ world, game, catalog: regions });
    return {
      player: country,
      game: { date, startDate, round, difficulty: "", scenarioName },
      reader: createReader({ facts, world, profile }),
    };
  };
  const run = (triggers, what) => {
    const result = engine.process(triggers, context());
    log.push({
      what,
      unlocked: result.unlocked.length > 0,
      toasts: result.toasts.map((entry) => entry.text),
      overBudget: result.overBudget.length > 0,
    });
    return result;
  };

  return {
    // A trigger fired by hand: `payload` its details, `date` a date_reached hat's date.
    fire: (trigger, payload = {}, { date: hatDate = "" } = {}) => run([{ type: trigger, payload, ...(hatDate ? { date: hatDate } : {}) }], { trigger }),
    // Time moved on by `days`: a turn, as a time skip lands one.
    advance: (days) => {
      const from = date;
      const span = Math.max(1, Math.round(Number(days) || 0));
      date = addGameDays(date, span) || date;
      round += 1;
      return run([{ type: "turn", payload: { days: span, fromDate: from, toDate: date, round } }], { days: span });
    },
    // Where the achievement stands now.
    snapshot: () => {
      const state = engine.programState(key) ?? { vars: {}, progress: 0, threads: {} };
      const progress = def.progress?.scope === "profile" ? profile.getProgress(key) : state.progress;
      const waiting = Object.values(state.threads ?? {}).filter((thread) => thread?.wait).map((thread) => ({
        script: thread.script,
        kind: thread.wait.kind,
        trigger: thread.wait.trigger ?? "",
        date: thread.wait.date ?? "",
      }));
      return {
        date,
        round,
        unlocked: profile.isUnlocked(key),
        progress,
        target: def.progress?.target ?? 0,
        vars: { ...(state.vars ?? {}), ...profile.varsOf(key) },
        waiting,
        log: [...log],
      };
    },
  };
};
