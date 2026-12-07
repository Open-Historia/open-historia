/*! Open Historia — what a scripted event's or a mod's program can read of the world © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An achievement's reads (achievements/reads.js: regions, wars, treaties,
// figures …) and the two an event and a mod add: whether a scripted event has
// happened, and a mod's own figures (language/ledgers.js).
//
// Pure, and loads in plain Node.

import { createReader } from "../achievements/reads.js";
import { readModStat } from "./ledgers.js";
import { evaluateScriptedEventConditions } from "../../Game/AI/scriptedEventResolution.js";

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// `happened(name)`: whether the scenario's scripted event of that name has happened.
// `modId`, `modStats`: the mod reading its own figures (none for an event).
// `rules`, `scriptedEventState`: an event's own conditions (its simple form's),
// judged as the time skip judges a dated event's (scriptedEventResolution.js).
export const createProgramReader = ({ facts, world = {}, happened = () => false, modId = "", modStats = [], rules = null, scriptedEventState = {}, profile = null, scenarioKey = "" } = {}) => {
  // `profile`: this device's achievements ({ unlockedCount(), isUnlocked(key) }), for a mod's reads of them.
  const base = createReader({ facts, world, profile, scenarioKey });
  const extra = {
    happened: ({ event }) => happened(event),
    rulesHold: () => {
      const conditions = Array.isArray(rules?.conditions) ? rules.conditions : [];
      if (!conditions.length) return true;
      return evaluateScriptedEventConditions(rules, world, { scriptedEventState }).matched === true;
    },
    modStat: ({ country, stat }) => (modId ? readModStat(world, modId, country, stat, modStats) ?? 0 : 0),
  };
  return {
    has: (op) => has(extra, op) || base.has(op),
    read: (op, args) => (has(extra, op) ? extra[op](args) : base.read(op, args)),
  };
};
