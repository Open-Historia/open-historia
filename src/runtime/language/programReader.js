/*! Open Historia — what a scripted event's or a mod's program can read of the world © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An achievement's reads (achievements/reads.js: regions, wars, treaties,
// figures …) and those an event and a mod add: whether a scripted event has
// happened, a mod's own figures (language/ledgers.js), a government's finances
// (language/financeReads.js) and the public statements made.
//
// Pure, and loads in plain Node.

import { createReader } from "../achievements/reads.js";
import { sameName } from "../../../server/nameKey.js";
import { readModStat } from "./ledgers.js";
import { createFinanceReader } from "./financeReads.js";
import { evaluateScriptedEventConditions } from "../../Game/AI/scriptedEventResolution.js";

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// `happened(name)`: whether the scenario's scripted event of that name has happened.
// `modId`, `modStats`: the mod reading its own figures (none for an event).
// `rules`, `scriptedEventState`: an event's own conditions (its simple form's),
// judged as the time skip judges a dated event's (scriptedEventResolution.js).
// `game`: the game document (the player's country, the date), for the finances.
// `shared`: a shared game; `financeHidden`: the newest time skip's events are still being shown
// (language/financeReads.js: the finances read none in either case).
export const createProgramReader = ({ facts, world = {}, game = null, happened = () => false, modId = "", modStats = [], rules = null, scriptedEventState = {}, profile = null, scenarioKey = "", shared = false, financeHidden = false } = {}) => {
  // `profile`: this device's achievements ({ unlockedCount(), isUnlocked(key) }), for a mod's reads of them.
  const base = createReader({ facts, world, profile, scenarioKey });
  const finances = createFinanceReader({ world, game, shared, hidden: financeHidden });
  const extra = {
    happened: ({ event }) => happened(event),
    rulesHold: () => {
      const conditions = Array.isArray(rules?.conditions) ? rules.conditions : [];
      if (!conditions.length) return true;
      return evaluateScriptedEventConditions(rules, world, { scriptedEventState }).matched === true;
    },
    modStat: ({ country, stat }) => (modId ? readModStat(world, modId, country, stat, modStats) ?? 0 : 0),
    ...finances,
    statementCount: ({ country }) => [...(facts?.statements?.values() ?? [])].filter((row) => sameName(row.country, country)).length,
  };
  return {
    has: (op) => has(extra, op) || base.has(op),
    read: (op, args) => (has(extra, op) ? extra[op](args) : base.read(op, args)),
  };
};
